/**
 * SessionService — per-user, per-platform browser cookie persistence.
 *
 * Workflow:
 *  Login  → extract cookies from Playwright context → save to UserSession in DB.
 *  Apply  → load cookies from DB → inject into Playwright context before navigation.
 *  Validate → navigate to the platform's "my account" URL and check for a
 *             logged-in indicator; invalidate the DB record if the session is dead.
 */

import type { BrowserContext } from 'playwright'
import { prisma } from '../../utils/prisma'
import { logger } from '../../utils/logger'

// ─── Types ────────────────────────────────────────────────────────────────────

export type Platform = 'stepstone' | 'linkedin' | 'indeed'

// Playwright's cookie shape (subset we care about storing)
export interface StoredCookie {
  name:     string
  value:    string
  domain:   string
  path:     string
  expires:  number   // unix timestamp; -1 = session cookie
  httpOnly: boolean
  secure:   boolean
  sameSite: 'Strict' | 'Lax' | 'None'
}

// ─── Platform config ──────────────────────────────────────────────────────────

const PLATFORM_CONFIG: Record<Platform, {
  domain:          string      // cookie domain filter
  loginUrl:        string
  sessionCheckUrl: string
  loggedInSelector: string    // element only visible when authenticated
}> = {
  stepstone: {
    domain:           '.stepstone.de',
    loginUrl:         'https://www.stepstone.de/account/login',
    sessionCheckUrl:  'https://www.stepstone.de/account',
    loggedInSelector: '[data-testid="user-menu"], [aria-label="Mein Konto"], a[href="/mein-konto"], a[href*="/bewerbungen"]',
  },
  linkedin: {
    domain:           '.linkedin.com',
    loginUrl:         'https://www.linkedin.com/login',
    sessionCheckUrl:  'https://www.linkedin.com/feed',
    loggedInSelector: '[data-control-name="nav.homepage"], .global-nav__me-photo, #global-nav',
  },
  indeed: {
    domain:           '.indeed.com',
    loginUrl:         'https://secure.indeed.com/account/login',
    sessionCheckUrl:  'https://www.indeed.com/account',
    loggedInSelector: '#indeed-ia, [data-gnav-element-name="AccountMenu"]',
  },
}

// ─── Service ──────────────────────────────────────────────────────────────────

export class SessionService {

  // ── Save cookies ─────────────────────────────────────────────────────────────
  // Called immediately after a successful login. Extracts all cookies for the
  // platform's domain from the Playwright context and upserts them in the DB.

  async saveCookies(
    userId: string,
    platform: Platform,
    context: BrowserContext,
  ): Promise<void> {
    const config = PLATFORM_CONFIG[platform]
    const all    = await context.cookies()

    // Keep only cookies that belong to this platform's domain
    const relevant = all.filter(c =>
      c.domain === config.domain || c.domain.endsWith(config.domain)
    ) as StoredCookie[]

    if (relevant.length === 0) {
      logger.warn(`[SessionService] No cookies found for domain ${config.domain}`)
    }

    await prisma.userSession.upsert({
      where:  { userId_platform: { userId, platform } },
      create: { userId, platform, cookies: relevant as object[], isValid: true },
      update: { cookies: relevant as object[], lastLogin: new Date(), isValid: true },
    })

    logger.info(`[SessionService] Saved ${relevant.length} cookies for ${userId}/${platform}`)
  }

  // ── Load cookies ─────────────────────────────────────────────────────────────
  // Returns stored cookies or null if no valid session exists.

  async loadCookies(userId: string, platform: Platform): Promise<StoredCookie[] | null> {
    const session = await prisma.userSession.findUnique({
      where: { userId_platform: { userId, platform } },
    })

    if (!session || !session.isValid) return null

    return session.cookies as unknown as StoredCookie[]
  }

  // ── Inject cookies into context ───────────────────────────────────────────────
  // Adds stored cookies to the Playwright context before any navigation.

  async injectCookies(
    userId: string,
    platform: Platform,
    context: BrowserContext,
  ): Promise<boolean> {
    const cookies = await this.loadCookies(userId, platform)
    if (!cookies || cookies.length === 0) {
      logger.info(`[SessionService] No stored cookies for ${userId}/${platform}`)
      return false
    }

    // Playwright requires expires as a number; -1 session cookies are fine
    await context.addCookies(cookies.map(c => ({
      ...c,
      expires: c.expires === -1 ? undefined : c.expires,
    })))

    logger.info(`[SessionService] Injected ${cookies.length} cookies for ${userId}/${platform}`)
    return true
  }

  // ── Validate session ──────────────────────────────────────────────────────────
  // Navigates to the platform's account page and checks for a logged-in element.
  // Updates isValid in the DB to reflect the result.

  async validateSession(
    userId: string,
    platform: Platform,
    context: BrowserContext,
  ): Promise<boolean> {
    const config = PLATFORM_CONFIG[platform]
    const page   = await context.newPage()

    let valid = false
    try {
      await page.goto(config.sessionCheckUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 })

      const currentUrl = page.url()
      const blockedUrl = (
        currentUrl.includes('login') ||
        currentUrl.includes('signin') ||
        currentUrl.includes('access-denied')
      )

      if (blockedUrl) {
        logger.info(`[SessionService] Session expired for ${userId}/${platform} — redirected to: ${currentUrl}`)
      } else {
        // Condition 1: a known logged-in element is present in the DOM
        const indicator    = page.locator(config.loggedInSelector).first()
        const selectorHit  = (await indicator.count()) > 0

        // Condition 2 (StepStone-specific): we're on the platform domain and
        // not on any login/denied page — i.e. a successful post-login homepage.
        const urlIndicates = platform === 'stepstone'
          ? currentUrl.includes('stepstone.de') && !blockedUrl
          : false

        valid = selectorHit || urlIndicates

        logger.info(
          `[SessionService] Session ${valid ? 'valid' : 'invalid'} for ${userId}/${platform} `
          + `(selector=${selectorHit}, url=${urlIndicates}, currentUrl=${currentUrl})`
        )
      }
    } catch (err) {
      logger.warn(`[SessionService] Validation failed for ${userId}/${platform}: ${err}`)
    } finally {
      await page.close()
    }

    // Persist validity state
    await prisma.userSession.updateMany({
      where: { userId, platform },
      data:  { isValid: valid },
    })

    return valid
  }

  // ── Invalidate session ────────────────────────────────────────────────────────

  async invalidateSession(userId: string, platform: Platform): Promise<void> {
    await prisma.userSession.updateMany({
      where: { userId, platform },
      data:  { isValid: false },
    })
    logger.info(`[SessionService] Invalidated session for ${userId}/${platform}`)
  }

  // ── Session status ────────────────────────────────────────────────────────────

  async getSessionStatus(userId: string): Promise<Record<Platform, { isValid: boolean; lastLogin: Date | null }>> {
    const sessions = await prisma.userSession.findMany({
      where:  { userId },
      select: { platform: true, isValid: true, lastLogin: true },
    })

    const result = { stepstone: { isValid: false, lastLogin: null }, linkedin: { isValid: false, lastLogin: null }, indeed: { isValid: false, lastLogin: null } } as Record<Platform, { isValid: boolean; lastLogin: Date | null }>

    for (const s of sessions) {
      if (s.platform in result) {
        result[s.platform as Platform] = { isValid: s.isValid, lastLogin: s.lastLogin }
      }
    }
    return result
  }
}

export const sessionService = new SessionService()
export { PLATFORM_CONFIG }
