import { Router, Request, Response, NextFunction } from 'express'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/jwt'
import { AppError } from '../middleware/errorHandler'
import { loginLimiter } from '../middleware/rateLimiters'

export const authRoutes = Router()

const registerSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
})

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})

authRoutes.post('/register', loginLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, email, password } = registerSchema.parse(req.body)

    const existing = await prisma.user.findUnique({ where: { email } })
    if (existing) throw new AppError('Email already registered', 409)

    const hashed = await bcrypt.hash(password, 12)
    const user = await prisma.user.create({
      data: { name, email, password: hashed },
      select: { id: true, email: true, name: true },
    })

    res.status(201).json({ message: 'Account created', user })
  } catch (e) { next(e) }
})

authRoutes.post('/login', loginLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = loginSchema.parse(req.body)

    const user = await prisma.user.findUnique({ where: { email } })
    if (!user || !user.password) throw new AppError('Invalid credentials', 401)

    const valid = await bcrypt.compare(password, user.password)
    if (!valid) throw new AppError('Invalid credentials', 401)

    const accessToken = signAccessToken(user.id, user.plan)
    const refreshToken = signRefreshToken(user.id)

    await prisma.$executeRaw`
      INSERT INTO sessions ("sessionToken", "userId", expires)
      VALUES (${refreshToken}, ${user.id}, ${new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)})
    `

    res.json({
      accessToken,
      refreshToken,
      user: { id: user.id, email: user.email, name: user.name, plan: user.plan },
    })
  } catch (e) { next(e) }
})

authRoutes.post('/refresh', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { refreshToken } = req.body
    if (!refreshToken) throw new AppError('Refresh token required', 401)

    const payload = verifyRefreshToken(refreshToken)
    const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, plan: true } })
    if (!user) throw new AppError('User not found', 401)

    const accessToken = signAccessToken(user.id, user.plan)
    res.json({ accessToken })
  } catch (e) { next(e) }
})

authRoutes.post('/logout', (_req, res) => {
  res.json({ message: 'Logged out' })
})
