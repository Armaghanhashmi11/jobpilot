import { Queue, Worker, Job } from 'bullmq'
import { getRedisConnection } from '../utils/redis'
import { logger } from '../utils/logger'
import { prisma } from '../utils/prisma'
import { sseBroadcaster } from '../services/sseBroadcaster'
import { scraperService } from '../services/scrapers/ScraperService'
import { autoApplyService } from '../services/autoApply/AutoApplyService'
import axios from 'axios'

const AI_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000'

// ─── Queues ───────────────────────────────────────────────────────────────────

const connection = getRedisConnection()

const scrapeQueue     = new Queue('scrape-jobs',     { connection })
const scoreQueue      = new Queue('score-and-tailor',{ connection })
const applyQueue      = new Queue('auto-apply',      { connection })
const notifyQueue     = new Queue('send-notifications', { connection })

// ─── Workers ─────────────────────────────────────────────────────────────────

// Scrape worker
new Worker('scrape-jobs', async (job: Job) => {
  const { userId, searchQueries, platforms, pages } = job.data as {
    userId:        string
    searchQueries: string[]
    platforms:     string[]
    pages:         number
  }

  logger.info(`[scrape-jobs] Starting for user ${userId}, queries: ${searchQueries.join(', ')}`)

  // Fetch user's target location (default to Germany)
  const profile  = await prisma.candidateProfile.findUnique({ where: { userId } })
  const location = profile?.targetLocations?.[0] ?? 'Germany'

  const allResults = await scraperService.scrapeAll(
    platforms,
    searchQueries,
    location,
    pages,
    userId
  )

  const totalNew = allResults.reduce((s, r) => s + r.newSaved, 0)

  // Broadcast per-platform counts via SSE
  for (const result of allResults) {
    if (result.newSaved > 0) {
      sseBroadcaster.broadcast(userId, {
        type:      'job_found',
        data:      { count: result.newSaved, platform: result.platform, query: result.query },
        timestamp: new Date().toISOString(),
      })
    }
  }

  // If auto-apply is on, queue score jobs for new listings
  const settings = await prisma.autoApplySettings.findUnique({ where: { userId } })
  if (settings?.isEnabled && totalNew > 0) {
    const defaultResume = await prisma.resume.findFirst({
      where:   { userId, isDefault: true },
      select:  { parsedData: true },
    })
    const cvText = (defaultResume?.parsedData as { summary?: string } | null)?.summary ?? ''

    // Queue score jobs for the newest listings from the scraped platforms
    const newListings = await prisma.jobListing.findMany({
      where:   { platform: { in: platforms }, scrapedAt: { gte: new Date(Date.now() - 10 * 60 * 1000) } },
      orderBy: { scrapedAt: 'desc' },
      take:    50,
      select:  { id: true },
    })

    for (const listing of newListings) {
      await scoreQueue.add('score', { userId, jobListingId: listing.id, cvText }, {
        attempts:  3,
        backoff:   { type: 'exponential', delay: 2000 },
        // Deduplicate: don't re-score a listing already in the queue
        jobId:     `score-${userId}-${listing.id}`,
      })
    }

    logger.info(`[scrape-jobs] Queued ${newListings.length} score jobs`)
  }

  return { totalNew, results: allResults }
}, { connection, concurrency: 1 })

// Score & tailor worker
new Worker('score-and-tailor', async (job: Job) => {
  const { userId, jobListingId, cvText } = job.data

  const listing = await prisma.jobListing.findUnique({ where: { id: jobListingId } })
  if (!listing) return

  const settings = await prisma.autoApplySettings.findUnique({ where: { userId } })
  const threshold = settings?.minRelevanceScore ?? 70

  let score = 0
  try {
    const { data } = await axios.post(`${AI_URL}/score-relevance`, {
      cv_text: cvText,
      job_description: listing.description,
    }, { timeout: 60_000 })
    score = data.score

    sseBroadcaster.broadcast(userId, {
      type: 'job_scored',
      data: { title: listing.title, company: listing.company, score, verdict: data.verdict },
      timestamp: new Date().toISOString(),
    })

    await prisma.jobApplication.updateMany({
      where: { jobListingId, userId },
      data: { status: 'scoring', relevanceScore: score },
    })

    if (score >= threshold) {
      // Tailor CV
      await axios.post(`${AI_URL}/tailor-cv`, {
        cv_text: cvText,
        job_description: listing.description,
        candidate_name: '',
      }, { timeout: 120_000 })

      await prisma.jobApplication.updateMany({
        where: { jobListingId, userId },
        data: { status: 'tailoring' },
      })

      sseBroadcaster.broadcast(userId, {
        type: 'cv_tailored',
        data: { title: listing.title, company: listing.company },
        timestamp: new Date().toISOString(),
      })

      if (settings?.isEnabled) {
        const app = await prisma.jobApplication.findFirst({ where: { jobListingId, userId } })
        if (app) {
          await applyQueue.add('apply', {
            userId,
            applicationId: app.id,
            platform: listing.platform,
            jobUrl: listing.sourceUrl,
          })
        }
      }
    }
  } catch (e) {
    logger.error('Score/tailor failed:', e)
  }
}, { connection, concurrency: 3 })

// Apply worker
new Worker('auto-apply', async (job: Job) => {
  const { userId, applicationId, platform, jobUrl } = job.data

  // Check daily limit
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const settings = await prisma.autoApplySettings.findUnique({ where: { userId } })
  const todayCount = await prisma.jobApplication.count({
    where: { userId, status: 'applied', appliedAt: { gte: today } },
  })

  if (todayCount >= (settings?.dailyLimit ?? 10)) {
    sseBroadcaster.broadcast(userId, {
      type: 'daily_limit_reached',
      data: { limit: settings?.dailyLimit ?? 10, resetAt: 'midnight' },
      timestamp: new Date().toISOString(),
    })
    return
  }

  await prisma.jobApplication.update({ where: { id: applicationId }, data: { status: 'applying' } })

  // ── Load candidate data ───────────────────────────────────────────────────
  const [user, profile, resume] = await Promise.all([
    prisma.user.findUnique({
      where:  { id: userId },
      select: { email: true, name: true },
    }),
    prisma.candidateProfile.findUnique({
      where:  { userId },
      select: { fullName: true, phone: true },
    }),
    prisma.resume.findFirst({
      where:   { userId, isDefault: true },
      select:  { filePath: true },
      orderBy: { createdAt: 'desc' },
    }),
  ])

  const candidateData = {
    name:   profile?.fullName ?? user?.name ?? 'Applicant',
    email:  user?.email ?? '',
    phone:  profile?.phone ?? '',
    cvPath: resume?.filePath ?? '',
  }

  // ── Run Playwright form filler ────────────────────────────────────────────
  let applyResult
  try {
    applyResult = await autoApplyService.fillApplication(jobUrl, candidateData)
    logger.info(`[auto-apply] status=${applyResult.status} fields=${applyResult.fieldsFound.join(', ')}`)
  } catch (err) {
    logger.error('[auto-apply] Playwright error:', err)
    applyResult = { status: 'error', message: String(err), fieldsFound: [] }
  }

  // ── Persist result ────────────────────────────────────────────────────────
  const newStatus = applyResult.status === 'filled' ? 'applied' : 'failed'
  await prisma.jobApplication.update({
    where: { id: applicationId },
    data: {
      status:          newStatus as 'applied' | 'failed',
      appliedAt:       newStatus === 'applied' ? new Date() : undefined,
      errorMessage:    applyResult.status !== 'filled' ? applyResult.message : null,
      coverLetterPath: applyResult.screenshotPath ?? null,  // reuse the path field for screenshot
    },
  })

  const app = await prisma.jobApplication.findUnique({
    where: { id: applicationId },
    include: { jobListing: true },
  })

  if (app) {
    sseBroadcaster.broadcast(userId, {
      type: applyResult.status === 'filled' ? 'job_applied' : 'apply_failed',
      data: {
        title:          app.jobListing.title,
        company:        app.jobListing.company,
        platform,
        status:         newStatus,
        fieldsFound:    applyResult.fieldsFound,
        screenshotPath: applyResult.screenshotPath,
        message:        applyResult.message,
      },
      timestamp: new Date().toISOString(),
    })
  }
}, { connection, concurrency: 1 })

// Notification worker
new Worker('send-notifications', async (job: Job) => {
  logger.info('Sending notification:', job.data.type)
}, { connection })

// ─── Queue Manager ────────────────────────────────────────────────────────────

export const queueManager = {
  async addScrapeJob(data: { userId: string; searchQueries: string[]; platforms: string[]; pages: number }) {
    return scrapeQueue.add('scrape', data, { attempts: 3, backoff: { type: 'exponential', delay: 5000 } })
  },

  async addScoreJob(data: { userId: string; jobListingId: string; cvText: string }) {
    return scoreQueue.add('score', data, { attempts: 3, backoff: { type: 'exponential', delay: 2000 } })
  },

  async addApplyJob(data: { userId: string; applicationId: string; platform: string; jobUrl: string }) {
    return applyQueue.add('apply', data, { attempts: 2, backoff: { type: 'exponential', delay: 10000 } })
  },

  async addNotificationJob(data: { userId: string; type: string; data: unknown }) {
    return notifyQueue.add('notify', data, { attempts: 3 })
  },

  async getQueueStats() {
    const [s, sc, a, n] = await Promise.all([
      scrapeQueue.getJobCounts(),
      scoreQueue.getJobCounts(),
      applyQueue.getJobCounts(),
      notifyQueue.getJobCounts(),
    ])
    return { scrapeJobs: s, scoreAndTailor: sc, autoApply: a, notifications: n }
  },

  async pauseQueue(name: string) {
    const map: Record<string, Queue> = { scrape: scrapeQueue, score: scoreQueue, apply: applyQueue }
    await map[name]?.pause()
  },

  async resumeQueue(name: string) {
    const map: Record<string, Queue> = { scrape: scrapeQueue, score: scoreQueue, apply: applyQueue }
    await map[name]?.resume()
  },
}
