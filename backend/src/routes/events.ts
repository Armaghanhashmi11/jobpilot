import { Router, Request, Response } from 'express'
import { verifyAccessToken } from '../utils/jwt'
import { sseBroadcaster } from '../services/sseBroadcaster'
import { redis } from '../utils/redis'

export const eventsRoutes = Router()

eventsRoutes.get('/stream', (req: Request, res: Response) => {
  const token = req.query.token as string || req.headers.authorization?.replace('Bearer ', '')

  if (!token) {
    res.status(401).json({ error: 'Authentication required' })
    return
  }

  let userId: string
  try {
    const payload = verifyAccessToken(token)
    userId = payload.sub
  } catch {
    res.status(401).json({ error: 'Invalid token' })
    return
  }

  // SSE headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  res.write(': connected\n\n')

  // Register client
  sseBroadcaster.addClient(userId, res)

  // Replay missed events
  redis.lrange(`sse:${userId}:events`, 0, 9).then(events => {
    for (const e of events.reverse()) {
      res.write(`data: ${e}\n\n`)
    }
  }).catch(() => {})

  // Heartbeat
  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n')
  }, 30_000)

  req.on('close', () => {
    clearInterval(heartbeat)
    sseBroadcaster.removeClient(userId, res)
  })
})
