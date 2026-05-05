import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import jwt from 'jsonwebtoken'

/**
 * Bridge route: converts a NextAuth session into a backend-compatible JWT.
 * The backend verifies this token using JWT_SECRET (shared via env).
 */
export async function GET() {
  const session = await auth()

  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const backendToken = jwt.sign(
    {
      sub: session.user.id,
      // @ts-expect-error extended session type
      plan: session.user.plan ?? 'free',
    },
    process.env.JWT_SECRET!,
    { expiresIn: '1h' }
  )

  return NextResponse.json({ token: backendToken })
}
