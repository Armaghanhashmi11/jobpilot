import { Router, Response, NextFunction } from 'express'
import { authenticate, AuthRequest } from '../middleware/auth'
import { scraperService } from '../services/scrapers/ScraperService'
import { scrapeStateService } from '../services/scraper/ScrapeStateService'
import { sseBroadcaster } from '../services/sseBroadcaster'
import { DEFAULT_QUERIES } from '../services/scheduler/SchedulerService'
import { logger } from '../utils/logger'

export const scrapeRoutes = Router()
scrapeRoutes.use(authenticate)

const DEFAULT_PLATFORMS = ['stepstone']
const DEFAULT_LOCATION  = 'Germany'
const DEFAULT_PAGES     = 2

/**
 * POST /api/scrape/refresh
 * Triggers an immediate scrape session using the smart age-filter logic
 * (age_7 on first run, age_1 on subsequent runs).
 * Runs asynchronously — responds immediately with 202, broadcasts scrape_complete via SSE.
 */
scrapeRoutes.post('/refresh', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.userId!

    // Reply immediately so the client isn't blocked
    res.status(202).json({ message: 'Scrape started' })

    const queries   = (req.body?.queries   as string[] | undefined) ?? DEFAULT_QUERIES
    const platforms = (req.body?.platforms as string[] | undefined) ?? DEFAULT_PLATFORMS
    const pages     = typeof req.body?.pages === 'number' ? req.body.pages : DEFAULT_PAGES

    logger.info(`[scrape/refresh] Manual trigger by user ${userId}`)

    scraperService
      .scrapeAll(platforms, queries, DEFAULT_LOCATION, pages, userId)
      .then(results => {
        const totalNew    = results.reduce((s, r) => s + r.newSaved,   0)
        const totalFound  = results.reduce((s, r) => s + r.totalFound, 0)
        const ageFilter   = results.length > 0 ? 'done' : 'unknown'

        sseBroadcaster.broadcast(userId, {
          type:      'scrape_complete',
          data:      { totalNew, totalFound, queries: queries.length, ageFilter },
          timestamp: new Date().toISOString(),
        })
      })
      .catch(err => {
        logger.error('[scrape/refresh] Pipeline error:', err)
        sseBroadcaster.broadcast(userId, {
          type:      'error',
          data:      { message: 'Scrape failed: ' + (err as Error).message },
          timestamp: new Date().toISOString(),
        })
      })
  } catch (err) {
    next(err)
  }
})

/** GET /api/scrape/state — returns lastFullScrape and lastDailyScrape timestamps */
scrapeRoutes.get('/state', async (_req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const state = await scrapeStateService.getState()
    res.json(state ?? { lastFullScrape: null, lastDailyScrape: null })
  } catch (err) {
    next(err)
  }
})
