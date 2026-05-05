import { prisma } from './prisma'
import { redis } from './redis'
import axios from 'axios'
import { logger } from './logger'

export async function checkConnections(): Promise<Record<string, boolean>> {
  const status: Record<string, boolean> = {}

  // PostgreSQL
  try {
    await prisma.$queryRaw`SELECT 1`
    status.postgres = true
  } catch (e) {
    logger.error('PostgreSQL connection failed:', e)
    status.postgres = false
  }

  // Redis
  try {
    await redis.ping()
    status.redis = true
  } catch (e) {
    logger.error('Redis connection failed:', e)
    status.redis = false
  }

  // Ollama
  try {
    await axios.get(`${process.env.OLLAMA_URL || 'http://localhost:11434'}/api/tags`, { timeout: 3000 })
    status.ollama = true
  } catch {
    status.ollama = false
  }

  return status
}
