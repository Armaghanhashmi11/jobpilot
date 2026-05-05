import { Router, Response, NextFunction } from 'express'
import { z } from 'zod'
import { prisma } from '../utils/prisma'
import { authenticate, AuthRequest } from '../middleware/auth'
import { queueManager } from '../queues/queueManager'

export const onboardingRoutes = Router()
onboardingRoutes.use(authenticate)

const schema = z.object({
  fullName: z.string().min(2),
  targetRoles: z.array(z.string()).min(1),
  experienceLevel: z.enum(['junior', 'mid', 'senior', 'lead']),
  location: z.string(),
  workType: z.enum(['remote', 'hybrid', 'onsite', 'any']),
  salaryMin: z.number().optional(),
  salaryMax: z.number().optional(),
  salaryCurrency: z.string().default('EUR'),
  linkedinUrl: z.string().optional(),
  platforms: z.array(z.string()).min(1),
  includeKeywords: z.array(z.string()).default([]),
  excludeKeywords: z.array(z.string()).default([]),
  autoApplyEnabled: z.boolean().default(false),
  minRelevanceScore: z.number().default(70),
  dailyLimit: z.number().default(10),
  notificationEmail: z.string().email().optional(),
})

onboardingRoutes.post('/complete', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = schema.parse(req.body)

    await prisma.$transaction(async (tx) => {
      await tx.candidateProfile.upsert({
        where: { userId: req.userId! },
        update: {
          fullName: data.fullName,
          targetRoles: data.targetRoles,
          experienceLevel: data.experienceLevel,
          location: data.location,
          workType: data.workType,
          salaryMin: data.salaryMin,
          salaryMax: data.salaryMax,
          salaryCurrency: data.salaryCurrency,
          linkedinUrl: data.linkedinUrl,
          targetLocations: [data.location],
          skills: [],
          languages: [],
        },
        create: {
          userId: req.userId!,
          fullName: data.fullName,
          targetRoles: data.targetRoles,
          experienceLevel: data.experienceLevel,
          location: data.location,
          workType: data.workType,
          salaryMin: data.salaryMin,
          salaryMax: data.salaryMax,
          salaryCurrency: data.salaryCurrency,
          linkedinUrl: data.linkedinUrl,
          targetLocations: [data.location],
          skills: [],
          languages: [],
        },
      })

      await tx.autoApplySettings.upsert({
        where: { userId: req.userId! },
        update: {
          isEnabled: data.autoApplyEnabled,
          minRelevanceScore: data.minRelevanceScore,
          dailyLimit: data.dailyLimit,
          platforms: data.platforms,
          includeKeywords: data.includeKeywords,
          excludeKeywords: data.excludeKeywords,
        },
        create: {
          userId: req.userId!,
          isEnabled: data.autoApplyEnabled,
          minRelevanceScore: data.minRelevanceScore,
          dailyLimit: data.dailyLimit,
          platforms: data.platforms,
          excludeCompanies: [],
          includeKeywords: data.includeKeywords,
          excludeKeywords: data.excludeKeywords,
        },
      })
    })

    // Trigger first job scrape
    for (const role of data.targetRoles.slice(0, 3)) {
      await queueManager.addScrapeJob({
        userId: req.userId!,
        searchQueries: [role],
        platforms: data.platforms,
        pages: 2,
      })
    }

    res.json({ message: 'Onboarding complete', redirectTo: '/dashboard' })
  } catch (e) { next(e) }
})
