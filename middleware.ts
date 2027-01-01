import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { SESSION_COOKIE, verifySessionToken } from '@/lib/session'

const PUBLIC_PATHS = ['/login', '/manifest.webmanifest', '/favicon.ico', '/flavicon.png', '/apple-icon.png']

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname
  if (
    PUBLIC_PATHS.includes(path) ||
    path.startsWith('/api/auth') ||
    path.startsWith('/_next')
  ) {
    return NextResponse.next()
  }
  if (process.env.NODE_ENV === 'development') return NextResponse.next()

  const token = request.cookies.get(SESSION_COOKIE)?.value
  if (await verifySessionToken(token)) return NextResponse.next()

  if (path.startsWith('/api/')) {
    return NextResponse.json({ success: false, error: 'Locked' }, { status: 401 })
  }
  return NextResponse.redirect(new URL('/login', request.url))
}

export const config = {
  matcher: ['/((?!api/auth|_next/static|_next/image|favicon.ico).*)'],
}
