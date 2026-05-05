/**
 * StepStone.de Playwright scraper — card-only mode
 *
 * Strategy:
 *  1. Load search results page(s) — extract card-level data (title, company,
 *     location, salary, URL, postedAt, isEasyApply) without following any links.
 *  2. Upsert all results to PostgreSQL via Prisma (sourceUrl is the unique key).
 *
 * Detail-page visits are intentionally skipped — they account for ~80 % of
 * scrape time and memory. The DB is cleared before each full run so cards are
 * always fresh.
 *
 * Anti-bot measures:
 *  - playwright-extra + puppeteer-extra-plugin-stealth
 *  - Randomised delays between every navigation
 *  - Realistic viewport, locale, and user-agent
 *  - Screenshot on failure for debugging
 */

import path from 'path'
import fs from 'fs'
import { chromium as chromiumExtra } from 'playwright-extra'
import StealthPlugin from 'puppeteer-extra-plugin-stealth'
import type { Browser, BrowserContext, Page } from 'playwright'
import { prisma } from '../../utils/prisma'
import { logger } from '../../utils/logger'
import { cleanupScreenshots } from '../../utils/cleanup'
import type { ScrapedJob, ScrapeOptions, ScrapeResult } from './types'
import type { JobType, WorkType } from '@prisma/client'

// Apply stealth once at module load
chromiumExtra.use(StealthPlugin())

// ─── Constants ────────────────────────────────────────────────────────────────

const PLATFORM = 'stepstone'
const BASE_URL  = 'https://www.stepstone.de'

const BROWSER_DATA_DIR = path.resolve('browser-data', PLATFORM)
const SCREENSHOT_DIR   = path.resolve('screenshots')

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
]

// Selector strategies — tried in order; first non-empty text wins
const SELECTORS = {
  // ── Search results page ───────────────────────────────────────────────
  jobCard: [
    '[data-at="job-item"]',
    'article[data-testid="job-item"]',
    'article.js-job-item',
    'article[class*="JobCard"]',
    'li[data-at="job-item"]',
  ],
  cardTitle: [
    '[data-at="job-item-title"]',
    'h2[class*="titleWrapper"] a',
    'h2 a[class*="title"]',
    '[data-testid="job-item-title"] a',
    'a[data-at="job-item-title"]',
    'h2 a',
  ],
  cardTitleHref: [
    '[data-at="job-item-title"]',
    'h2 a',
    'a[data-at="job-item-title"]',
    '[data-testid="job-item-title"] a',
  ],
  cardCompany: [
    '[data-at="job-item-company-name"]',
    '[data-testid="job-item-company-name"]',
    'span[class*="company"]',
    '[class*="companyName"]',
    '[class*="employer"]',
  ],
  cardLocation: [
    '[data-at="job-item-location"]',
    '[data-testid="job-item-location"]',
    'span[class*="location"]',
    '[class*="locationText"]',
    'span[class*="Location"]',
  ],
  cardSalary: [
    '[data-at="job-item-salary"]',
    '[data-testid="salary"]',
    '[class*="salary"]',
    '[class*="Salary"]',
  ],
  cardPostedDate: [
    '[data-at="job-item-posted-date"]',
    'time',
    '[class*="date"]',
    '[class*="Date"]',
    'span[class*="CreationDate"]',
  ],
  nextPage: [
    '[data-at="pagination-next"]',
    'a[aria-label="Next page"]',
    'a[aria-label="Nächste Seite"]',
    'button[aria-label="Next"]',
    'a[rel="next"]',
  ],
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function randomDelay(minMs = 1500, maxMs = 4000): Promise<void> {
  const ms = Math.floor(Math.random() * (maxMs - minMs)) + minMs
  return new Promise(r => setTimeout(r, ms))
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function slugifyQuery(q: string): string {
  return q.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
}

/** Scoped text extractor — reads innerText of the first matching selector inside a card. */
async function tryTextInHandle(
  page: Page,
  handleSelector: string,
  selectors: string[],
  fallback = ''
): Promise<string> {
  for (const sel of selectors) {
    try {
      const el = page.locator(`${handleSelector} ${sel}`).first()
      const text = (await el.innerText({ timeout: 600 }).catch(() => '')).trim()
      if (text) return text
    } catch { /* try next */ }
  }
  return fallback
}

/**
 * Detect Easy Apply by scanning the card's raw HTML in the browser context.
 *
 * Runs a single evaluate() call so there is no selector-composition fragility.
 * Checks:
 *   • Class / attribute keywords  (case-insensitive on the lowercased outerHTML)
 *   • Visible text phrases        (case-insensitive on the lowercased textContent)
 *
 * This catches badges rendered via CSS content, aria-label, data-attributes,
 * or any markup StepStone may restructure in future deploys.
 */

// Substrings matched against lowercased outerHTML (class names, data-attributes, etc.)
const EASY_APPLY_HTML_KEYWORDS = [
  'easyapply',       // camelCase class e.g. "EasyApply", "easyApplyBadge"
  'easy-apply',      // kebab-case class / data-testid
  'quickapply',
  'quick-apply',
  'schnellbewerbung',
]

// Phrases matched against lowercased textContent (visible label text)
const EASY_APPLY_TEXT_PHRASES = [
  'easy apply',
  'einfach bewerben',
  'schnellbewerbung',
  'quick apply',
]

async function hasEasyApply(page: Page, cardSel: string): Promise<boolean> {
  try {
    return await page.locator(cardSel).first().evaluate(
      (el, { htmlKws, textPhrases }) => {
        const node = el as unknown as { outerHTML: string; textContent: string | null }
        const html = node.outerHTML.toLowerCase()
        const text = (node.textContent ?? '').toLowerCase()
        return (
          htmlKws.some((kw: string) => html.includes(kw)) ||
          textPhrases.some((ph: string) => text.includes(ph))
        )
      },
      { htmlKws: EASY_APPLY_HTML_KEYWORDS, textPhrases: EASY_APPLY_TEXT_PHRASES },
    ).catch(() => false)
  } catch {
    return false
  }
}

/** Return href from the first matching anchor, resolving relative URLs. */
async function tryHref(page: Page, cardSel: string, selectors: string[]): Promise<string> {
  for (const sel of selectors) {
    try {
      const el = page.locator(`${cardSel} ${sel}`).first()
      const raw  = await el.getAttribute('href', { timeout: 600 }).catch(() => null)
      const href = (raw ?? '').trim()
      if (href) {
        return href.startsWith('http') ? href : `${BASE_URL}${href}`
      }
    } catch { /* try next */ }
  }
  return ''
}

/**
 * Parse relative date strings like:
 *  "Heute"  "Gestern"  "vor 3 Tagen"  "3 days ago"  "2 hours ago"
 */
function parseRelativeDate(raw: string): Date | null {
  if (!raw) return null
  const s = raw.toLowerCase().trim()
  const now = new Date()

  if (s.includes('heute') || s.includes('today') || s.includes('just now')) return now
  if (s.includes('gestern') || s.includes('yesterday')) {
    const d = new Date(now); d.setDate(d.getDate() - 1); return d
  }

  // "vor X Tagen" / "X days ago"
  const daysMatch = s.match(/(\d+)\s*(tag|day)/)
  if (daysMatch) {
    const d = new Date(now); d.setDate(d.getDate() - parseInt(daysMatch[1], 10)); return d
  }

  // "vor X Stunden" / "X hours ago"
  const hoursMatch = s.match(/(\d+)\s*(stunde|hour)/)
  if (hoursMatch) {
    const d = new Date(now); d.setHours(d.getHours() - parseInt(hoursMatch[1], 10)); return d
  }

  // ISO or locale string
  const parsed = new Date(raw)
  return isNaN(parsed.getTime()) ? null : parsed
}

/** Infer workType from title / description keywords. */
function inferWorkType(text: string): WorkType | null {
  const t = text.toLowerCase()
  if (t.includes('remote') || t.includes('home office') || t.includes('homeoffice')) return 'remote'
  if (t.includes('hybrid'))  return 'hybrid'
  if (t.includes('vor ort') || t.includes('onsite') || t.includes('on-site')) return 'onsite'
  return null
}

/** Infer jobType from title / description keywords. */
function inferJobType(text: string): JobType | null {
  const t = text.toLowerCase()
  if (t.includes('vollzeit') || t.includes('full-time') || t.includes('full time')) return 'full_time'
  if (t.includes('teilzeit') || t.includes('part-time') || t.includes('part time'))  return 'part_time'
  if (t.includes('freelance') || t.includes('freiberuf'))                             return 'freelance'
  if (t.includes('befristet') || t.includes('contract') || t.includes('zeitarbeit')) return 'contract'
  return 'full_time' // StepStone default is full-time permanent
}


async function takeScreenshot(page: Page, name: string): Promise<void> {
  try {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const file = path.join(SCREENSHOT_DIR, `stepstone-${name}-${Date.now()}.png`)
    await page.screenshot({ path: file, fullPage: false })
    logger.info(`Screenshot saved: ${file}`)
  } catch { /* non-fatal */ }
}

// ─── Main class ───────────────────────────────────────────────────────────────

export class StepStoneScraper {
  private browser: Browser | null = null
  private context: BrowserContext | null = null

  // ── Browser lifecycle ────────────────────────────────────────────────────

  async launch(): Promise<void> {
    fs.mkdirSync(BROWSER_DATA_DIR, { recursive: true })

    this.browser = await (chromiumExtra as unknown as typeof import('playwright').chromium).launch({
      headless: process.env.NODE_ENV === 'production',
      slowMo: process.env.NODE_ENV === 'production' ? 0 : 80,
      args: [
        '--no-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-dev-shm-usage',
        '--disable-web-security',
        '--lang=de-DE,de,en',
      ],
    })

    this.context = await this.browser.newContext({
      userAgent: pickRandom(USER_AGENTS),
      viewport: { width: 1366, height: 768 },
      locale: 'de-DE',
      timezoneId: 'Europe/Berlin',
      extraHTTPHeaders: {
        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
      },
    })

    // Block heavy resources that slow scraping without providing data
    await this.context.route('**/*.{woff,woff2,ttf,otf}', r => r.abort())
    await this.context.route('**/{ads,tracking,analytics,gtm}**', r => r.abort().catch(() => {}))

    logger.info('[StepStone] Browser launched')
  }

  async close(): Promise<void> {
    await this.context?.close().catch(() => {})
    await this.browser?.close().catch(() => {})
    this.context = null
    this.browser = null
    logger.info('[StepStone] Browser closed')
  }

  private async newPage(): Promise<Page> {
    if (!this.context) throw new Error('Browser context not initialised — call launch() first')
    const page = await this.context.newPage()
    // Prevent navigator.webdriver from leaking (runs in browser context, not Node)
    await page.addInitScript(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      Object.defineProperty((globalThis as any).navigator, 'webdriver', { get: () => undefined })
    })
    return page
  }

  // ── URL building ─────────────────────────────────────────────────────────

  private buildSearchUrl(
    query: string,
    location: string,
    page: number,
    ageFilter?: 'age_7' | 'age_1',
  ): string {
    const q = slugifyQuery(query)
    const l = slugifyQuery(location)
    const loc = l ? `/in-${l}` : ''
    const params = new URLSearchParams()
    if (page > 1) params.set('page', String(page))
    if (ageFilter) params.set('ag', ageFilter)
    const qs = params.toString()
    return `${BASE_URL}/jobs/${q}${loc}${qs ? `?${qs}` : ''}`
  }

  // ── Scrape one search results page ───────────────────────────────────────

  private async scrapeResultsPage(
    page: Page,
    query: string,
    location: string,
    pageNum: number,
    ageFilter?: 'age_7' | 'age_1',
  ): Promise<Partial<ScrapedJob>[]> {
    const url = this.buildSearchUrl(query, location, pageNum, ageFilter)
    logger.info(`[StepStone] Loading results page ${pageNum}: ${url}`)

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    } catch (e) {
      logger.warn(`[StepStone] Navigation to results page failed: ${(e as Error).message}`)
      await takeScreenshot(page, `nav-fail-p${pageNum}`)
      return []
    }

    // Accept cookie banner if present
    await this.acceptCookies(page)

    // Wait for job cards to appear
    try {
      await page.waitForSelector(
        SELECTORS.jobCard.join(', '),
        { timeout: 15_000 }
      )
    } catch {
      logger.warn('[StepStone] No job cards found on page')
      await takeScreenshot(page, `no-cards-p${pageNum}`)
      return []
    }

    // Collect all card container selectors that matched
    const matchedCardSel = await this.resolveCardSelector(page)
    if (!matchedCardSel) {
      logger.warn('[StepStone] Could not resolve card selector')
      return []
    }

    const cardHandles = await page.locator(matchedCardSel).all()
    logger.info(`[StepStone] Found ${cardHandles.length} job cards on page ${pageNum}`)

    const jobs: Partial<ScrapedJob>[] = []

    for (let i = 0; i < cardHandles.length; i++) {
      try {
        // Build a scoped selector for this specific card using nth-of-type
        const cardScope = `${matchedCardSel}:nth-of-type(${i + 1})`

        const [title, company, location_str, salary, postedRaw, isEasyApply] = await Promise.all([
          tryTextInHandle(page, cardScope, SELECTORS.cardTitle),
          tryTextInHandle(page, cardScope, SELECTORS.cardCompany),
          tryTextInHandle(page, cardScope, SELECTORS.cardLocation),
          tryTextInHandle(page, cardScope, SELECTORS.cardSalary),
          tryTextInHandle(page, cardScope, SELECTORS.cardPostedDate),
          hasEasyApply(page, cardScope),
        ])

        const href = await tryHref(page, cardScope, SELECTORS.cardTitleHref)

        if (!title || !href) {
          logger.debug(`[StepStone] Skipping card ${i + 1} — missing title or URL`)
          continue
        }

        jobs.push({
          title:       title.trim(),
          company:     company.trim() || 'Unknown',
          location:    location_str.trim() || location,
          salary:      salary.trim() || null,
          sourceUrl:   href,
          postedAt:    parseRelativeDate(postedRaw),
          platform:    PLATFORM,
          isEasyApply,
        })
      } catch (e) {
        logger.debug(`[StepStone] Error extracting card ${i + 1}: ${(e as Error).message}`)
      }
    }

    return jobs
  }

  /** Find which card selector actually works on this page load. */
  private async resolveCardSelector(page: Page): Promise<string | null> {
    for (const sel of SELECTORS.jobCard) {
      const count = await page.locator(sel).count()
      if (count > 0) {
        logger.debug(`[StepStone] Card selector resolved: "${sel}" (${count} cards)`)
        return sel
      }
    }
    return null
  }

  // ── Cookie consent ────────────────────────────────────────────────────────

  private async acceptCookies(page: Page): Promise<void> {
    const consentSelectors = [
      'button#onetrust-accept-btn-handler',
      'button[id*="accept"]',
      'button[class*="accept"]',
      '[aria-label*="Accept"]',
      '[aria-label*="Akzeptieren"]',
      'button:has-text("Accept")',
      'button:has-text("Akzeptieren")',
      'button:has-text("Alle akzeptieren")',
    ]
    for (const sel of consentSelectors) {
      try {
        const btn = page.locator(sel).first()
        if (await btn.isVisible({ timeout: 1500 })) {
          await btn.click()
          await randomDelay(500, 1000)
          logger.debug('[StepStone] Cookie banner dismissed')
          return
        }
      } catch { /* no banner — continue */ }
    }
  }

  // ── Public scrape entry-point ─────────────────────────────────────────────

  async scrape(opts: ScrapeOptions): Promise<ScrapeResult> {
    const { query, location, pages, ageFilter } = opts
    const startedAt = Date.now()

    // Log to ScrapeJob table
    const scrapeLog = await prisma.scrapeJob.create({
      data: {
        userId:      opts.userId ?? null,
        platform:    PLATFORM,
        searchQuery: query,
        location,
        status:      'running',
        startedAt:   new Date(),
      },
    })

    let totalFound = 0
    let newSaved   = 0
    let errors     = 0

    // Clean up old screenshots before each run
    await cleanupScreenshots()

    try {
      await this.launch()
      const page = await this.newPage()

      // ── Phase 1: collect card summaries from all result pages ──────────
      const allCardData: Partial<ScrapedJob>[] = []

      for (let p = 1; p <= pages; p++) {
        const cards = await this.scrapeResultsPage(page, query, location, p, ageFilter)
        totalFound += cards.length
        allCardData.push(...cards)

        if (p < pages) await randomDelay(2000, 4500)
      }

      logger.info(`[StepStone] ${allCardData.length} cards collected across ${pages} page(s)`)

      // ── Phase 2: save all cards directly — no detail-page visits ──────
      for (const card of allCardData) {
        if (!card.title || !card.sourceUrl) continue

        const titleText = card.title ?? ''
        const finalJob: ScrapedJob = {
          title:       card.title!,
          company:     card.company!,
          location:    card.location!,
          salary:      card.salary ?? null,
          jobType:     inferJobType(titleText),
          workType:    inferWorkType(titleText),
          platform:    PLATFORM,
          sourceUrl:   card.sourceUrl!,
          description: '',   // card-only mode — no detail page
          postedAt:    card.postedAt ?? null,
          isEasyApply: card.isEasyApply ?? false,
        }

        try {
          await this.saveJob(finalJob)
          newSaved++
        } catch (e) {
          errors++
          logger.error(`[StepStone] Failed to save job "${finalJob.title}": ${(e as Error).message}`)
        }
      }
    } catch (e) {
      errors++
      logger.error(`[StepStone] Scrape run failed: ${(e as Error).message}`)
    } finally {
      await this.close()
    }

    const durationMs = Date.now() - startedAt

    // Update scrape log
    await prisma.scrapeJob.update({
      where: { id: scrapeLog.id },
      data:  {
        status:      errors > 0 && newSaved === 0 ? 'failed' : 'completed',
        totalFound,
        newFound:    newSaved,
        completedAt: new Date(),
        error:       errors > 0 ? `${errors} error(s) during scrape` : null,
      },
    })

    logger.info(
      `[StepStone] Done — found ${totalFound}, saved ${newSaved}, errors ${errors}, took ${durationMs}ms`
    )

    return { platform: PLATFORM, query, totalFound, newSaved, errors, durationMs }
  }

  // ── DB persistence ────────────────────────────────────────────────────────

  private async saveJob(job: ScrapedJob): Promise<void> {
    await prisma.jobListing.upsert({
      where:  { sourceUrl: job.sourceUrl },
      create: {
        title:       job.title,
        company:     job.company,
        location:    job.location,
        salary:      job.salary,
        jobType:     job.jobType ?? undefined,
        workType:    job.workType ?? undefined,
        platform:    job.platform,
        sourceUrl:   job.sourceUrl,
        description: job.description,
        postedAt:    job.postedAt ?? undefined,
        isActive:    true,
        isEasyApply: job.isEasyApply,
      },
      update: {
        title:       job.title,
        company:     job.company,
        location:    job.location,
        salary:      job.salary,
        description: job.description,
        isActive:    true,
        isEasyApply: job.isEasyApply,
      },
    })
  }
}
