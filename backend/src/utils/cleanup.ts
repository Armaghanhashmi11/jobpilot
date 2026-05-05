/**
 * Shared cleanup utilities — used by both the CLI scrape script and SchedulerService.
 */

import fs from 'fs'
import path from 'path'
import { prisma } from './prisma'
import { logger } from './logger'

const SCREENSHOT_DIR = path.resolve('screenshots')

/**
 * Delete JobListing rows older than `days` days (rolling window).
 * Default: 7 days — keeps the table fresh without losing the full week's view.
 */
export async function deleteOldJobListings(days = 7): Promise<number> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const result = await prisma.jobListing.deleteMany({
    where: { scrapedAt: { lt: cutoff } },
  })
  if (result.count > 0)
    logger.info(`[Cleanup] Deleted ${result.count} job listings older than ${days} days`)
  return result.count
}

/**
 * Delete screenshot files older than `maxAgeMs` (default 24 h).
 * Silently skips missing directory.
 */
export async function cleanupScreenshots(maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
  if (!fs.existsSync(SCREENSHOT_DIR)) return 0

  const cutoff = Date.now() - maxAgeMs
  const files  = fs.readdirSync(SCREENSHOT_DIR)
  let deleted  = 0

  for (const file of files) {
    if (!/\.(png|jpg|jpeg|webp)$/i.test(file)) continue
    const full = path.join(SCREENSHOT_DIR, file)
    try {
      const { mtimeMs } = fs.statSync(full)
      if (mtimeMs < cutoff) {
        fs.unlinkSync(full)
        deleted++
      }
    } catch { /* file already gone — ignore */ }
  }

  if (deleted > 0) logger.info(`[Cleanup] Deleted ${deleted} old screenshot(s)`)
  return deleted
}

/**
 * Delete log files older than `maxAgeMs` (default 7 days).
 * Only targets *.log files in the given directory.
 */
export async function cleanupLogs(
  logDir = path.resolve('logs'),
  maxAgeMs = 7 * 24 * 60 * 60 * 1000,
): Promise<number> {
  if (!fs.existsSync(logDir)) return 0

  const cutoff = Date.now() - maxAgeMs
  const files  = fs.readdirSync(logDir)
  let deleted  = 0

  for (const file of files) {
    if (!file.endsWith('.log')) continue
    const full = path.join(logDir, file)
    try {
      const { mtimeMs } = fs.statSync(full)
      if (mtimeMs < cutoff) {
        fs.unlinkSync(full)
        deleted++
      }
    } catch { /* ignore */ }
  }

  if (deleted > 0) logger.info(`[Cleanup] Deleted ${deleted} old log file(s)`)
  return deleted
}
