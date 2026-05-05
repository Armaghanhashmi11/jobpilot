import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import { rateLimit } from 'express-rate-limit'
import { errorHandler } from './middleware/errorHandler'
import { authRoutes } from './routes/auth'
import { userRoutes } from './routes/user'
import { resumeRoutes } from './routes/resume'
import { applicationRoutes } from './routes/applications'
import { onboardingRoutes } from './routes/onboarding'
import { eventsRoutes } from './routes/events'
import { queuesRoutes } from './routes/queues'
import { jobsRoutes } from './routes/jobs'
import { autoApplyRoutes } from './routes/autoApply'
import { scrapeRoutes } from './routes/scrape'
import { logger } from './utils/logger'
import { checkConnections } from './utils/health'
import { schedulerService } from './services/scheduler/SchedulerService'

const app = express()
const PORT = process.env.PORT || 3001

// ─── Security & Logging ───────────────────────────────────────────────────────

app.use(helmet({ crossOriginEmbedderPolicy: false }))
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
}))
app.use(morgan('combined', { stream: { write: (msg: string) => logger.info(msg.trim()) } }))

// ─── Rate Limiting ────────────────────────────────────────────────────────────

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
})
app.use(limiter)


// ─── Body Parsing ─────────────────────────────────────────────────────────────

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))

// ─── Static Files ─────────────────────────────────────────────────────────────

app.use('/uploads', express.static('uploads'))
app.use('/screenshots', express.static('screenshots'))

// ─── Routes ───────────────────────────────────────────────────────────────────

app.get('/health', async (_req, res) => {
  const status = await checkConnections()
  res.json({ status: 'ok', version: '1.0.0', services: status })
})

app.use('/api/auth', authRoutes)
app.use('/api/user', userRoutes)
app.use('/api/resume', resumeRoutes)
app.use('/api/applications', applicationRoutes)
app.use('/api/onboarding', onboardingRoutes)
app.use('/api/events', eventsRoutes)
app.use('/api/queues', queuesRoutes)
app.use('/api/jobs',       jobsRoutes)
app.use('/api/auto-apply', autoApplyRoutes)
app.use('/api/scrape',    scrapeRoutes)

// ─── Error Handler ────────────────────────────────────────────────────────────

app.use(errorHandler)

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, async () => {
  logger.info(`🚀 JobPilot backend running on port ${PORT}`)
  await checkConnections()
  await schedulerService.start()
})

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection:', reason)
})

export default app
