import type { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { AppError } from './errorHandler'

export interface AuthRequest extends Request {
  userId?: string
  userPlan?: string
}

export function authenticate(req: AuthRequest, _res: Response, next: NextFunction) {
  const token =
    req.headers.authorization?.replace('Bearer ', '') ||
    req.cookies?.access_token ||
    (req.query?.token as string)

  if (!token) return next(new AppError('Authentication required', 401))

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET!) as { sub: string; plan: string }
    req.userId = payload.sub
    req.userPlan = payload.plan
    next()
  } catch {
    next(new AppError('Invalid or expired token', 401))
  }
}
