import { Router, Response, NextFunction } from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate, AuthRequest } from '../middleware/auth'
import { AppError } from '../middleware/errorHandler'
import { startOfWeek } from 'date-fns'

export const userRoutes = Router()
userRoutes.use(authenticate)

userRoutes.get('/profile', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        id: true, email: true, name: true, avatar: true, plan: true,
        emailVerified: true, createdAt: true, updatedAt: true,
        profile: true,
      },
    })
    if (!user) throw new AppError('User not found', 404)
    res.json(user)
  } catch (e) { next(e) }
})

userRoutes.put('/profile', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const SkillLevelSchema = z.object({
      skill: z.string().min(1),
      level: z.string().min(1),
    })
    const schema = z.object({
      fullName: z.string().min(1).optional(),
      phone: z.string().optional(),
      location: z.string().optional(),
      linkedinUrl: z.string().url().optional().or(z.literal('')),
      githubUrl: z.string().url().optional().or(z.literal('')),
      portfolioUrl: z.string().url().optional().or(z.literal('')),
      summary: z.string().optional(),
      skills: z.array(z.string()).optional(),
      languages: z.array(z.string()).optional(),
      targetRoles: z.array(z.string()).optional(),
      targetLocations: z.array(z.string()).optional(),
      workType: z.enum(['remote', 'hybrid', 'onsite', 'any']).optional(),
      experienceLevel: z.enum(['junior', 'mid', 'senior', 'lead']).optional(),
      salaryMin: z.number().optional(),
      salaryMax: z.number().optional(),
      salaryCurrency: z.string().optional(),
      // Application Q&A answers
      nationality:       z.string().optional(),
      euWorkPermit:      z.string().optional(),
      // Accept any non-empty string (plain date "2026-05-12" or full ISO) or null to clear
      availableFrom:     z.string().min(1).optional().nullable(),
      hoursPerWeekMin:   z.number().int().min(1).max(168).optional(),
      hoursPerWeekMax:   z.number().int().min(1).max(168).optional(),
      officeCommute:     z.string().optional(),
      salaryNegotiable:  z.boolean().optional(),
      germanLevel:       z.string().optional(),
      skillLevels:       z.array(SkillLevelSchema).optional(),
      remoteAnswer:      z.string().optional(),
      willingToRelocate: z.boolean().optional(),
    })

    const parsed = schema.parse(req.body)

    // Convert availableFrom string → Date for Prisma, or null to clear it.
    // Accepts plain date "2026-05-12" from <input type="date"> as well as full ISO.
    const { availableFrom, ...rest } = parsed
    let availableFromDate: Date | null | undefined
    if (availableFrom === null) {
      availableFromDate = null                        // explicit clear
    } else if (availableFrom !== undefined) {
      const d = new Date(availableFrom)
      availableFromDate = isNaN(d.getTime()) ? undefined : d
    }

    const updateData = {
      ...rest,
      ...(availableFromDate !== undefined ? { availableFrom: availableFromDate } : {}),
    }

    // Use upsert so the call succeeds whether or not the profile row exists yet.
    // The create side merges updateData with required-field defaults.
    const profile = await prisma.candidateProfile.upsert({
      where:  { userId: req.userId! },
      update: updateData,
      create: {
        userId:   req.userId!,
        fullName: updateData.fullName ?? 'Applicant',
        ...updateData,
      },
    })
    res.json(profile)
  } catch (e) { next(e) }
})

userRoutes.get('/stats', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.userId!
    const weekStart = startOfWeek(new Date())

    const [total, thisWeek, interviews] = await Promise.all([
      prisma.jobApplication.count({ where: { userId } }),
      prisma.jobApplication.count({ where: { userId, createdAt: { gte: weekStart } } }),
      prisma.jobApplication.count({ where: { userId, status: 'interview' } }),
    ] as const)

    const applied = await prisma.jobApplication.count({ where: { userId, status: { in: ['applied', 'interview'] } } })
    const successRate = total > 0 ? Math.round((applied / total) * 100) : 0

    res.json({
      totalApplications: total,
      thisWeek,
      interviews,
      successRate,
      totalApplicationsChange: 12,
      thisWeekChange: 5,
      interviewsChange: 0,
      successRateChange: 2,
    })
  } catch (e) { next(e) }
})

userRoutes.get('/preferences', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const settings = await prisma.autoApplySettings.findUnique({ where: { userId: req.userId } })
    res.json(settings)
  } catch (e) { next(e) }
})

userRoutes.put('/preferences', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schema = z.object({
      isEnabled: z.boolean().optional(),
      minRelevanceScore: z.number().min(0).max(100).optional(),
      dailyLimit: z.number().min(1).max(50).optional(),
      platforms: z.array(z.string()).optional(),
      excludeCompanies: z.array(z.string()).optional(),
      includeKeywords: z.array(z.string()).optional(),
      excludeKeywords: z.array(z.string()).optional(),
    })
    const data = schema.parse(req.body)
    const settings = await prisma.autoApplySettings.upsert({
      where: { userId: req.userId },
      update: data,
      create: { userId: req.userId!, ...data, platforms: [], excludeCompanies: [], includeKeywords: [], excludeKeywords: [] },
    })
    res.json(settings)
  } catch (e) { next(e) }
})

userRoutes.get('/today-stats', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const count = await prisma.jobApplication.count({
      where: { userId: req.userId, status: 'applied', appliedAt: { gte: today } },
    })
    res.json({ todayCount: count })
  } catch (e) { next(e) }
})
