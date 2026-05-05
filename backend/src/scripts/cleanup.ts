#!/usr/bin/env tsx
/**
 * Cleanup script — removes stale screenshots and log files.
 *
 * Usage:
 *   npm run cleanup
 *   npx tsx src/scripts/cleanup.ts
 *   npx tsx src/scripts/cleanup.ts --screenshots-max-age 48   # hours
 *   npx tsx src/scripts/cleanup.ts --logs-max-age 14          # days
 */

import 'dotenv/config'
import { cleanupScreenshots, cleanupLogs } from '../utils/cleanup'
import { prisma } from '../utils/prisma'

function arg(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag)
  return idx !== -1 ? (process.argv[idx + 1] ?? fallback) : fallback
}

const screenshotsMaxHours = parseInt(arg('--screenshots-max-age', '24'), 10)
const logsMaxDays         = parseInt(arg('--logs-max-age', '7'), 10)

async function main() {
  console.log('\n╔══════════════════════════════════════════╗')
  console.log('║       JobPilot — Cleanup Script           ║')
  console.log('╚══════════════════════════════════════════╝\n')
  console.log(`Screenshots older than : ${screenshotsMaxHours}h`)
  console.log(`Log files older than   : ${logsMaxDays}d\n`)

  const [deletedScreenshots, deletedLogs] = await Promise.all([
    cleanupScreenshots(screenshotsMaxHours * 60 * 60 * 1000),
    cleanupLogs(undefined, logsMaxDays * 24 * 60 * 60 * 1000),
  ])

  console.log(`Screenshots deleted : ${deletedScreenshots}`)
  console.log(`Log files deleted   : ${deletedLogs}`)
  console.log('\nDone.')
}

main()
  .catch(e => { console.error('Cleanup error:', e); process.exit(1) })
  .finally(() => prisma.$disconnect())
