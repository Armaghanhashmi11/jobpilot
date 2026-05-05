import { Router } from 'express'
import { prisma } from '../utils/prisma'
import { authenticate } from '../middleware/auth'
import type { Prisma } from '@prisma/client'

const AI_SERVICE = process.env.AI_SERVICE_URL ?? 'http://localhost:8000'

export const jobsRoutes = Router()

// All jobs routes require authentication
jobsRoutes.use(authenticate)

type DateFilter = 'today' | '3days' | '1week' | '1month' | 'all'

function postedAtFilter(filter: DateFilter): Prisma.JobListingWhereInput {
  if (filter === 'all') return {}

  const now = new Date()
  const from = new Date(now)

  switch (filter) {
    case 'today':
      from.setHours(0, 0, 0, 0)
      break
    case '3days':
      from.setDate(from.getDate() - 3)
      break
    case '1week':
      from.setDate(from.getDate() - 7)
      break
    case '1month':
      from.setMonth(from.getMonth() - 1)
      break
  }

  // Jobs with null postedAt are excluded when a date filter is active —
  // we don't know when they were posted so we can't confidently include them.
  return { postedAt: { gte: from } }
}

type EasyApplyFilter = 'easy' | 'portal' | 'all'

// GET /api/jobs
// Query params:
//   posted    — 'today' | '3days' | '1week' | '1month' | 'all'  (default: 'all')
//   easyApply — 'easy' | 'portal' | 'all'                       (default: 'all')
//   platform  — e.g. 'stepstone'
//   search    — title/company text search
//   page      — 1-based page number (default: 1)
//   limit     — results per page (default: 20, max: 100)
jobsRoutes.get('/', async (req, res, next) => {
  try {
    const VALID_FILTERS: DateFilter[] = ['today', '3days', '1week', '1month', 'all']
    const VALID_EA: EasyApplyFilter[] = ['easy', 'portal', 'all']

    const posted     = VALID_FILTERS.includes(req.query.posted as DateFilter)
      ? (req.query.posted as DateFilter) : 'today'
    const easyApply  = VALID_EA.includes(req.query.easyApply as EasyApplyFilter)
      ? (req.query.easyApply as EasyApplyFilter) : 'all'
    const platform   = typeof req.query.platform === 'string' ? req.query.platform : undefined
    const search     = typeof req.query.search   === 'string' ? req.query.search.trim() : undefined
    const page       = Math.max(1, parseInt(String(req.query.page  ?? '1'),  10))
    const limit      = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '20'), 10)))
    const skip       = (page - 1) * limit

    const where: Prisma.JobListingWhereInput = {
      isActive: true,
      ...postedAtFilter(posted),
      ...(easyApply === 'easy'   ? { isEasyApply: true  } : {}),
      ...(easyApply === 'portal' ? { isEasyApply: false } : {}),
    }

    if (platform) where.platform = platform
    if (search) {
      where.OR = [
        { title:   { contains: search, mode: 'insensitive' } },
        { company: { contains: search, mode: 'insensitive' } },
      ]
    }

    const [jobs, total] = await Promise.all([
      prisma.jobListing.findMany({
        where,
        orderBy: [
          { isEasyApply: 'desc' },          // Easy Apply jobs first
          { postedAt: { sort: 'desc', nulls: 'last' } },
          { scrapedAt: 'desc' },
        ],
        skip,
        take: limit,
        select: {
          id:          true,
          title:       true,
          company:     true,
          location:    true,
          salary:      true,
          jobType:     true,
          workType:    true,
          platform:    true,
          sourceUrl:   true,
          description: true,
          postedAt:    true,
          scrapedAt:   true,
          isEasyApply: true,
        },
      }),
      prisma.jobListing.count({ where }),
    ])

    res.json({
      jobs,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      filters:    { posted, easyApply, platform, search },
    })
  } catch (err) {
    next(err)
  }
})

// GET /api/jobs/:id
jobsRoutes.get('/:id', async (req, res, next) => {
  try {
    const job = await prisma.jobListing.findUnique({
      where: { id: String(req.params.id) },
    })
    if (!job) return res.status(404).json({ error: 'Job not found' })
    res.json(job)
  } catch (err) {
    next(err)
  }
})

// POST /api/jobs/score-all
// Body: { cv_text: string }
// Scores every active job against the provided CV text and persists relevanceScore.
jobsRoutes.post('/score-all', async (req, res, next) => {
  try {
    const cvText: string = typeof req.body.cv_text === 'string' ? req.body.cv_text.trim() : ''
    if (!cvText) {
      return res.status(400).json({ error: 'cv_text is required' })
    }

    const jobs = await prisma.jobListing.findMany({
      where: { isActive: true },
      select: { id: true, description: true },
    })

    if (jobs.length === 0) return res.json({ scored: 0 })

    // /batch-score accepts up to 20 jobs at a time
    const CHUNK = 20
    let scored = 0

    for (let i = 0; i < jobs.length; i += CHUNK) {
      const chunk = jobs.slice(i, i + CHUNK)

      const aiRes = await fetch(`${AI_SERVICE}/batch-score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cv_text: cvText,
          jobs: chunk.map(j => ({ id: j.id, description: j.description ?? '' })),
        }),
      })

      if (!aiRes.ok) {
        throw new Error(`AI service responded ${aiRes.status} for chunk starting at ${i}`)
      }

      const { results } = (await aiRes.json()) as { results: { id: string; score: number }[] }

      await Promise.all(
        results.map(r =>
          prisma.jobListing.update({
            where: { id: r.id },
            data:  { relevanceScore: r.score },
          })
        )
      )

      scored += results.length
    }

    res.json({ scored })
  } catch (err) {
    next(err)
  }
})
