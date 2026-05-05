import path from 'path'
import { Router, Response, NextFunction } from 'express'
import { z } from 'zod'
import { chromium as chromiumExtra } from 'playwright-extra'
import StealthPlugin from 'puppeteer-extra-plugin-stealth'
import type { BrowserContext } from 'playwright'
import { authenticate, AuthRequest } from '../middleware/auth'
import { autoApplyService, saveApplication, type CandidateAnswers, type SkillLevel } from '../services/autoApply/AutoApplyService'
import { sessionService, PLATFORM_CONFIG, type Platform } from '../services/autoApply/SessionService'
import { prisma } from '../utils/prisma'
import { logger } from '../utils/logger'

// Stealth applied once at module load (shared with AutoApplyService)
chromiumExtra.use(StealthPlugin())


export const autoApplyRoutes = Router()
autoApplyRoutes.use(authenticate)

// ─── Schemas ──────────────────────────────────────────────────────────────────

const TriggerSchema = z.object({
  jobUrl:   z.string().url('jobUrl must be a valid URL'),
  jobId:    z.string().min(1).optional(),
  platform: z.enum(['stepstone', 'linkedin', 'indeed']).optional(),
})

const LoginSchema = z.object({
  platform: z.enum(['stepstone', 'linkedin', 'indeed']),
  email:    z.string().email(),
  password: z.string().min(1),
})

// ─── POST /api/auto-apply/trigger ─────────────────────────────────────────────

autoApplyRoutes.post('/trigger', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { jobUrl, jobId, platform } = TriggerSchema.parse(req.body)
    const userId = req.userId!

    const [user, profile, resume] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } }),
      prisma.candidateProfile.findUnique({
        where: { userId },
        select: {
          fullName: true, phone: true, summary: true,
          // Application Q&A answers
          nationality: true, euWorkPermit: true, availableFrom: true,
          hoursPerWeekMin: true, hoursPerWeekMax: true,
          officeCommute: true, salaryNegotiable: true,
          germanLevel: true, skillLevels: true,
          remoteAnswer: true, willingToRelocate: true,
        },
      }),
      prisma.resume.findFirst({ where: { userId, isDefault: true }, select: { id: true, filePath: true }, orderBy: { createdAt: 'desc' } }),
    ])

    // Use profile summary as cover letter text if no explicit override provided
    const coverLetter: string | undefined =
      typeof req.body?.coverLetter === 'string' && req.body.coverLetter.trim()
        ? req.body.coverLetter.trim()
        : (profile?.summary ?? undefined)

    // Build CandidateAnswers from profile (all fields have DB-level defaults so
    // they will always be present once the profile row exists)
    const answers: CandidateAnswers | undefined = profile ? {
      nationality:       profile.nationality      ?? 'Pakistani',
      euWorkPermit:      profile.euWorkPermit      ?? 'Nein',
      availableFrom:     profile.availableFrom     ?? null,
      hoursPerWeekMin:   profile.hoursPerWeekMin   ?? 40,
      hoursPerWeekMax:   profile.hoursPerWeekMax   ?? 40,
      officeCommute:     profile.officeCommute     ?? 'Umzug ist eine Option',
      salaryNegotiable:  profile.salaryNegotiable  ?? false,
      germanLevel:       profile.germanLevel       ?? 'Gute Kenntnisse (B1, B2)',
      skillLevels:       (profile.skillLevels as SkillLevel[] | null) ?? [],
      remoteAnswer:      profile.remoteAnswer      ?? '',
      willingToRelocate: profile.willingToRelocate ?? true,
    } : undefined

    const candidateData = {
      name:        profile?.fullName ?? user?.name ?? 'Applicant',
      email:       user?.email ?? '',
      phone:       profile?.phone ?? '',
      cvPath:      resume?.filePath ?? '',
      coverLetter,
      answers,
    }

    logger.info(`[auto-apply/trigger] user=${userId} platform=${platform ?? 'none'} url=${jobUrl}`)

    const result = await autoApplyService.fillApplication(jobUrl, candidateData, userId, platform)

    // Persist the outcome whenever a jobId is provided
    if (jobId) {
      await saveApplication({
        userId,
        jobListingId: jobId,
        result,
        resumeId:     resume?.id,
      })
    }

    res.json(result)
  } catch (err) {
    next(err)
  }
})

// ─── POST /api/auto-apply/login ───────────────────────────────────────────────
// Opens Playwright with the real Chrome profile, logs into the platform using
// the provided credentials, saves the resulting cookies to UserSession in the DB.

autoApplyRoutes.post('/login', async (req: AuthRequest, res: Response, next: NextFunction) => {
  let context: BrowserContext | null = null

  try {
    const { platform, email, password } = LoginSchema.parse(req.body)
    const userId = req.userId!
    const config = PLATFORM_CONFIG[platform]

    logger.info(`[auto-apply/login] user=${userId} platform=${platform}`)

    // Use a plain launch — no userDataDir so Chrome's profile lock is never
    // touched. Cookies are captured after login and stored in the DB instead.
    // playwright-extra + StealthPlugin mask automation signals before launch.
    const browser = await (chromiumExtra as unknown as typeof import('playwright').chromium).launch({
      headless: false,
      slowMo:   100,   // 100 ms between every action — looks human to bot detectors
      args: [
        '--no-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-infobars',
        '--disable-dev-shm-usage',
        '--window-size=1280,900',
      ],
    })
    context = await browser.newContext({
      viewport:  { width: 1280, height: 900 },
      locale:    'de-DE',
      userAgent: (
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
        + 'AppleWebKit/537.36 (KHTML, like Gecko) '
        + 'Chrome/125.0.6422.141 Safari/537.36'
      ),
      extraHTTPHeaders: {
        'Accept-Language':          'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
        'Accept':                   'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Upgrade-Insecure-Requests': '1',
        'Sec-Fetch-Dest':           'document',
        'Sec-Fetch-Mode':           'navigate',
        'Sec-Fetch-Site':           'none',
        'Sec-Fetch-User':           '?1',
      },
    })

    const page = await context.newPage()

    // ── Visit homepage first to establish session cookies ──────────────────
    const homepageUrl = config.loginUrl.replace(/\/account.*$/, '')
    await page.goto(homepageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    await page.waitForTimeout(2_000)

    // Dismiss cookie banner before interacting with anything else
    const cookieBtns = [
      '#onetrust-accept-btn-handler',
      'button[id*="accept" i]',
      'button[aria-label*="accept" i]',
      'button[aria-label*="akzeptieren" i]',
      '.cc-accept',
    ]
    for (const sel of cookieBtns) {
      const btn = page.locator(sel).first()
      if ((await btn.count()) > 0) {
        await btn.click({ timeout: 3_000 }).catch(() => {})
        await page.waitForTimeout(800)
        break
      }
    }

    // ── StepStone login flow ────────────────────────────────────────────────
    // StepStone uses a modal — DO NOT navigate to /account/login directly;
    // that URL returns "Access denied" for automated browsers.
    // Instead click the Login button in the nav to open the modal naturally.
    if (platform === 'stepstone') {
      // Click the Login / Einloggen button in the top navigation
      const loginBtn = page.locator(
        'button:has-text("Login"), a:has-text("Login"), '
        + 'button:has-text("Einloggen"), a:has-text("Einloggen")'
      ).first()
      await loginBtn.waitFor({ timeout: 10_000 })
      await loginBtn.click()

      // Wait for the email input inside the modal/drawer to appear
      const emailInput = page.locator(
        'input[type="email"], input[name="email"], input[id*="email" i]'
      ).first()
      await emailInput.waitFor({ state: 'visible', timeout: 10_000 })
      await page.waitForTimeout(500)

      // Type credentials with realistic keystroke delays
      await emailInput.pressSequentially(email, { delay: 80 })
      await page.waitForTimeout(400)

      await page.locator(
        'input[type="password"], input[name="password"], input[id*="password" i]'
      ).first().pressSequentially(password, { delay: 80 })
      await page.waitForTimeout(400)

      // Click the submit button inside the modal
      await page.locator(
        'button[type="submit"], button:has-text("Einloggen"), button:has-text("Anmelden")'
      ).first().click()
    }

    // ── LinkedIn login flow ─────────────────────────────────────────────────
    if (platform === 'linkedin') {
      await page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.locator('#username, input[name="session_key"]').first().fill(email)
      await page.locator('#password, input[name="session_password"]').first().fill(password)
      await page.locator('button[type="submit"], button:has-text("Sign in")').first().click()
    }

    // ── Indeed login flow ───────────────────────────────────────────────────
    if (platform === 'indeed') {
      await page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.locator('input[type="email"], #ifl-InputFormField-3').first().fill(email)
      await page.locator('button[type="submit"]').first().click()
      await page.waitForTimeout(1_500)
      await page.locator('input[type="password"]').first().fill(password)
      await page.locator('button[type="submit"]').first().click()
    }

    // Wait for the modal to close / page to update after submit (up to 15 s).
    // StepStone may not fire a navigation event since it's a modal — so we
    // just wait for the URL to change OR for a known post-login element.
    await Promise.race([
      page.waitForNavigation({ timeout: 15_000, waitUntil: 'domcontentloaded' }),
      page.waitForSelector(
        '[data-at="header-user-menu"], [aria-label*="Mein Konto" i], [class*="userMenu"]',
        { timeout: 15_000 }
      ),
    ]).catch(() => {/* may not fire on modal-based login */})

    // Check for 2FA / CAPTCHA — if still on the login page, surface it
    const finalUrl = page.url()
    if (finalUrl.includes('login') || finalUrl.includes('signin') || finalUrl.includes('checkpoint')) {
      const screenshot = path.join(
        process.env.SCREENSHOTS_DIR ?? 'uploads/screenshots',
        `${Date.now()}-login-blocked.png`,
      )
      await page.screenshot({ path: screenshot }).catch(() => {})
      await page.close()
      return res.status(400).json({
        success: false,
        message: 'Login failed or 2FA/CAPTCHA required. Check the browser window.',
        screenshotPath: screenshot,
        finalUrl,
      })
    }

    // Verify the session is actually valid
    const valid = await sessionService.validateSession(userId, platform, context)
    if (!valid) {
      await page.close()
      return res.status(400).json({
        success: false,
        message: 'Credentials accepted but session check failed. The account may require verification.',
        finalUrl,
      })
    }

    // Save cookies to the DB
    await sessionService.saveCookies(userId, platform, context)
    await page.close()

    logger.info(`[auto-apply/login] Login successful for ${userId}/${platform}`)
    res.json({ success: true, platform, message: `Logged into ${platform} successfully. Session saved.` })

  } catch (err) {
    console.error('[auto-apply/login] FATAL ERROR:')
    console.error(err instanceof Error ? err.stack : err)
    next(err)
  } finally {
    await context?.close().catch((closeErr) => {
      console.error('[auto-apply/login] Failed to close browser context:', closeErr)
    })
  }
})

// ─── GET /api/auto-apply/sessions ─────────────────────────────────────────────
// Returns the login status for all platforms for the authenticated user.

autoApplyRoutes.get('/sessions', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const status = await sessionService.getSessionStatus(req.userId!)
    res.json(status)
  } catch (err) {
    next(err)
  }
})

// ─── DELETE /api/auto-apply/sessions/:platform ────────────────────────────────

autoApplyRoutes.delete('/sessions/:platform', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schema = z.object({ platform: z.enum(['stepstone', 'linkedin', 'indeed']) })
    const { platform } = schema.parse(req.params)
    await sessionService.invalidateSession(req.userId!, platform as Platform)
    res.json({ success: true, platform })
  } catch (err) {
    next(err)
  }
})
