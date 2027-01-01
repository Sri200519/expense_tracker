// Signed session tokens (HMAC-SHA256 via WebCrypto, edge-compatible).
// Secret is APP_PASSPHRASE (or AUTH_SECRET if set): changing the
// passphrase invalidates every device's cookie.

const encoder = new TextEncoder()

function secret(): string {
  return process.env.AUTH_SECRET || process.env.APP_PASSPHRASE || ""
}

function base64url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

async function sign(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload))
  return base64url(new Uint8Array(signature))
}

export const SESSION_COOKIE = "auth_session"
export const SESSION_MAX_AGE = 60 * 60 * 24 * 180 // 180 days

export async function createSessionToken(maxAgeSeconds = SESSION_MAX_AGE): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + maxAgeSeconds
  const payload = `v1.${expires}`
  return `${payload}.${await sign(payload)}`
}

export async function verifySessionToken(token: string | undefined): Promise<boolean> {
  if (!token || !secret()) return false
  const parts = token.split(".")
  if (parts.length !== 3 || parts[0] !== "v1") return false
  const expires = Number(parts[1])
  if (!Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) return false
  const expected = await sign(`v1.${parts[1]}`)
  if (expected.length !== parts[2].length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts[2].charCodeAt(i)
  return diff === 0
}

export function sessionCookieOptions(maxAge = SESSION_MAX_AGE) {
  return {
    name: SESSION_COOKIE,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  }
}
