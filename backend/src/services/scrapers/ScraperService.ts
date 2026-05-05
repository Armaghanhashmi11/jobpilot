/**
 * ScraperService — orchestrates platform scrapers.
 *
 * Routing:
 *   platform === 'stepstone' → StepStoneScraper
 *   (other platforms: add an import + case below)
 */

import { logger } from '../../utils/logger'
import { StepStoneScraper } from './StepStoneScraper'
import { deleteOldJobListings, cleanupScreenshots } from '../../utils/cleanup'
import { scrapeStateService } from '../scraper/ScrapeStateService'
import type { ScrapeOptions, ScrapeResult } from './types'

export class ScraperService {
  /**
   * Scrape one platform for one query.
   * Throws only on catastrophic errors; per-platform failures are returned
   * inside ScrapeResult.errors.
   */
  async scrape(platform: string, opts: ScrapeOptions): Promise<ScrapeResult> {
    logger.info(
      `[ScraperService] Starting: platform=${platform} query="${opts.query}" ` +
      `location="${opts.location}" pages=${opts.pages} ageFilter=${opts.ageFilter ?? 'none'}`
    )

    switch (platform.toLowerCase()) {
      case 'stepstone':
        return new StepStoneScraper().scrape(opts)

      default:
        logger.warn(`[ScraperService] Platform "${platform}" not implemented yet`)
        return {
          platform,
          query:      opts.query,
          totalFound: 0,
          newSaved:   0,
          errors:     0,
          durationMs: 0,
        }
    }
  }

  /**
   * Full scrape session — determines age filter from ScrapeState, deletes stale
   * listings, cleans up screenshots, then runs all queries in sequence.
   *
   * Called by SchedulerService and the manual /api/scrape/refresh endpoint.
   */
  async scrapeAll(
    platforms: string[],
    queries:   string[],
    location:  string,
    pages:     number,
    userId?:   string,
  ): Promise<ScrapeResult[]> {
    // ── Determine age filter ──────────────────────────────────────────────────
    const ageFilter = await scrapeStateService.getAgeFilter()

    // ── Pre-session cleanup ───────────────────────────────────────────────────
    await deleteOldJobListings(7)
    await cleanupScreenshots()

    const results: ScrapeResult[] = []

    for (const query of queries) {
      for (const platform of platforms) {
        try {
          const result = await this.scrape(platform, { query, location, pages, userId, ageFilter })
          results.push(result)
        } catch (e) {
          logger.error(`[ScraperService] Unhandled error for ${platform}/"${query}":`, e)
          results.push({ platform, query, totalFound: 0, newSaved: 0, errors: 1, durationMs: 0 })
        }
      }
    }

    const total   = results.reduce((s, r) => s + r.newSaved, 0)
    const allErrs = results.reduce((s, r) => s + r.errors,   0)
    logger.info(`[ScraperService] All done — ${total} new jobs saved, ${allErrs} errors, filter=${ageFilter}`)

    // ── Update scrape state ───────────────────────────────────────────────────
    if (ageFilter === 'age_7') {
      await scrapeStateService.markFullScrape()
    } else {
      await scrapeStateService.markDailyScrape()
    }

    return results
  }
}

export const scraperService = new ScraperService()
