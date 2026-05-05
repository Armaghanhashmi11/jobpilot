/**
 * SchedulerService — daily scrape + score pipeline
 *
 * Sets up a BullMQ repeatable job that fires every day at 08:00 AM.
 * The job:
 *   1. Scrapes StepStone for all default queries (5 pages each)
 *   2. Broadcasts job_found via SSE to all connected clients
 *   3. Batch-scores new listings against every active user's CV
 *   4. Broadcasts job_scored via SSE for high-scoring results
 */

import { Queue, Worker, Job } from 'bullmq'
import axios from 'axios'
import { Prisma } from '@prisma/client'
import { getRedisConnection } from '../../utils/redis'
import { logger } from '../../utils/logger'
import { prisma } from '../../utils/prisma'
import { scraperService } from '../scrapers/ScraperService'
import { sseBroadcaster } from '../sseBroadcaster'

// ─── Config ───────────────────────────────────────────────────────────────────

const AI_URL = process.env.AI_SERVICE_URL ?? 'http://localhost:8000'

const QUEUE_NAME = 'scheduled-daily-scrape'

const CRON_8AM_DAILY = '0 8 * * *'

export const DEFAULT_QUERIES = [
  'DevOps Engineer',
  'Cloud Engineer',
  'Platform Engineer',
  'Site Reliability Engineer',
  'Kubernetes Engineer',
]

const DEFAULT_PLATFORMS = ['stepstone']
const DEFAULT_LOCATION  = 'Germany'
const DEFAULT_PAGES     = 2

const SCORE_CHUNK = 20  // jobs per AI batch-score request

// ─── SchedulerService ─────────────────────────────────────────────────────────

export class SchedulerService {
  private queue:  Queue
  private worker: Worker | null = null

  constructor() {
    this.queue = new Queue(QUEUE_NAME, { connection: getRedisConnection() })
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  async start() {
    // Register (or re-register) the daily repeatable job.
    // BullMQ v5 deduplicates by name + pattern — safe to call on every boot.
    await this.queue.add(
      'daily-scrape',
      {},
      { repeat: { pattern: CRON_8AM_DAILY } },
    )

    logger.info(`[Scheduler] Daily scrape registered — cron: "${CRON_8AM_DAILY}"`)

    this.worker = new Worker(
      QUEUE_NAME,
      async (job: Job) => {
        const manual = job.name === 'manual-scrape'
        logger.info(`[Scheduler] ${manual ? 'Manual' : 'Scheduled'} scrape starting…`)
        await this._runPipeline(job.data?.overrides)
      },
      { connection: getRedisConnection(), concurrency: 1 },
    )

    this.worker.on('completed', (_job, result) =>
      logger.info(`[Scheduler] Pipeline complete — ${result?.totalNew ?? 0} new jobs`),
    )
    this.worker.on('failed', (_job, err) =>
      logger.error('[Scheduler] Pipeline failed:', err),
    )
  }

  async stop() {
    await this.worker?.close()
    await this.queue.close()
  }

  /** Enqueue an immediate (non-scheduled) run — useful for manual triggers. */
  async triggerNow(overrides?: { queries?: string[]; pages?: number }) {
    const job = await this.queue.add('manual-scrape', { overrides: overrides ?? {} })
    logger.info(`[Scheduler] Manual trigger enqueued — jobId=${job.id}`)
    return job.id
  }

  // ── Core pipeline ────────────────────────────────────────────────────────────

  private async _runPipeline(overrides?: { queries?: string[]; pages?: number }) {
    const scrapeStart = new Date()

    const queries  = overrides?.queries ?? DEFAULT_QUERIES
    const pages    = overrides?.pages   ?? DEFAULT_PAGES

    // ── Step 1: Scrape ────────────────────────────────────────────────────────
    logger.info(`[Scheduler] Scraping ${queries.length} queries × ${pages} pages on ${DEFAULT_PLATFORMS.join(', ')}…`)

    const results = await scraperService.scrapeAll(
      DEFAULT_PLATFORMS,
      queries,
      DEFAULT_LOCATION,
      pages,
    )

    const totalNew    = results.reduce((s, r) => s + r.newSaved,   0)
    const totalFound  = results.reduce((s, r) => s + r.totalFound, 0)
    const totalErrors = results.reduce((s, r) => s + r.errors,     0)

    logger.info(
      `[Scheduler] Scrape done — found=${totalFound} new=${totalNew} errors=${totalErrors}`,
    )

    // ── Step 2: SSE broadcast for new jobs ────────────────────────────────────
    for (const result of results) {
      if (result.newSaved > 0) {
        sseBroadcaster.broadcastToAll({
          type:      'job_found',
          data:      {
            count:    result.newSaved,
            platform: result.platform,
            query:    result.query,
            totalNew,
          },
          timestamp: new Date().toISOString(),
        })
      }
    }

    // ── Step 3: Score new listings for every active user ──────────────────────
    if (totalNew === 0) {
      logger.info('[Scheduler] No new jobs — skipping scoring step')
      return { totalNew, totalFound, totalErrors }
    }

    // All job listings scraped during this run
    const newListings = await prisma.jobListing.findMany({
      where:  { scrapedAt: { gte: scrapeStart } },
      select: { id: true, description: true },
    })

    if (newListings.length === 0) {
      logger.info('[Scheduler] No new listings found in DB — skipping scoring step')
      return { totalNew, totalFound, totalErrors }
    }

    logger.info(`[Scheduler] Scoring ${newListings.length} new listings for all active users…`)

    // Find all users who have a default resume with parsed data
    const defaultResumes = await prisma.resume.findMany({
      where:  { isDefault: true, parsedData: { not: Prisma.JsonNull } },
      select: { userId: true, parsedData: true },
    })

    for (const { userId, parsedData } of defaultResumes) {
      const cvText = (parsedData as { summary?: string } | null)?.summary ?? ''
      if (!cvText) continue

      const settings = await prisma.autoApplySettings.findUnique({ where: { userId } })
      const threshold = settings?.minRelevanceScore ?? 70

      let totalScored   = 0
      let highScoredMax = 0

      for (let i = 0; i < newListings.length; i += SCORE_CHUNK) {
        const chunk = newListings.slice(i, i + SCORE_CHUNK)
        try {
          const { data } = await axios.post<{ results: { id: string; score: number }[] }>(
            `${AI_URL}/batch-score`,
            {
              cv_text: cvText,
              jobs: chunk.map(j => ({ id: j.id, description: j.description ?? '' })),
            },
            { timeout: 60_000 },
          )

          // Persist relevance scores
          await Promise.all(
            data.results.map(r =>
              prisma.jobListing.update({
                where: { id: r.id },
                data:  { relevanceScore: r.score },
              }),
            ),
          )

          totalScored += data.results.length
          const chunkMax = Math.max(0, ...data.results.filter(r => r.score >= threshold).map(r => r.score))
          if (chunkMax > highScoredMax) highScoredMax = chunkMax

          const highCount = data.results.filter(r => r.score >= threshold).length
          if (highCount > 0) {
            sseBroadcaster.broadcast(userId, {
              type:      'job_scored',
              data:      {
                count:    highCount,
                topScore: chunkMax,
                platform: DEFAULT_PLATFORMS[0],
              },
              timestamp: new Date().toISOString(),
            })
          }
        } catch (err) {
          logger.error(`[Scheduler] Batch-score chunk failed for user ${userId}:`, err)
        }
      }

      logger.info(`[Scheduler] Scored ${totalScored} jobs for user ${userId} (threshold=${threshold})`)
    }

    return { totalNew, totalFound, totalErrors }
  }
}

export const schedulerService = new SchedulerService()
