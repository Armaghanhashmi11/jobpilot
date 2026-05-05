import { auth } from '@/lib/auth'
import { NextResponse } from 'next/server'

export default auth(req => {
  const { pathname } = req.nextUrl
  const isLoggedIn = !!req.auth

  const protectedPaths = ['/dashboard', '/onboarding']
  const authPaths = ['/auth/login', '/auth/register']

  const isProtected = protectedPaths.some(p => pathname.startsWith(p))
  const isAuthPage = authPaths.some(p => pathname.startsWith(p))

  if (isProtected && !isLoggedIn) {
    return NextResponse.redirect(new URL(`/auth/login?callbackUrl=${pathname}`, req.url))
  }

  if (isAuthPage && isLoggedIn) {
    return NextResponse.redirect(new URL('/dashboard', req.url))
  }

  return NextResponse.next()
})

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
}
