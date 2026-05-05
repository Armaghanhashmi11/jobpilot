import { Router, Response, NextFunction } from 'express'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from '../utils/prisma'
import { authenticate, AuthRequest } from '../middleware/auth'
import { AppError } from '../middleware/errorHandler'

export const applicationRoutes = Router()
applicationRoutes.use(authenticate)

// Normalize a query param that may arrive as string or string[] into string[]
function toArray(v: string | string[] | undefined): string[] {
  if (!v) return []
  return Array.isArray(v) ? v : [v]
}

applicationRoutes.get('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schema = z.object({
      page:      z.coerce.number().min(1).default(1),
      limit:     z.coerce.number().min(1).max(100).default(25),
      search:    z.string().optional(),
      status:    z.union([z.array(z.string()), z.string()]).optional(),
      platform:  z.union([z.array(z.string()), z.string()]).optional(),
      scoreMin:  z.coerce.number().optional(),
      scoreMax:  z.coerce.number().optional(),
      sortBy:    z.string().optional().default('updatedAt'),
      sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
    })
    const q = schema.parse(req.query)

    const where: Prisma.JobApplicationWhereInput = { userId: req.userId }

    if (q.search) {
      where.jobListing = {
        OR: [
          { title:   { contains: q.search, mode: 'insensitive' } },
          { company: { contains: q.search, mode: 'insensitive' } },
        ],
      }
    }

    const statuses = toArray(q.status)
    if (statuses.length > 0) {
      where.status = { in: statuses as Prisma.EnumApplicationStatusFilter['in'] }
    }

    if (q.scoreMin != null || q.scoreMax != null) {
      where.relevanceScore = {
        ...(q.scoreMin != null && { gte: q.scoreMin }),
        ...(q.scoreMax != null && { lte: q.scoreMax }),
      }
    }

    const [data, total] = await Promise.all([
      prisma.jobApplication.findMany({
        where,
        include: { jobListing: true },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        orderBy: { [q.sortBy!]: q.sortOrder },
      }),
      prisma.jobApplication.count({ where }),
    ])

    res.json({ data, total, page: q.page, limit: q.limit, totalPages: Math.ceil(total / q.limit) })
  } catch (e) { next(e) }
})

applicationRoutes.get('/pipeline', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const statuses = ['pending', 'scoring', 'tailoring', 'applying', 'applied', 'interview'] as const
    const result: Record<string, unknown[]> = {}

    await Promise.all(
      statuses.map(async status => {
        result[status] = await prisma.jobApplication.findMany({
          where: { userId: req.userId!, status },
          include: { jobListing: { select: { title: true, company: true, platform: true } } },
          take: 10,
          orderBy: { updatedAt: 'desc' },
        })
      })
    )

    res.json(result)
  } catch (e) { next(e) }
})

applicationRoutes.get('/top-matches', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    const apps = await prisma.jobApplication.findMany({
      where: {
        userId: req.userId,
        relevanceScore: { gte: 60 },
        createdAt: { gte: today },
      },
      include: { jobListing: true },
      orderBy: { relevanceScore: 'desc' },
      take: 10,
    })

    const result = apps.map(a => ({ ...a.jobListing, score: a.relevanceScore }))
    res.json(result)
  } catch (e) { next(e) }
})

applicationRoutes.get('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const app = await prisma.jobApplication.findFirst({
      where: { id: String(req.params.id), userId: req.userId! },
      include: { jobListing: true, resume: true },
    })
    if (!app) throw new AppError('Application not found', 404)
    res.json(app)
  } catch (e) { next(e) }
})

applicationRoutes.put('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const app = await prisma.jobApplication.findFirst({
      where: { id: String(req.params.id), userId: req.userId! },
    })
    if (!app) throw new AppError('Application not found', 404)

    const schema = z.object({ notes: z.string().optional() })
    const data = schema.parse(req.body)

    const updated = await prisma.jobApplication.update({ where: { id: app.id }, data })
    res.json(updated)
  } catch (e) { next(e) }
})

applicationRoutes.delete('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const app = await prisma.jobApplication.findFirst({
      where: { id: String(req.params.id), userId: req.userId! },
    })
    if (!app) throw new AppError('Application not found', 404)
    await prisma.jobApplication.delete({ where: { id: app.id } })
    res.json({ message: 'Application deleted' })
  } catch (e) { next(e) }
})
