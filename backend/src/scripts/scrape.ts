#!/usr/bin/env tsx
/**
 * CLI runner for the StepStone scraper.
 *
 * Usage examples:
 *   npx tsx src/scripts/scrape.ts
 *   npx tsx src/scripts/scrape.ts --pages 5
 *   npx tsx src/scripts/scrape.ts --query "Platform Engineer" --location "Germany" --pages 3
 *   npx tsx src/scripts/scrape.ts --platform stepstone --query "SRE" --pages 1 --dry-run
 *
 * Options:
 *   --platform   Target platform (default: stepstone)
 *   --query      Single job title to search (overrides default query list)
 *   --location   Location filter (default: "Germany")
 *   --pages      Number of result pages per query (default: 10)
 *   --dry-run    Print results to stdout without saving to DB
 */

import 'dotenv/config'
import { scraperService } from '../services/scrapers/ScraperService'
import { StepStoneScraper } from '../services/scrapers/StepStoneScraper'
import { logger } from '../utils/logger'
import { prisma } from '../utils/prisma'

// ─── Default search queries ───────────────────────────────────────────────────

const DEFAULT_QUERIES = [
  'DevOps Engineer',
  'Cloud Engineer',
  'Platform Engineer',
  'Site Reliability Engineer',
  'Kubernetes Engineer',
]

// ─── Parse CLI args ───────────────────────────────────────────────────────────

function arg(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag)
  return idx !== -1 ? process.argv[idx + 1] ?? fallback : fallback
}
function flag(f: string): boolean {
  return process.argv.includes(f)
}

const platform    = arg('--platform', 'stepstone')
const queryArg    = process.argv.includes('--query') ? arg('--query', '') : ''
const location    = arg('--location', 'Germany')
const pages       = parseInt(arg('--pages', '2'), 10)
const dryRun      = flag('--dry-run')

// If --query is given, run only that query; otherwise run all default queries
const queries = queryArg ? [queryArg] : DEFAULT_QUERIES

// ─── Run ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n╔══════════════════════════════════════════╗')
  console.log('║     JobPilot — StepStone Scraper CLI      ║')
  console.log('╚══════════════════════════════════════════╝\n')
  console.log(`Platform : ${platform}`)
  console.log(`Queries  : ${queries.map(q => `"${q}"`).join(', ')}`)
  console.log(`Location : "${location}"`)
  console.log(`Pages    : ${pages} per query`)
  console.log(`Dry-run  : ${dryRun}\n`)

  if (dryRun) {
    // ── Dry-run: scrape but don't upsert — just log to console ────────────
    const [query] = queries
    console.log(`DRY RUN — scraping "${query}" (first query only), results will NOT be saved.\n`)

    const scraper = new StepStoneScraper()
    await scraper.launch()

    const page = await (scraper as unknown as { newPage: () => Promise<import('playwright').Page> }).newPage()

    const cards: unknown[] = []
    for (let p = 1; p <= pages; p++) {
      const results = await (scraper as unknown as {
        scrapeResultsPage: (
          page: import('playwright').Page,
          query: string,
          location: string,
          pageNum: number
        ) => Promise<unknown[]>
      }).scrapeResultsPage(page, query, location, p)
      cards.push(...results)
    }

    await scraper.close()

    console.log(`\nFound ${cards.length} job cards:\n`)
    cards.forEach((c: unknown, i) => {
      const j = c as { title: string; company: string; location: string; salary: string | null; sourceUrl: string; postedAt: Date | null }
      console.log(`  ${String(i + 1).padStart(3, ' ')}. ${j.title}`)
      console.log(`       Company : ${j.company}`)
      console.log(`       Location: ${j.location}`)
      if (j.salary) console.log(`       Salary  : ${j.salary}`)
      console.log(`       URL     : ${j.sourceUrl}`)
      if (j.postedAt) console.log(`       Posted  : ${j.postedAt.toLocaleDateString()}`)
      console.log()
    })
    return
  }

  // ── Normal run: scrape all queries sequentially and save to DB ────────────
  const totals = { totalFound: 0, newSaved: 0, errors: 0, durationMs: 0 }

  for (let qi = 0; qi < queries.length; qi++) {
    const query = queries[qi]
    console.log(`\n[${qi + 1}/${queries.length}] Scraping "${query}"…`)

    const result = await scraperService.scrape(platform, { query, location, pages })

    console.log(`  Found: ${result.totalFound}  Saved: ${result.newSaved}  Errors: ${result.errors}  (${(result.durationMs / 1000).toFixed(1)}s)`)

    totals.totalFound  += result.totalFound
    totals.newSaved    += result.newSaved
    totals.errors      += result.errors
    totals.durationMs  += result.durationMs
  }

  console.log('\n─── Totals ──────────────────────────────────')
  console.log(`Queries    : ${queries.length}`)
  console.log(`Found      : ${totals.totalFound} jobs across all queries`)
  console.log(`Saved (new): ${totals.newSaved}`)
  console.log(`Errors     : ${totals.errors}`)
  console.log(`Duration   : ${(totals.durationMs / 1000).toFixed(1)}s`)
  console.log('─────────────────────────────────────────────\n')

  // Show the latest saved jobs across all queries
  if (totals.newSaved > 0) {
    const latest = await prisma.jobListing.findMany({
      where:   { platform },
      orderBy: { scrapedAt: 'desc' },
      take:    Math.min(totals.newSaved, 15),
      select:  { title: true, company: true, location: true, salary: true, sourceUrl: true },
    })
    console.log(`Latest ${latest.length} saved jobs:`)
    latest.forEach((j, i) => {
      console.log(`  ${String(i + 1).padStart(2, ' ')}. ${j.title} — ${j.company} (${j.location})`)
      if (j.salary) console.log(`      Salary: ${j.salary}`)
    })
  }

  console.log()
}

main()
  .catch(e => { logger.error('Scraper CLI error:', e); process.exit(1) })
  .finally(() => prisma.$disconnect())
