import { NextResponse } from 'next/server'
import { createSessionToken, sessionCookieOptions } from '@/lib/session'

export async function POST(request: Request) {
  try {
    const { passphrase } = await request.json()

    // Validate passphrase
    const correctPassphrase = process.env.APP_PASSPHRASE

    if (!correctPassphrase) {
      console.warn("APP_PASSPHRASE is not set in environment variables.")
      // If not set, we might want to either block access or allow it (dev mode). Let's block it for security.
      return NextResponse.json(
        { success: false, error: "Server configuration error" },
        { status: 500 }
      )
    }

    if (process.env.NODE_ENV !== 'development' && passphrase !== correctPassphrase) {
      return NextResponse.json(
        { success: false, error: "Invalid passphrase" },
        { status: 401 }
      )
    }

    // Set HTTP-only cookie
    const response = NextResponse.json({ success: true })

    response.cookies.set({ ...sessionCookieOptions(), value: await createSessionToken() })

    return response
  } catch (error) {
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    )
  }
}
