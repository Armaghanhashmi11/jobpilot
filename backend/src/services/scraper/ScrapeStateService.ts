/**
 * ScrapeStateService — tracks whether this is a first-time (full / 7-day)
 * or incremental (daily / 1-day) scrape and updates the singleton ScrapeState row.
 *
 * Logic:
 *   • No lastFullScrape in DB  → use ag=age_7 (bootstrap run)
 *   • lastFullScrape exists    → use ag=age_1 (daily refresh)
 */

import { prisma } from '../../utils/prisma'
import { logger } from '../../utils/logger'

export type AgeFilter = 'age_7' | 'age_1'

export class ScrapeStateService {
  /** Determine which StepStone age-filter to use for the next scrape run. */
  async getAgeFilter(): Promise<AgeFilter> {
    const state = await prisma.scrapeState.findUnique({ where: { id: 'singleton' } })
    const filter: AgeFilter = state?.lastFullScrape ? 'age_1' : 'age_7'
    logger.info(`[ScrapeState] Using filter: ${filter} (lastFullScrape=${state?.lastFullScrape ?? 'never'})`)
    return filter
  }

  /** Call this after a successful full (age_7) run. */
  async markFullScrape(): Promise<void> {
    await prisma.scrapeState.upsert({
      where:  { id: 'singleton' },
      create: { id: 'singleton', lastFullScrape: new Date(), lastDailyScrape: new Date() },
      update: { lastFullScrape: new Date(), lastDailyScrape: new Date() },
    })
    logger.info('[ScrapeState] Marked lastFullScrape')
  }

  /** Call this after a successful daily (age_1) run. */
  async markDailyScrape(): Promise<void> {
    await prisma.scrapeState.upsert({
      where:  { id: 'singleton' },
      create: { id: 'singleton', lastDailyScrape: new Date() },
      update: { lastDailyScrape: new Date() },
    })
    logger.info('[ScrapeState] Marked lastDailyScrape')
  }

  async getState() {
    return prisma.scrapeState.findUnique({ where: { id: 'singleton' } })
  }
}

export const scrapeStateService = new ScrapeStateService()
