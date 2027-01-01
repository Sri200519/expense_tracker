import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server"
import { createSessionToken, sessionCookieOptions, verifySessionToken, SESSION_COOKIE } from "@/lib/session"
import { loadPasskey, savePasskey } from "@/lib/passkey-store"

const CHALLENGE_COOKIE = "webauthn_challenge"

function rp(request: Request) {
  const url = new URL(request.url)
  return { rpID: url.hostname, origin: url.origin }
}

async function setChallenge(challenge: string) {
  const store = await cookies()
  store.set({
    name: CHALLENGE_COOKIE,
    value: challenge,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 300,
  })
}

async function takeChallenge(): Promise<string | null> {
  const store = await cookies()
  const value = store.get(CHALLENGE_COOKIE)?.value || null
  store.delete(CHALLENGE_COOKIE)
  return value
}

async function hasSession(): Promise<boolean> {
  const store = await cookies()
  return verifySessionToken(store.get(SESSION_COOKIE)?.value)
}

// GET: does a passkey exist? (drives the Face ID button on /login)
export async function GET() {
  const credential = await loadPasskey()
  return NextResponse.json({ success: true, hasPasskey: Boolean(credential) })
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { rpID, origin } = rp(request)

    if (body.action === "register-options") {
      if (!(await hasSession())) {
        return NextResponse.json({ success: false, error: "Unlock first" }, { status: 401 })
      }
      const options = await generateRegistrationOptions({
        rpName: "Expense Tracker",
        rpID,
        userName: "srikar",
        userDisplayName: "Srikar",
        attestationType: "none",
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "preferred",
        },
      })
      await setChallenge(options.challenge)
      return NextResponse.json({ success: true, options })
    }

    if (body.action === "register-verify") {
      if (!(await hasSession())) {
        return NextResponse.json({ success: false, error: "Unlock first" }, { status: 401 })
      }
      const challenge = await takeChallenge()
      if (!challenge) return NextResponse.json({ success: false, error: "Challenge expired" }, { status: 400 })
      const verification = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
      })
      if (!verification.verified || !verification.registrationInfo) {
        return NextResponse.json({ success: false, error: "Passkey verification failed" }, { status: 400 })
      }
      const { credential } = verification.registrationInfo
      await savePasskey({
        id: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        transports: credential.transports,
      })
      return NextResponse.json({ success: true })
    }

    if (body.action === "login-options") {
      const credential = await loadPasskey()
      if (!credential) {
        return NextResponse.json({ success: false, error: "No passkey registered" }, { status: 404 })
      }
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: "preferred",
        allowCredentials: [{ id: credential.id, transports: credential.transports as any }],
      })
      await setChallenge(options.challenge)
      return NextResponse.json({ success: true, options })
    }

    if (body.action === "login-verify") {
      const credential = await loadPasskey()
      const challenge = await takeChallenge()
      if (!credential || !challenge) {
        return NextResponse.json({ success: false, error: "Challenge expired" }, { status: 400 })
      }
      const verification = await verifyAuthenticationResponse({
        response: body.response,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: credential.id,
          publicKey: new Uint8Array(Buffer.from(credential.publicKey, "base64url")),
          counter: credential.counter,
          transports: credential.transports as any,
        },
      })
      if (!verification.verified) {
        return NextResponse.json({ success: false, error: "Face ID verification failed" }, { status: 401 })
      }
      await savePasskey({ ...credential, counter: verification.authenticationInfo.newCounter })
      const response = NextResponse.json({ success: true })
      response.cookies.set({ ...sessionCookieOptions(), value: await createSessionToken() })
      return response
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 })
  } catch (error: any) {
    console.error("Passkey error:", error)
    return NextResponse.json({ success: false, error: error.message || "Passkey error" }, { status: 500 })
  }
}
