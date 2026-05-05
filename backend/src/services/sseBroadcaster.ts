import type { Response } from 'express'
import { redis } from '../utils/redis'
import { logger } from '../utils/logger'

class SSEBroadcaster {
  private clients = new Map<string, Set<Response>>()

  addClient(userId: string, res: Response) {
    if (!this.clients.has(userId)) this.clients.set(userId, new Set())
    this.clients.get(userId)!.add(res)
    logger.info(`SSE client connected: ${userId} (${this.clients.get(userId)!.size} connections)`)
  }

  removeClient(userId: string, res: Response) {
    this.clients.get(userId)?.delete(res)
    if (this.clients.get(userId)?.size === 0) this.clients.delete(userId)
    logger.info(`SSE client disconnected: ${userId}`)
  }

  broadcast(userId: string, event: Record<string, unknown>) {
    const payload = JSON.stringify(event)
    const connections = this.clients.get(userId)
    if (!connections) return

    // Persist to Redis for replay
    redis.lpush(`sse:${userId}:events`, payload).catch(() => {})
    redis.ltrim(`sse:${userId}:events`, 0, 99).catch(() => {})

    const dead: Response[] = []
    for (const res of connections) {
      try {
        res.write(`data: ${payload}\n\n`)
      } catch {
        dead.push(res)
      }
    }
    dead.forEach(r => connections.delete(r))
  }

  broadcastToAll(event: Record<string, unknown>) {
    for (const [userId] of this.clients) {
      this.broadcast(userId, event)
    }
  }

  getConnectedCount(): number {
    let count = 0
    for (const set of this.clients.values()) count += set.size
    return count
  }
}

export const sseBroadcaster = new SSEBroadcaster()
