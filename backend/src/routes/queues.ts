import { Router, Response, NextFunction } from 'express'
import { authenticate, AuthRequest } from '../middleware/auth'
import { queueManager } from '../queues/queueManager'
import { schedulerService, DEFAULT_QUERIES } from '../services/scheduler/SchedulerService'

export const queuesRoutes = Router()
queuesRoutes.use(authenticate)

queuesRoutes.get('/stats', async (_req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const stats = await queueManager.getQueueStats()
    res.json(stats)
  } catch (e) { next(e) }
})

// POST /api/queues/scrape/trigger — per-user scrape via existing BullMQ worker
queuesRoutes.post('/scrape/trigger', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { queries, platforms, pages } = req.body
    const job = await queueManager.addScrapeJob({
      userId:        req.userId!,
      searchQueries: queries   ?? DEFAULT_QUERIES,
      platforms:     platforms ?? ['stepstone'],
      pages:         pages     ?? 5,
    })
    res.json({ message: 'Scrape job queued', jobId: job.id })
  } catch (e) { next(e) }
})

// POST /api/queues/scrape/trigger-now — immediate scheduled pipeline (all queries + score-all)
queuesRoutes.post('/scrape/trigger-now', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { queries, pages } = req.body
    const jobId = await schedulerService.triggerNow({
      queries: queries ?? undefined,
      pages:   pages   ?? undefined,
    })
    res.json({ message: 'Full scrape + score pipeline enqueued', jobId })
  } catch (e) { next(e) }
})
