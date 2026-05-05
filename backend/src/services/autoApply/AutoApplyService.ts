/**
 * AutoApplyService — Playwright-powered job application form filler.
 *
 * Strategy:
 *  1. Navigate to the job URL.
 *  2. Find and click an "Apply" button (EN + DE variants).
 *  3. Detect form fields by type + label / placeholder / name / id heuristics.
 *  4. Fill name, email, phone; upload CV file if a file input is found.
 *  5. Take a screenshot of the filled form.
 *  6. Return result WITHOUT submitting — human review step.
 */

import path from 'path'
import fs from 'fs'
import { chromium as chromiumExtra } from 'playwright-extra'
import StealthPlugin from 'puppeteer-extra-plugin-stealth'
import type { BrowserContext, Page } from 'playwright'
import { logger } from '../../utils/logger'
import { prisma } from '../../utils/prisma'
import { sessionService, type Platform } from './SessionService'

// Apply stealth once at module load
chromiumExtra.use(StealthPlugin())

// ─── Types ────────────────────────────────────────────────────────────────────

// ─── Candidate Q&A answers (Auswahlfragen) ────────────────────────────────────

export interface SkillLevel {
  skill:  string   // e.g. "Docker", "Kubernetes"
  level:  string   // e.g. "Experte", "Fortgeschritten"
}

export interface CandidateAnswers {
  nationality:      string         // e.g. "Pakistani"
  euWorkPermit:     string         // "Ja" | "Nein"
  availableFrom:    Date | null    // null → 1 month from today
  hoursPerWeekMin:  number         // e.g. 40
  hoursPerWeekMax:  number         // e.g. 40
  officeCommute:    string         // e.g. "Umzug ist eine Option"
  salaryNegotiable: boolean
  germanLevel:      string         // e.g. "Gute Kenntnisse (B1, B2)"
  skillLevels:      SkillLevel[]   // per-skill dropdown answers
  remoteAnswer:     string         // free-text answer for remote/presence questions
  willingToRelocate: boolean
}

const DEFAULT_ANSWERS: CandidateAnswers = {
  nationality:       'Pakistani',
  euWorkPermit:      'Nein',
  availableFrom:     null,
  hoursPerWeekMin:   40,
  hoursPerWeekMax:   40,
  officeCommute:     'Umzug ist eine Option',
  salaryNegotiable:  false,
  germanLevel:       'Gute Kenntnisse (B1, B2)',
  skillLevels:       [],
  remoteAnswer:      'Ich bin bereit, vor Ort zu arbeiten und kann umziehen',
  willingToRelocate: true,
}

export interface CandidateData {
  name:           string
  email:          string
  phone:          string
  cvPath:         string    // absolute path to the CV file (PDF or DOCX)
  coverLetter?:   string    // generated cover letter text (pasted into textarea if present)
  answers?:       CandidateAnswers
  jobDescription?: string   // optional — passed to AI fallback for context
}

export interface ApplyResult {
  status: 'submitted' | 'applied' | 'manual_required' | 'no_apply_button' | 'no_form' | 'error'
  screenshotPath?:             string   // filled-form screenshot
  confirmationScreenshotPath?: string   // post-submit confirmation screenshot
  fieldsFound: string[]
  message?: string
  applyUrl?: string   // set when status === 'manual_required'
}

// ─── Constants ────────────────────────────────────────────────────────────────

const SCREENSHOTS_DIR = process.env.SCREENSHOTS_DIR
  ?? path.resolve(process.cwd(), 'uploads', 'screenshots')


// Button text patterns for EN and DE
const APPLY_BUTTON_TEXTS = [
  /^apply(\s+now|\s+online|\s+here)?$/i,
  /^jetzt\s+bewerben$/i,
  /^online\s+bewerben$/i,
  /^bewerben$/i,
  /^apply\s+for\s+this\s+job$/i,
  /^quick\s+apply$/i,
  /^easy\s+apply$/i,
  /^bewerbung\s+einreichen$/i,
]

// Additional CSS selectors to try when text matching fails
const APPLY_BUTTON_SELECTORS = [
  '[data-testid*="apply"]',
  '[data-cy*="apply"]',
  '[class*="apply-button"]',
  '[class*="applyButton"]',
  '[id*="apply-button"]',
  'a[href*="apply"]',
  'button[aria-label*="apply" i]',
  'button[aria-label*="bewerben" i]',
]

// How long to wait for the form to appear after clicking Apply (ms)
const FORM_WAIT_MS = 10_000
// Delay between keystrokes — feels more human
const TYPE_DELAY_MS = 40

// ─── StepStone form selectors ─────────────────────────────────────────────────
// StepStone "Einfach bewerben" modal uses stable name/placeholder attributes.
// Listed from most to least specific so the first match wins.

const SS_FIELD_SELECTORS: Array<{ role: 'firstName' | 'lastName' | 'email' | 'phone'; selectors: string[] }> = [
  {
    role: 'firstName',
    selectors: [
      'input[name="firstName"]',
      'input[id*="firstName" i]',
      'input[autocomplete="given-name"]',
      'input[placeholder*="Vorname" i]',
      'input[placeholder*="First name" i]',
      'input[aria-label*="Vorname" i]',
      'input[aria-label*="First name" i]',
    ],
  },
  {
    role: 'lastName',
    selectors: [
      'input[name="lastName"]',
      'input[id*="lastName" i]',
      'input[autocomplete="family-name"]',
      'input[placeholder*="Nachname" i]',
      'input[placeholder*="Last name" i]',
      'input[aria-label*="Nachname" i]',
      'input[aria-label*="Last name" i]',
    ],
  },
  {
    role: 'email',
    selectors: [
      'input[type="email"]',
      'input[name="email"]',
      'input[id*="email" i]',
      'input[autocomplete="email"]',
      'input[placeholder*="E-Mail" i]',
    ],
  },
  {
    role: 'phone',
    selectors: [
      'input[type="tel"]',
      'input[name="phone"]',
      'input[name="phoneNumber"]',
      'input[id*="phone" i]',
      'input[autocomplete="tel"]',
      'input[placeholder*="Telefon" i]',
      'input[placeholder*="Phone" i]',
    ],
  },
]

// Cover letter: textarea selectors checked in order
const SS_COVER_LETTER_SELECTORS = [
  'textarea[name*="cover" i]',
  'textarea[name*="letter" i]',
  'textarea[name*="anschreiben" i]',
  'textarea[name*="motivation" i]',
  'textarea[id*="cover" i]',
  'textarea[id*="letter" i]',
  'textarea[id*="anschreiben" i]',
  'textarea[placeholder*="Anschreiben" i]',
  'textarea[placeholder*="Motivationsschreiben" i]',
  'textarea[placeholder*="cover letter" i]',
  'textarea[aria-label*="Anschreiben" i]',
  'textarea[aria-label*="cover letter" i]',
  // Generic: the only / first textarea visible in the form
  'textarea',
]

// "Next step" button — used between multi-step StepStone form steps
const NEXT_BUTTON_SELECTORS = [
  // StepStone data-at attributes for the "Weiter" (next) button
  '[data-at="apply-form-next-button"]',
  '[data-testid="apply-form-next-button"]',
  '[data-at*="next-button"]',
  '[data-testid*="next"]',
  // German text
  'button:has-text("Weiter")',
  'button:has-text("Nächster Schritt")',
  'button:has-text("Weiter zu")',
  'button:has-text("Fortfahren")',
  // English text
  'button:has-text("Next")',
  'button:has-text("Continue")',
  'button:has-text("Next step")',
]

// Final submit button selectors (used only on the last step)
const SUBMIT_BUTTON_SELECTORS = [
  // StepStone-specific data attributes
  '[data-at="apply-form-submit-button"]',
  '[data-testid="apply-form-submit-button"]',
  '[data-at*="submit" i]',
  '[data-testid*="submit" i]',
  '[data-cy*="submit" i]',
  // Type-based (most reliable cross-platform)
  'button[type="submit"]',
  'input[type="submit"]',
  // German text variants (StepStone DE)
  'button:has-text("Bewerbung absenden")',
  'button:has-text("Bewerbung senden")',
  'button:has-text("Absenden")',
  'button:has-text("Jetzt bewerben")',
  'button:has-text("Senden")',
  // English text variants
  'button:has-text("Submit application")',
  'button:has-text("Submit")',
  'button:has-text("Send")',
  'button:has-text("Send application")',
]

// Auswahlfragen step — selectors for the screening-questions panel
const SS_AUSWAHLFRAGEN = {
  // Container that signals we are on the Auswahlfragen step
  stepIndicators: [
    '[data-at="auswahlfragen"]',
    '[data-testid*="auswahlfragen" i]',
    '[class*="auswahlfragen" i]',
    // Heading text fallback
    'h2:has-text("Auswahlfragen")',
    'h3:has-text("Auswahlfragen")',
    'legend:has-text("Auswahlfragen")',
    '[class*="screeningQuestion" i]',
    '[data-at*="screening" i]',
  ],
  // EU work permit dropdown
  euPermit: [
    'select[name*="permit" i]',
    'select[name*="arbeitsgenehmigung" i]',
    'select[id*="permit" i]',
    'select[id*="arbeitsgenehmigung" i]',
    'select[aria-label*="Arbeitsgenehmigung" i]',
    'select[aria-label*="work permit" i]',
    // Broad fallback: any select whose label/nearby text mentions the phrase
  ],
  // Availability date "Ab" (from) field
  availFrom: [
    'input[name*="availableFrom" i]',
    'input[name*="verfügbarAb" i]',
    'input[name*="startDate" i]',
    'input[id*="availableFrom" i]',
    'input[placeholder*="Ab" i]',
    'input[aria-label*="Ab" i]',
    'input[aria-label*="Available from" i]',
    'input[aria-label*="Verfügbar ab" i]',
  ],
  // Availability date "Bis" (to) field
  availTo: [
    'input[name*="availableTo" i]',
    'input[name*="verfügbarBis" i]',
    'input[name*="endDate" i]',
    'input[id*="availableTo" i]',
    'input[placeholder*="Bis" i]',
    'input[aria-label*="Bis" i]',
    'input[aria-label*="Available to" i]',
    'input[aria-label*="Verfügbar bis" i]',
  ],
  // Hours per week "Von" (from)
  hoursFrom: [
    'input[name*="hoursFrom" i]',
    'input[name*="stundenVon" i]',
    'input[name*="hoursMin" i]',
    'input[id*="hoursFrom" i]',
    'input[aria-label*="Von" i]',
    'input[aria-label*="Stunden von" i]',
    'input[aria-label*="Hours from" i]',
  ],
  // Hours per week "Bis" (to)
  hoursTo: [
    'input[name*="hoursTo" i]',
    'input[name*="stundenBis" i]',
    'input[name*="hoursMax" i]',
    'input[id*="hoursTo" i]',
    'input[aria-label*="Stunden bis" i]',
    'input[aria-label*="Hours to" i]',
  ],
}

// Confirmation indicators — any of these appearing means the submit succeeded
const CONFIRMATION_SELECTORS = [
  '[data-at*="confirm" i]',
  '[data-testid*="success" i]',
  '[data-testid*="confirm" i]',
  '[class*="confirmation" i]',
  '[class*="success" i]',
]

const CONFIRMATION_TEXTS = [
  'Bewerbung gesendet',
  'Bewerbung eingegangen',
  'Vielen Dank',
  'Danke für',
  'Application sent',
  'Application submitted',
  'Thank you',
  'We have received',
  'Successfully submitted',
]

// ─── ATS platform detection ───────────────────────────────────────────────────

type ATS = 'workday' | 'greenhouse' | 'lever' | 'successfactors' | 'taleo' | 'smartrecruiters' | 'unknown'

function detectATS(url: string): ATS {
  if (/myworkdayjobs\.com|workday\.com/i.test(url))         return 'workday'
  if (/greenhouse\.io|boards\.greenhouse/i.test(url))        return 'greenhouse'
  if (/lever\.co/i.test(url))                                return 'lever'
  if (/successfactors\.(com|eu)/i.test(url))                 return 'successfactors'
  if (/taleo\.net|oracle\.com\/taleo/i.test(url))            return 'taleo'
  if (/smartrecruiters\.com/i.test(url))                     return 'smartrecruiters'
  return 'unknown'
}

// ─── Field heuristics ─────────────────────────────────────────────────────────

type FieldRole = 'name' | 'firstName' | 'lastName' | 'email' | 'phone' | 'unknown'

const FIELD_HINTS: Record<FieldRole, RegExp> = {
  name:      /\b(full[\s_-]?name|name|vorname|nachname|full name)\b/i,
  firstName: /\b(first[\s_-]?name|vorname|given[\s_-]?name)\b/i,
  lastName:  /\b(last[\s_-]?name|nachname|family[\s_-]?name|surname)\b/i,
  email:     /\b(e[\s-]?mail|email)\b/i,
  phone:     /\b(phone|tel(?:efon)?|mobile|handy|mobil|cell)\b/i,
  unknown:   /.*/,
}

function inferRole(attrs: string, inputType: string): FieldRole {
  if (inputType === 'email') return 'email'
  if (inputType === 'tel')   return 'phone'

  const hay = attrs.toLowerCase()
  if (FIELD_HINTS.firstName.test(hay)) return 'firstName'
  if (FIELD_HINTS.lastName.test(hay))  return 'lastName'
  if (FIELD_HINTS.name.test(hay))      return 'name'
  if (FIELD_HINTS.email.test(hay))     return 'email'
  if (FIELD_HINTS.phone.test(hay))     return 'phone'
  return 'unknown'
}

// ─── Service ──────────────────────────────────────────────────────────────────

export class AutoApplyService {
  private browser: import('playwright').Browser | null = null
  private context: BrowserContext | null = null

  // ── Launch ──────────────────────────────────────────────────────────────────

  async launch(): Promise<void> {
    this.browser = await (
      chromiumExtra as unknown as typeof import('playwright').chromium
    ).launch({
      headless: false,
      slowMo:   50,
      args: [
        '--no-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-infobars',
        '--disable-dev-shm-usage',
        '--window-size=1280,900',
      ],
    })
    this.context = await this.browser.newContext({
      viewport:  { width: 1280, height: 900 },
      locale:    'de-DE',
      userAgent: (
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
        + 'AppleWebKit/537.36 (KHTML, like Gecko) '
        + 'Chrome/125.0.6422.141 Safari/537.36'
      ),
    })
  }

  async close(): Promise<void> {
    await this.context?.close()
    await this.browser?.close()
    this.context = null
    this.browser = null
  }

  // ── Main entry point ────────────────────────────────────────────────────────

  async fillApplication(
    jobUrl:    string,
    candidate: CandidateData,
    userId?:   string,
    platform?: Platform,
  ): Promise<ApplyResult> {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true })

    const launched = !this.context
    if (launched) await this.launch()

    // Inject stored cookies before opening the page so the platform
    // sees the user as already logged in (no redirect to login wall).
    if (userId && platform) {
      const injected = await sessionService.injectCookies(userId, platform, this.context!)
      if (!injected) {
        logger.warn(`[AutoApply] No stored session for ${userId}/${platform} — proceeding without cookies`)
      }
    }

    const page = await this.context!.newPage()

    try {
      return await this._run(page, jobUrl, candidate)
    } finally {
      await page.close()
      if (launched) await this.close()
    }
  }

  // ── Core logic ──────────────────────────────────────────────────────────────
  //
  // Confirmed StepStone "Einfach bewerben" flow:
  //
  //   [job page]
  //      ↓  click "Jetzt bewerben" / "Bewerben"
  //   [Zusammenfassung]   ← appears FIRST for logged-in users (read-only summary)
  //      ↓  click "Bewerbung fortsetzen"
  //   [Contact form]      ← name, email, phone, CV upload, optional cover letter
  //      ↓  click "Weiter"
  //   [Auswahlfragen]     ← EU permit, availability dates, hours/week  (optional)
  //      ↓  click "Weiter" / final submit
  //   [Confirmation]      ← "Bewerbung gesendet" / "Vielen Dank"
  //
  // Cross-domain redirect → company portal → return manual_required immediately.

  private async _run(page: Page, jobUrl: string, candidate: CandidateData): Promise<ApplyResult> {
    const originHostname = new URL(jobUrl).hostname
    const fieldsFound:    string[] = []

    logger.info(`[AutoApply] Navigating to ${jobUrl}`)
    await page.goto(jobUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    await this._dismissCookieBanner(page)

    // ── Phase 1: click the Apply button ────────────────────────────────────
    const clicked = await this._clickApplyButton(page)
    if (!clicked) {
      return {
        status: 'no_apply_button',
        screenshotPath: await this._screenshot(page, 'no-apply-button'),
        fieldsFound: [],
        message: 'Could not find an Apply button on the page.',
      }
    }
    logger.info('[AutoApply] Apply button clicked — waiting for page reaction')
    await page.waitForTimeout(2_500)

    // ── Phase 2: cross-domain redirect → manual ─────────────────────────────
    const afterClickHostname = new URL(page.url()).hostname
    if (afterClickHostname !== originHostname) {
      logger.info(`[AutoApply] Redirected to external domain: ${afterClickHostname}`)
      await this._dismissCookieBanner(page)
      await page.waitForTimeout(1_000)
      return {
        status:         'manual_required',
        screenshotPath: await this._screenshot(page, 'company-portal'),
        fieldsFound:    [],
        applyUrl:       page.url(),
        message:        `This job uses a company portal (${afterClickHostname}). Open the link to apply manually.`,
      }
    }

    // ── Phase 3: Zusammenfassung (summary review) — comes BEFORE the form ───
    // StepStone shows a read-only pre-fill summary for logged-in users.
    // Must click "Bewerbung fortsetzen" to reach the actual editable form.
    const isSummary = await this._isZusammenfassung(page)
    if (isSummary) {
      logger.info('[AutoApply] Zusammenfassung detected — clicking "Bewerbung fortsetzen"')
      await this._screenshot(page, 'zusammenfassung')

      const continued = await this._clickWeiterBewerbung(page)
      if (!continued) {
        return {
          status:         'no_form',
          screenshotPath: await this._screenshot(page, 'zusammenfassung-stuck'),
          fieldsFound:    [],
          message:        '"Bewerbung fortsetzen" button not found on Zusammenfassung page.',
        }
      }

      // Wait for the contact form to appear
      await page.waitForSelector(
        'input[type="text"], input[type="email"], input[type="tel"]',
        { timeout: FORM_WAIT_MS },
      ).catch(() => null)
      await page.waitForTimeout(800)
      logger.info('[AutoApply] Contact form appeared after Zusammenfassung')
    }

    // ── Phase 4: contact form — name, email, phone, CV, cover letter ─────────
    const contactInputVisible = await page.locator(
      'input[type="text"], input[type="email"], input[type="tel"]'
    ).first().isVisible().catch(() => false)

    if (!contactInputVisible) {
      return {
        status:         'no_form',
        screenshotPath: await this._screenshot(page, 'no-contact-form'),
        fieldsFound:    [],
        message:        'No contact form found after clicking apply.',
      }
    }

    const contactFields = await this._fillStepStoneForm(page, candidate)
    fieldsFound.push(...contactFields)

    const cvUploaded = await this._uploadCv(page, candidate.cvPath)
    if (cvUploaded) fieldsFound.push('cv_upload')

    if (candidate.coverLetter) {
      const clFilled = await this._fillCoverLetter(page, candidate.coverLetter)
      if (clFilled) fieldsFound.push('cover_letter')
    }

    await page.waitForTimeout(400)
    const contactScreenshot = await this._screenshot(page, 'contact-form-filled')
    logger.info(`[AutoApply] Contact form filled: ${contactFields.join(', ')}`)

    // ── Phase 5: advance past the contact form (Weiter or submit) ────────────
    const afterContactSubmit = await this._clickSubmitButton(page)
    if (afterContactSubmit) {
      // Single-step form — went straight to confirmation
      await this._waitForConfirmation(page)
      logger.info('[AutoApply] Single-step form submitted')
      return {
        status:                      'submitted',
        screenshotPath:              contactScreenshot,
        confirmationScreenshotPath:  await this._screenshot(page, 'confirmation'),
        fieldsFound,
        message: `Application submitted. ${fieldsFound.length} field(s) filled.`,
      }
    }

    const afterContactNext = await this._clickNextButton(page)
    if (!afterContactNext) {
      logger.warn('[AutoApply] No Weiter/submit button after contact form')
      return {
        status:         'applied',
        screenshotPath: contactScreenshot,
        fieldsFound,
        message:        `Contact form filled but no Weiter button found. ${fieldsFound.length} field(s) filled.`,
      }
    }

    await page.waitForTimeout(1_500)
    logger.info('[AutoApply] Advanced past contact form')

    // ── Phase 6: Auswahlfragen (screening questions) — optional ──────────────
    const isAuswahl = await this._isAuswahlfragen(page)
    if (isAuswahl) {
      logger.info('[AutoApply] Auswahlfragen detected — filling screening questions')
      const auswahlFields = await this._fillAuswahlfragen(page, candidate.answers ?? DEFAULT_ANSWERS, candidate.jobDescription)
      fieldsFound.push(...auswahlFields)
      await page.waitForTimeout(400)
      await this._screenshot(page, 'auswahlfragen-filled')
      logger.info(`[AutoApply] Auswahlfragen filled: ${auswahlFields.join(', ')}`)

      // Submit or Weiter out of Auswahlfragen
      const auswahlSubmit = await this._clickSubmitButton(page)
      if (auswahlSubmit) {
        await this._waitForConfirmation(page)
        logger.info('[AutoApply] Submitted after Auswahlfragen')
        return {
          status:                      'submitted',
          screenshotPath:              contactScreenshot,
          confirmationScreenshotPath:  await this._screenshot(page, 'confirmation'),
          fieldsFound,
          message: `Application submitted (with Auswahlfragen). ${fieldsFound.length} field(s) filled.`,
        }
      }

      const auswahlNext = await this._clickNextButton(page)
      if (!auswahlNext) {
        logger.warn('[AutoApply] No submit/Weiter after Auswahlfragen')
        return {
          status:         'applied',
          screenshotPath: contactScreenshot,
          fieldsFound,
          message:        `Auswahlfragen filled but no submit/Weiter found. ${fieldsFound.length} field(s) filled.`,
        }
      }
      await page.waitForTimeout(1_500)
      logger.info('[AutoApply] Advanced past Auswahlfragen')
    }

    // ── Phase 7: any remaining steps + final submit ──────────────────────────
    // Extra safety for any additional steps StepStone may introduce.
    const MAX_EXTRA = 4
    for (let extra = 0; extra < MAX_EXTRA; extra++) {
      const step = await this._detectStep(page)
      if (step === 'confirmation') break

      await this._screenshot(page, `extra-step-${extra + 1}`)
      logger.info(`[AutoApply] Extra step ${extra + 1}: ${step}`)

      const didSubmit = await this._clickSubmitButton(page)
      if (didSubmit) {
        await this._waitForConfirmation(page)
        return {
          status:                      'submitted',
          screenshotPath:              contactScreenshot,
          confirmationScreenshotPath:  await this._screenshot(page, 'confirmation'),
          fieldsFound,
          message: `Application submitted after ${extra + 1} extra step(s). ${fieldsFound.length} field(s) filled.`,
        }
      }

      const didNext = await this._clickNextButton(page)
      if (!didNext) break
      await page.waitForTimeout(1_500)
    }

    // ── Final check: already on confirmation? ────────────────────────────────
    if (await this._isConfirmation(page)) {
      return {
        status:                      'submitted',
        screenshotPath:              contactScreenshot,
        confirmationScreenshotPath:  await this._screenshot(page, 'confirmation'),
        fieldsFound,
        message: `Application submitted. ${fieldsFound.length} field(s) filled.`,
      }
    }

    // Did not reach confirmation — return best-effort applied state
    logger.warn('[AutoApply] Did not reach confirmation page')
    return {
      status:         'applied',
      screenshotPath: contactScreenshot,
      fieldsFound,
      message: `Form filled but confirmation not detected. ${fieldsFound.length} field(s) filled.`,
    }
  }

  // ── StepStone internal form ─────────────────────────────────────────────────

  /**
   * Fill the StepStone "Einfach bewerben" form fields.
   * Uses the SS_FIELD_SELECTORS list, trying each selector in order until
   * one matches a visible, enabled input, then fills it.
   * Falls back to the generic heuristic filler for any field not matched.
   */
  private async _fillStepStoneForm(page: Page, candidate: CandidateData): Promise<string[]> {
    const nameParts = candidate.name.trim().split(/\s+/)
    const firstName = nameParts[0] ?? candidate.name
    const lastName  = nameParts.slice(1).join(' ') || candidate.name

    const values: Record<string, string> = {
      firstName,
      lastName,
      email: candidate.email,
      phone: candidate.phone,
    }

    const filled: string[] = []

    for (const { role, selectors } of SS_FIELD_SELECTORS) {
      const value = values[role]
      if (!value) continue

      let matched = false
      for (const sel of selectors) {
        try {
          const el = page.locator(sel).first()
          if ((await el.count()) === 0) continue
          if (!(await el.isVisible().catch(() => false))) continue
          if (!(await el.isEnabled().catch(() => false))) continue

          await el.click()
          await el.selectText().catch(() => {})
          await el.pressSequentially(value, { delay: TYPE_DELAY_MS })
          filled.push(role)
          matched = true
          break
        } catch { /* try next selector */ }
      }

      if (!matched) {
        logger.debug(`[AutoApply] No selector matched for field: ${role}`)
      }
    }

    // If we failed to match any field at all, fall back to the generic filler
    if (filled.length === 0) {
      logger.info('[AutoApply] StepStone-specific selectors matched nothing — using generic filler')
      const fallback = await this._fillForm(page, candidate)
      filled.push(...fallback)
    }

    return filled
  }

  /**
   * Find a cover letter textarea and fill it with the provided text.
   * Returns true if a textarea was found and filled.
   */
  private async _fillCoverLetter(page: Page, text: string): Promise<boolean> {
    for (const sel of SS_COVER_LETTER_SELECTORS) {
      try {
        const el = page.locator(sel).first()
        if ((await el.count()) === 0) continue
        if (!(await el.isVisible().catch(() => false))) continue
        if (!(await el.isEnabled().catch(() => false))) continue

        await el.click()
        await el.selectText().catch(() => {})
        await el.fill(text)   // fill() is faster than pressSequentially for long text
        logger.info(`[AutoApply] Cover letter filled via selector: ${sel}`)
        return true
      } catch { /* try next */ }
    }
    logger.debug('[AutoApply] No cover letter textarea found')
    return false
  }

  /**
   * Find and click the form submit button.
   * Returns true if a button was found and clicked.
   */
  private async _clickSubmitButton(page: Page): Promise<boolean> {
    for (const sel of SUBMIT_BUTTON_SELECTORS) {
      try {
        const el = page.locator(sel).first()
        if ((await el.count()) === 0) continue
        if (!(await el.isVisible().catch(() => false))) continue
        if (!(await el.isEnabled().catch(() => false))) continue

        await el.scrollIntoViewIfNeeded()
        await el.click({ timeout: 5_000 })
        logger.info(`[AutoApply] Submit button clicked via selector: ${sel}`)
        return true
      } catch { /* try next */ }
    }
    return false
  }

  /**
   * Wait for a post-submit confirmation signal — either a known success
   * selector/text in the DOM, a URL change, or a 5-second timeout fallback.
   */
  private async _waitForConfirmation(page: Page): Promise<void> {
    const selectorList = CONFIRMATION_SELECTORS.join(', ')

    // Build a locator that matches any visible confirmation text
    const textLocator = page.locator('body').filter({
      hasText: new RegExp(CONFIRMATION_TEXTS.join('|'), 'i'),
    })

    await Promise.race([
      // Option A: known confirmation CSS selector appears
      page.waitForSelector(selectorList, { timeout: 10_000 }).catch(() => null),
      // Option B: known confirmation text appears in the body
      textLocator.waitFor({ timeout: 10_000 }).catch(() => null),
      // Option C: URL changes (redirect to a thank-you page)
      page.waitForURL(u => u.toString() !== page.url(), { timeout: 10_000 }).catch(() => null),
      // Option D: fixed fallback so we never block for more than 8 s
      page.waitForTimeout(8_000),
    ])
  }

  // ── Step detection ──────────────────────────────────────────────────────────

  /**
   * Identify which step of the StepStone wizard is currently visible.
   * Returns a step name so _run() can dispatch to the right filler.
   */
  // ── Focused page-state detectors ────────────────────────────────────────────

  /** True when the Zusammenfassung (pre-form summary) page is visible. */
  private async _isZusammenfassung(page: Page): Promise<boolean> {
    const text = (await page.locator('body').innerText({ timeout: 2_000 }).catch(() => '')).toLowerCase()
    return (
      text.includes('zusammenfassung') ||
      text.includes('bewerbung fortsetzen') ||
      text.includes('application summary') ||
      text.includes('review your application')
    )
  }

  /** True when the Auswahlfragen (screening questions) step is visible. */
  private async _isAuswahlfragen(page: Page): Promise<boolean> {
    for (const sel of SS_AUSWAHLFRAGEN.stepIndicators) {
      try {
        if ((await page.locator(sel).count()) > 0) return true
      } catch { /* try next */ }
    }
    const text = (await page.locator('body').innerText({ timeout: 2_000 }).catch(() => '')).toLowerCase()
    return text.includes('auswahlfragen') || text.includes('screening question')
  }

  /** True when a confirmation / thank-you page is visible. */
  private async _isConfirmation(page: Page): Promise<boolean> {
    for (const sel of CONFIRMATION_SELECTORS) {
      if ((await page.locator(sel).count().catch(() => 0)) > 0) return true
    }
    const text = (await page.locator('body').innerText({ timeout: 2_000 }).catch(() => '')).toLowerCase()
    return CONFIRMATION_TEXTS.some(t => text.includes(t.toLowerCase()))
  }

  /**
   * Generic step detector used only for the extra-steps safety loop.
   * Returns a coarse label — good enough for logging and branching.
   */
  private async _detectStep(
    page: Page,
  ): Promise<'contact' | 'zusammenfassung' | 'auswahlfragen' | 'confirmation' | 'unknown'> {
    if (await this._isConfirmation(page))   return 'confirmation'
    if (await this._isZusammenfassung(page)) return 'zusammenfassung'
    if (await this._isAuswahlfragen(page))  return 'auswahlfragen'
    const hasInput = await page.locator('input[type="email"], input[type="tel"]').count()
    return hasInput > 0 ? 'contact' : 'unknown'
  }

  // ── "Weiter" / next-step button ─────────────────────────────────────────────

  private async _clickNextButton(page: Page): Promise<boolean> {
    for (const sel of NEXT_BUTTON_SELECTORS) {
      try {
        const el = page.locator(sel).first()
        if ((await el.count()) === 0) continue
        if (!(await el.isVisible().catch(() => false))) continue
        if (!(await el.isEnabled().catch(() => false))) continue

        await el.scrollIntoViewIfNeeded()
        await el.click({ timeout: 5_000 })
        logger.info(`[AutoApply] "Weiter" button clicked via selector: ${sel}`)
        return true
      } catch { /* try next */ }
    }
    return false
  }

  // ── "Bewerbung fortsetzen" — Zusammenfassung continue button ────────────────

  /**
   * Click the green "Bewerbung fortsetzen" (continue application) button that
   * appears on the StepStone summary/review page after step 1.
   * Tries specific selectors first, then falls back to any visible button whose
   * text contains the phrase.
   */
  private async _clickWeiterBewerbung(page: Page): Promise<boolean> {
    const selectors = [
      // Specific data-at / data-testid attributes StepStone commonly uses
      '[data-at="apply-form-continue-button"]',
      '[data-testid="apply-form-continue-button"]',
      '[data-at*="continue" i]',
      '[data-testid*="continue" i]',
      '[data-at*="fortsetzen" i]',
      // Green CTA buttons by text (most reliable across DOM changes)
      'button:has-text("Bewerbung fortsetzen")',
      'a:has-text("Bewerbung fortsetzen")',
      'button:has-text("Fortsetzen")',
      'button:has-text("Continue application")',
      'button:has-text("Continue")',
      '[role="button"]:has-text("Bewerbung fortsetzen")',
    ]

    for (const sel of selectors) {
      try {
        const el = page.locator(sel).first()
        if ((await el.count()) === 0) continue
        if (!(await el.isVisible().catch(() => false))) continue
        if (!(await el.isEnabled().catch(() => false))) continue

        await el.scrollIntoViewIfNeeded()
        await el.click({ timeout: 5_000 })
        logger.info(`[AutoApply] "Bewerbung fortsetzen" clicked via: ${sel}`)
        return true
      } catch { /* try next */ }
    }
    return false
  }

  // ── AI fallback for unknown questions ───────────────────────────────────────

  /**
   * Calls the AI service to generate an appropriate answer for an unknown
   * form question.  Returns empty string on error so callers can fall back.
   */
  private async _aiAnswerQuestion(
    question:    string,
    answers:     CandidateAnswers,
    jobDescription?: string,
  ): Promise<string> {
    const AI_SERVICE = process.env.AI_SERVICE_URL ?? 'http://localhost:8000'
    try {
      const res = await fetch(`${AI_SERVICE}/fill-form-answer`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          candidate_profile: {
            nationality:       answers.nationality,
            german_level:      answers.germanLevel,
            skills:            answers.skillLevels.map(s => `${s.skill} (${s.level})`),
            willing_to_relocate: answers.willingToRelocate,
            remote_preference: answers.remoteAnswer || 'willing to work on-site',
          },
          job_description: jobDescription ?? '',
          tone: 'professional',
        }),
      })
      if (!res.ok) return ''
      const data = await res.json() as { answer?: string }
      return (data.answer ?? '').trim()
    } catch {
      return ''
    }
  }

  /**
   * Given a list of option texts and an AI-generated answer string, return the
   * index of the best matching option (or -1 if none match well enough).
   */
  private _matchOptionToAnswer(options: string[], answer: string): number {
    if (!answer) return -1
    const a = answer.toLowerCase()
    // Exact match first
    let idx = options.findIndex(o => o.toLowerCase() === a)
    if (idx !== -1) return idx
    // Substring match — answer contains option text or vice-versa
    idx = options.findIndex(o => a.includes(o.toLowerCase()) || o.toLowerCase().includes(a))
    return idx
  }

  // ── Auswahlfragen (screening questions) step ────────────────────────────────

  /**
   * Helper: get label text associated with a form element.
   * Checks label[for=id], wrapping <label>, and aria-label in that order.
   */
  private async _getFieldLabel(locator: ReturnType<Page['locator']>): Promise<string> {
    return locator.evaluate((el: unknown) => {
      const e = el as {
        id: string
        getAttribute(k: string): string | null
        closest(q: string): { textContent: string | null } | null
        parentElement: { closest(q: string): { textContent: string | null } | null } | null
      }
      const id = e.id
      if (id) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const lbl = (globalThis as any).document?.querySelector?.(`label[for="${id}"]`)
        if (lbl?.textContent) return (lbl.textContent as string).trim()
      }
      const wrapped = e.closest('label') ?? e.parentElement?.closest('label')
      if (wrapped?.textContent) return (wrapped.textContent as string).trim()
      return (e.getAttribute('aria-label') ?? '').trim()
    }).catch(() => '')
  }

  /**
   * Helper: set a React-controlled input value via the native setter so React
   * picks up the change.  Falls back to Playwright fill() if setter unavailable.
   */
  private async _reactFill(
    page:    Page,
    locator: ReturnType<Page['locator']>,
    value:   string,
  ): Promise<void> {
    const id   = await locator.getAttribute('id').catch(() => '')   ?? ''
    const name = await locator.getAttribute('name').catch(() => '') ?? ''
    const set: boolean = await page.evaluate(
      ([elId, elName, val]) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const g   = globalThis as any
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const el: any = (elId && g.document.getElementById(elId))
          ?? (elName && g.document.querySelector(`[name="${elName}"]`))
        if (!el) return false
        const setter = Object.getOwnPropertyDescriptor(
          g.window.HTMLInputElement.prototype, 'value',
        )?.set
        setter?.call(el, val)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const Ev = g.Event as typeof Event
        el.dispatchEvent(new Ev('input',  { bubbles: true }))
        el.dispatchEvent(new Ev('change', { bubbles: true }))
        return true
      },
      [id, name, value] as [string, string, string],
    ).catch(() => false)
    if (!set) await locator.fill(value).catch(() => {})
  }

  private async _fillAuswahlfragen(
    page:            Page,
    answers:         CandidateAnswers,
    jobDescription?: string,
  ): Promise<string[]> {
    const filled: string[] = []

    // ── Availability date ─────────────────────────────────────────────────────
    // Use the stored date if set, otherwise fall back to 1 month from today
    const now = new Date()
    const ab  = answers.availableFrom
      ? new Date(answers.availableFrom)
      : new Date(now.getFullYear(), now.getMonth() + 1, now.getDate())
    const pad       = (n: number) => String(n).padStart(2, '0')
    const AVAIL_FROM    = `${ab.getFullYear()}-${pad(ab.getMonth() + 1)}-${pad(ab.getDate())}`   // yyyy-mm-dd (type=date)
    const AVAIL_FROM_DE = `${pad(ab.getDate())}.${pad(ab.getMonth() + 1)}.${ab.getFullYear()}`  // dd.mm.yyyy (text)

    // ── Diagnostic dump ───────────────────────────────────────────────────────
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dump = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g   = globalThis as any
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const doc = g.document as { querySelectorAll: (s: string) => ArrayLike<any> }
      const labelFor = (id: string) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const l: any = doc.querySelectorAll(`label[for="${id}"]`)[0]
        return l ? (l.textContent as string).trim() : ''
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const selects = Array.from(doc.querySelectorAll('select')).map((s: any) => ({
        tag: 'select', id: s.id as string, name: s.name as string,
        label: labelFor(s.id as string) || (s.getAttribute('aria-label') as string ?? ''),
        options: Array.from(s.options as ArrayLike<any>).map((o: any) => `${o.value}|${o.text}`),
      }))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const inputs = Array.from(doc.querySelectorAll('input,textarea')).map((el: any) => ({
        tag: el.tagName as string, id: el.id as string, name: el.name as string,
        type: (el.type as string) ?? '', placeholder: (el.placeholder as string) ?? '',
        label: labelFor(el.id as string) || (el.getAttribute('aria-label') as string ?? ''),
      }))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const checkboxes = Array.from(doc.querySelectorAll('input[type="checkbox"]')).map((el: any) => ({
        id: el.id as string, name: el.name as string, checked: el.checked as boolean,
        label: labelFor(el.id as string) || (el.getAttribute('aria-label') as string ?? ''),
      }))
      return { selects, inputs, checkboxes }
    }).catch(() => ({ selects: [], inputs: [], checkboxes: [] }))

    logger.info(`[AutoApply] AW dump — selects(${dump.selects.length}): ${JSON.stringify(dump.selects)}`)
    logger.info(`[AutoApply] AW dump — inputs(${dump.inputs.length}): ${JSON.stringify(dump.inputs)}`)
    logger.info(`[AutoApply] AW dump — checkboxes(${dump.checkboxes.length}): ${JSON.stringify(dump.checkboxes)}`)

    // ═══════════════════════════════════════════════════════════════════════════
    // PASS 1 — <select> dropdowns
    // ═══════════════════════════════════════════════════════════════════════════

    const selectCount = await page.locator('select').count()
    for (let i = 0; i < selectCount; i++) {
      const sel   = page.locator('select').nth(i)
      const selId = await sel.getAttribute('id').catch(() => '') ?? ''
      const lbl   = await this._getFieldLabel(sel)
      const ctx   = `${selId} ${lbl}`.toLowerCase()
      logger.info(`[AutoApply] select[${i}] id="${selId}" label="${lbl}"`)

      let chosen = ''

      // ── 1. Nationality ──────────────────────────────────────────────────────
      if (/staatsangehörig|nationalit|herkunft/i.test(ctx)) {
        const want = answers.nationality
        const ok   = await this._selectOptionPreferred(sel, [want, want.toLowerCase(), want.substring(0, 2).toUpperCase()])
        if (!ok) await sel.selectOption({ index: 1 }).catch(() => {})
        chosen = ok ? want : 'index:1'
        filled.push('nationality')
      }

      // ── 2. EU work permit ───────────────────────────────────────────────────
      else if (/arbeitsgenehmigung|work.?permit|eu.?permit/i.test(ctx)) {
        const want = answers.euWorkPermit                             // 'Ja' or 'Nein'
        const ok   = await this._selectOptionPreferred(sel, [want, want.toLowerCase()])
        if (!ok) await sel.selectOption({ index: 1 }).catch(() => {})
        chosen = ok ? want : 'index:1'
        filled.push('eu_work_permit')
      }

      // ── 3. Office commute ───────────────────────────────────────────────────
      else if (/büro.?kommen|commute|anfahrt|pendel/i.test(ctx)) {
        const want = answers.officeCommute
        const ok   = await this._selectOptionPreferred(sel, [want, want.toLowerCase()])
        if (!ok) await sel.selectOption({ index: 1 }).catch(() => {})
        chosen = ok ? want : 'index:1'
        filled.push('office_commute')
      }

      // ── 4. Salary negotiable ────────────────────────────────────────────────
      else if (/gehaltsanforderung|gehalt.?verhandel|salary.?negotiab/i.test(ctx)) {
        const want = answers.salaryNegotiable ? 'Ja' : 'Nein'
        const ok   = await this._selectOptionPreferred(sel, [want, want.toLowerCase(), answers.salaryNegotiable ? 'Yes' : 'No'])
        if (!ok) await sel.selectOption({ index: 1 }).catch(() => {})
        chosen = ok ? want : 'index:1'
        filled.push('salary_negotiable')
      }

      // ── 5. German language level ────────────────────────────────────────────
      else if (/\bdeutsch\b|german.?lang|sprachkenntnis.*deutsch/i.test(ctx)) {
        const want = answers.germanLevel
        const ok   = await this._selectOptionPreferred(sel, [want, want.split('(')[0].trim(), want.split(' ')[0]])
        if (!ok) await sel.selectOption({ index: 1 }).catch(() => {})
        chosen = ok ? want : 'index:1'
        filled.push('german_language')
      }

      // ── 6. Skill dropdowns — match label against stored skillLevels ──────────
      // e.g. label "Docker" → answers.skillLevels → find { skill: "Docker", level: "Experte" }
      else if (answers.skillLevels.length > 0 && (() => {
        const matched = answers.skillLevels.find(s =>
          ctx.includes(s.skill.toLowerCase()) || s.skill.toLowerCase().includes(ctx.replace(/\W/g, ' ').trim())
        )
        return !!matched
      })()) {
        const skillEntry = answers.skillLevels.find(s =>
          ctx.includes(s.skill.toLowerCase()) || s.skill.toLowerCase().includes(ctx.replace(/\W/g, ' ').trim())
        )!
        const want = skillEntry.level
        const ok   = await this._selectOptionPreferred(sel, [want, want.toLowerCase()])
        if (!ok) await sel.selectOption({ index: 1 }).catch(() => {})
        chosen = ok ? want : 'index:1'
        filled.push(`skill_${skillEntry.skill.toLowerCase().replace(/\s+/g, '_')}`)
      }

      // ── 7. Generic Yes/No — try AI, then fall back to Ja ────────────────────
      else {
        // Read all option texts to provide context to AI
        const optionTexts: string[] = await sel.evaluate((el: unknown) => {
          const s = el as { options: ArrayLike<{ text: string }> }
          return Array.from(s.options).map(o => (o.text as string).trim()).filter(Boolean)
        }).catch(() => [] as string[])

        const isYesNo = optionTexts.some(o => /^(ja|nein|yes|no)$/i.test(o))

        if (isYesNo) {
          // Simple Ja/Nein — default to Ja
          const ok = await this._selectOptionPreferred(sel, ['Ja', 'ja', 'Yes', 'yes'])
          if (!ok) await sel.selectOption({ index: 1 }).catch(() => {})
          chosen = ok ? 'Ja' : 'index:1'
          filled.push(`select_yesno_${i}`)
        } else if (lbl && optionTexts.length > 1) {
          // Ask AI for the best option
          const question = `${lbl} (options: ${optionTexts.join(', ')})`
          const aiAnswer = await this._aiAnswerQuestion(question, answers, jobDescription)
          logger.info(`[AutoApply] AI answer for "${lbl}": "${aiAnswer}"`)
          const matchIdx = this._matchOptionToAnswer(optionTexts, aiAnswer)
          if (matchIdx !== -1) {
            await sel.selectOption({ label: optionTexts[matchIdx] }).catch(() => {
              sel.selectOption({ index: matchIdx }).catch(() => {})
            })
            chosen = optionTexts[matchIdx]
          } else {
            await sel.selectOption({ index: 1 }).catch(() => {})
            chosen = 'index:1 (AI no match)'
          }
          filled.push(`select_ai_${i}`)
        } else {
          await sel.selectOption({ index: 1 }).catch(() => {})
          chosen = 'index:1'
          filled.push(`select_unknown_${i}`)
        }
      }

      logger.info(`[AutoApply] select[${i}] "${lbl}" → ${chosen}`)
      await page.waitForTimeout(200)
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // PASS 2 — <input> fields (visible, non-hidden)
    // ═══════════════════════════════════════════════════════════════════════════

    let abFilled = false   // track whether we've filled the 'Ab' date already

    const visInputs = page.locator('input:visible')
    const inputCount = await visInputs.count()

    for (let i = 0; i < inputCount; i++) {
      const inp     = visInputs.nth(i)
      const inpType = (await inp.getAttribute('type').catch(() => 'text') ?? 'text').toLowerCase()
      const inpId   = await inp.getAttribute('id').catch(() => '')   ?? ''
      const inpName = await inp.getAttribute('name').catch(() => '') ?? ''
      const lbl     = await this._getFieldLabel(inp)
      const ctx     = `${inpType} ${inpId} ${inpName} ${lbl}`.toLowerCase()

      logger.info(`[AutoApply] input[${i}] type="${inpType}" id="${inpId}" label="${lbl}"`)

      // Skip non-fillable types
      if (['hidden', 'submit', 'button', 'reset', 'file', 'checkbox', 'radio'].includes(inpType)) continue

      // ── Date / availability fields ──────────────────────────────────────────
      if (inpType === 'date' || /datum|verfügbar|\bab\b/i.test(ctx)) {
        if (!abFilled) {
          // 'Ab' — fill with availability date
          const val = inpType === 'date' ? AVAIL_FROM : AVAIL_FROM_DE
          await this._reactFill(page, inp, val)
          logger.info(`[AutoApply] input[${i}] "Ab" → ${val}`)
          filled.push('avail_from')
          abFilled = true
        } else {
          // 'Bis' — optional, leave empty
          logger.info(`[AutoApply] input[${i}] "Bis" → skipped (optional)`)
          filled.push('avail_to_skipped')
        }
        await page.waitForTimeout(200)
        continue
      }

      // ── Hours per week ──────────────────────────────────────────────────────
      if (inpType === 'number' || /stunden|stunde|hours|wochenstunden/i.test(ctx)) {
        const isMax = /bis\b|max\b|to\b/i.test(ctx)
        const hrs   = isMax ? String(answers.hoursPerWeekMax) : String(answers.hoursPerWeekMin)
        await this._reactFill(page, inp, hrs)
        logger.info(`[AutoApply] input[${i}] hours "${lbl}" → ${hrs}`)
        filled.push(isMax ? 'hours_to' : 'hours_from')
        await page.waitForTimeout(200)
        continue
      }

      // ── Any other visible text input — handled in pass 3
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // PASS 3 — <textarea> and free-text <input> questions
    // ═══════════════════════════════════════════════════════════════════════════

    const textFields = page.locator('textarea:visible, input[type="text"]:visible, input[type="search"]:visible')
    const textCount  = await textFields.count()

    for (let i = 0; i < textCount; i++) {
      const tf  = textFields.nth(i)
      const lbl = await this._getFieldLabel(tf)
      const ctx = lbl.toLowerCase()
      logger.info(`[AutoApply] text-field[${i}] label="${lbl}"`)

      // Remote / presence questions — use stored remoteAnswer
      if (/remote|vor.?ort|pendel|büro.*kommen|presence|arbeiten/i.test(ctx)) {
        const answer = answers.remoteAnswer || 'Ich bin bereit, vor Ort zu arbeiten und kann umziehen'
        await tf.fill(answer).catch(() => {})
        logger.info(`[AutoApply] text-field[${i}] remote → "${answer}"`)
        filled.push('remote_question')
        await page.waitForTimeout(200)
        continue
      }

      // Simple office / availability confirmation
      if (/\bbüro\b|\boffice\b/i.test(ctx)) {
        const answer = answers.willingToRelocate ? 'Ja' : 'Nein'
        await tf.fill(answer).catch(() => {})
        logger.info(`[AutoApply] text-field[${i}] office confirm → ${answer}`)
        filled.push('office_question')
        await page.waitForTimeout(200)
        continue
      }

      // Any other free-text question with a visible label → ask AI
      if (lbl) {
        const aiAnswer = await this._aiAnswerQuestion(lbl, answers, jobDescription)
        if (aiAnswer) {
          await tf.fill(aiAnswer).catch(() => {})
          logger.info(`[AutoApply] text-field[${i}] AI → "${aiAnswer}"`)
          filled.push(`text_ai_${i}`)
          await page.waitForTimeout(200)
        }
      }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // PASS 4 — checkboxes (consent, Workwise, etc.)
    // ═══════════════════════════════════════════════════════════════════════════

    const checkboxes = page.locator('input[type="checkbox"]:visible')
    const cbCount    = await checkboxes.count()

    for (let i = 0; i < cbCount; i++) {
      const cb      = checkboxes.nth(i)
      const lbl     = await this._getFieldLabel(cb)
      const checked = await cb.isChecked().catch(() => false)
      logger.info(`[AutoApply] checkbox[${i}] label="${lbl}" checked=${checked}`)

      if (!checked) {
        await cb.check({ force: true }).catch(async () => {
          // Some custom checkboxes need a click on the label instead
          await cb.click({ force: true }).catch(() => {})
        })
        logger.info(`[AutoApply] checkbox[${i}] "${lbl}" → checked`)
        filled.push(`checkbox_${i}`)
      }
    }

    // ── Scroll to bottom then wait for React to settle ────────────────────────
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = globalThis as any
      g.window.scrollTo(0, g.document.body.scrollHeight)
    }).catch(() => {})
    await page.waitForTimeout(800)

    logger.info(`[AutoApply] Auswahlfragen filled: [${filled.join(', ')}]`)
    return filled
  }

  // ── Low-level field helpers ──────────────────────────────────────────────────

  /**
   * Given a locator pointing to a <select>, try to select by label or value
   * for each entry in `values`. Returns true if any succeeded.
   */
  private async _selectOptionPreferred(
    locator: ReturnType<Page['locator']>,
    values:  string[],
  ): Promise<boolean> {
    for (const v of values) {
      try { await locator.selectOption({ label: v }); return true } catch { /* next */ }
      try { await locator.selectOption({ value: v }); return true } catch { /* next */ }
    }
    return false
  }

  /**
   * Try a list of CSS selectors to find a <select>, then choose the first option
   * whose value or visible text matches any entry in `preferredValues`.
   * Falls back to selecting index 1 (skip blank placeholder at 0) if none match.
   */
  private async _fillDropdownBySelectors(
    page:            Page,
    selectors:       string[],
    preferredValues: string[],
  ): Promise<boolean> {
    for (const sel of selectors) {
      try {
        const el = page.locator(sel).first()
        if ((await el.count()) === 0) continue
        if (!(await el.isVisible().catch(() => false))) continue

        // Try to select by value or label
        for (const preferred of preferredValues) {
          try {
            await el.selectOption({ label: preferred })
            logger.debug(`[AutoApply] Dropdown "${sel}" → label "${preferred}"`)
            return true
          } catch { /* try value */ }
          try {
            await el.selectOption({ value: preferred })
            logger.debug(`[AutoApply] Dropdown "${sel}" → value "${preferred}"`)
            return true
          } catch { /* try next preferred */ }
        }

        // None of the preferred options found — select index 1 as best-effort
        const optionCount = await el.evaluate(
          (s: unknown) => (s as { options: { length: number } }).options.length
        )
        if (optionCount > 1) {
          await el.selectOption({ index: 1 })
          logger.debug(`[AutoApply] Dropdown "${sel}" → fallback index 1`)
          return true
        }
      } catch { /* try next selector */ }
    }
    return false
  }

  /**
   * Scan all visible <select> elements on the page, check the text of the
   * nearest <label> or aria-label, and if it matches `labelPattern`, select
   * the first preferred option value/text.
   */
  private async _fillSelectByLabelText(
    page:            Page,
    labelPattern:    RegExp,
    preferredValues: string[],
  ): Promise<boolean> {
    const selects = page.locator('select')
    const count   = await selects.count()

    for (let i = 0; i < count; i++) {
      const sel = selects.nth(i)
      if (!(await sel.isVisible().catch(() => false))) continue

      // Get associated label text via id → label[for], aria-label, or wrapping label
      type SelectEl = { id: string; getAttribute(k: string): string | null; closest(s: string): { textContent: string | null } | null; options: { length: number } }
      const labelText = await sel.evaluate((el: unknown) => {
        const s = el as SelectEl
        if (s.id) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const lbl = (globalThis as any).document?.querySelector?.(`label[for="${s.id}"]`)
          if (lbl) return (lbl.textContent as string) ?? ''
        }
        const ariaLabel = s.getAttribute('aria-label') ?? ''
        if (ariaLabel) return ariaLabel
        const wrapping = s.closest('label')
        return wrapping?.textContent ?? ''
      }).catch(() => '')

      if (!labelPattern.test(labelText)) continue

      for (const preferred of preferredValues) {
        try { await sel.selectOption({ label: preferred }); return true } catch { /* next */ }
        try { await sel.selectOption({ value: preferred }); return true } catch { /* next */ }
      }
      // Fallback: index 1
      const optCount = await sel.evaluate((e: unknown) => (e as { options: { length: number } }).options.length)
      if (optCount > 1) { await sel.selectOption({ index: 1 }); return true }
    }
    return false
  }

  /**
   * Try a list of CSS selectors to find an <input>, then fill it with `value`.
   * Clears any existing content first.
   */
  private async _fillInputBySelectors(
    page:      Page,
    selectors: string[],
    value:     string,
  ): Promise<boolean> {
    for (const sel of selectors) {
      try {
        const el = page.locator(sel).first()
        if ((await el.count()) === 0) continue
        if (!(await el.isVisible().catch(() => false))) continue
        if (!(await el.isEnabled().catch(() => false))) continue

        await el.click()
        await el.selectText().catch(() => {})
        await el.fill(value)
        logger.debug(`[AutoApply] Input "${sel}" filled with "${value}"`)
        return true
      } catch { /* try next */ }
    }
    return false
  }

  /**
   * Scan all visible <input type="text"> / <input type="number"> / <input type="date">
   * elements, check nearest label text, and fill on match.
   */
  private async _fillInputByLabelText(
    page:         Page,
    labelPattern: RegExp,
    value:        string,
  ): Promise<boolean> {
    const inputs = page.locator(
      'input[type="text"]:visible, input[type="number"]:visible, input[type="date"]:visible, input:not([type]):visible'
    )
    const count = await inputs.count()

    for (let i = 0; i < count; i++) {
      const inp = inputs.nth(i)
      if (!(await inp.isEnabled().catch(() => false))) continue

      type InputEl = { id: string; getAttribute(k: string): string | null; closest(s: string): { textContent: string | null } | null }
      const labelText = await inp.evaluate((el: unknown) => {
        const input = el as InputEl
        if (input.id) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const lbl = (globalThis as any).document?.querySelector?.(`label[for="${input.id}"]`)
          if (lbl) return (lbl.textContent as string) ?? ''
        }
        const ariaLabel = input.getAttribute('aria-label') ?? ''
        if (ariaLabel) return ariaLabel
        const wrapping = input.closest('label')
        return wrapping?.textContent ?? ''
      }).catch(() => '')

      if (!labelPattern.test(labelText)) continue

      try {
        await inp.click()
        await inp.selectText().catch(() => {})
        await inp.fill(value)
        logger.debug(`[AutoApply] Input by label "${labelText}" filled with "${value}"`)
        return true
      } catch { /* skip */ }
    }
    return false
  }

  // ── ATS-specific form filling ───────────────────────────────────────────────

  private async _fillATS(
    page:      Page,
    candidate: CandidateData,
    ats:       ATS,
    url:       string,
  ): Promise<ApplyResult> {
    const fieldsFound: string[] = []

    switch (ats) {
      case 'workday':
        await this._fillWorkday(page, candidate, fieldsFound)
        break
      case 'greenhouse':
        await this._fillGreenhouse(page, candidate, fieldsFound)
        break
      case 'lever':
        await this._fillLever(page, candidate, fieldsFound)
        break
      case 'successfactors':
        await this._fillSuccessFactors(page, candidate, fieldsFound)
        break
      case 'taleo':
        await this._fillTaleo(page, candidate, fieldsFound)
        break
      case 'smartrecruiters':
        await this._fillSmartRecruiters(page, candidate, fieldsFound)
        break
      default:
        // Unknown ATS — fall back to generic heuristic filler
        logger.info(`[AutoApply] Unknown ATS at ${url} — using generic filler`)
        const generic = await this._fillForm(page, candidate)
        fieldsFound.push(...generic)
    }

    const cvUploaded = await this._uploadCv(page, candidate.cvPath)
    if (cvUploaded) fieldsFound.push('file (CV upload)')

    await page.waitForTimeout(600)
    const screenshotPath = await this._screenshot(page, `ats-${ats}-filled`)

    return {
      status:         'applied',
      screenshotPath,
      fieldsFound,
      message:        `ATS (${ats}) form filled. ${fieldsFound.length} field(s) detected.`,
    }
  }

  // ── Workday ─────────────────────────────────────────────────────────────────
  // Workday renders fields as labelled <input> inside [data-automation-id] wrappers.

  private async _fillWorkday(page: Page, c: CandidateData, found: string[]): Promise<void> {
    const nameParts = c.name.trim().split(/\s+/)
    const map: Array<[string, string]> = [
      ['[data-automation-id="legalNameSection_firstName"], input[aria-label*="First Name" i]', nameParts[0]],
      ['[data-automation-id="legalNameSection_lastName"], input[aria-label*="Last Name" i]',  nameParts.slice(1).join(' ') || nameParts[0]],
      ['[data-automation-id="email"], input[aria-label*="Email" i], input[type="email"]',      c.email],
      ['[data-automation-id="phone"], input[aria-label*="Phone" i], input[type="tel"]',        c.phone],
    ]
    const labels = ['first name', 'last name', 'email', 'phone']

    for (let i = 0; i < map.length; i++) {
      const [sel, val] = map[i]
      if (!val) continue
      const el = page.locator(sel).first()
      if ((await el.count()) === 0) continue
      await el.click()
      await el.selectText().catch(() => {})
      await el.type(val, { delay: TYPE_DELAY_MS })
      found.push(labels[i])
    }
  }

  // ── Greenhouse ───────────────────────────────────────────────────────────────
  // Greenhouse has stable IDs: #first_name, #last_name, #email, #phone.

  private async _fillGreenhouse(page: Page, c: CandidateData, found: string[]): Promise<void> {
    const nameParts = c.name.trim().split(/\s+/)
    const map: Array<[string, string, string]> = [
      ['#first_name, input[name="job_application[first_name]"]', nameParts[0],                    'first name'],
      ['#last_name,  input[name="job_application[last_name]"]',  nameParts.slice(1).join(' ') || nameParts[0], 'last name'],
      ['#email,      input[name="job_application[email]"]',       c.email,                         'email'],
      ['#phone,      input[name="job_application[phone]"]',       c.phone,                         'phone'],
    ]
    for (const [sel, val, label] of map) {
      if (!val) continue
      const el = page.locator(sel).first()
      if ((await el.count()) === 0) continue
      await el.fill(val)
      found.push(label)
    }
  }

  // ── Lever ────────────────────────────────────────────────────────────────────
  // Lever uses name attributes: name, email, phone, org (current company).

  private async _fillLever(page: Page, c: CandidateData, found: string[]): Promise<void> {
    const map: Array<[string, string, string]> = [
      ['input[name="name"]',   c.name,  'name'],
      ['input[name="email"]',  c.email, 'email'],
      ['input[name="phone"]',  c.phone, 'phone'],
    ]
    for (const [sel, val, label] of map) {
      if (!val) continue
      const el = page.locator(sel).first()
      if ((await el.count()) === 0) continue
      await el.fill(val)
      found.push(label)
    }
  }

  // ── SAP SuccessFactors ───────────────────────────────────────────────────────
  // SuccessFactors is a heavy SPA; fields have data-live-id or aria-label.

  private async _fillSuccessFactors(page: Page, c: CandidateData, found: string[]): Promise<void> {
    const nameParts = c.name.trim().split(/\s+/)
    const map: Array<[string, string, string]> = [
      ['input[aria-label*="First Name" i], input[id*="firstName" i]', nameParts[0],                    'first name'],
      ['input[aria-label*="Last Name" i],  input[id*="lastName" i]',  nameParts.slice(1).join(' ') || nameParts[0], 'last name'],
      ['input[aria-label*="Email" i],      input[id*="email" i], input[type="email"]', c.email,        'email'],
      ['input[aria-label*="Phone" i],      input[id*="phone" i], input[type="tel"]',   c.phone,        'phone'],
    ]
    for (const [sel, val, label] of map) {
      if (!val) continue
      const el = page.locator(sel).first()
      if ((await el.count()) === 0) continue
      await el.click()
      await el.type(val, { delay: TYPE_DELAY_MS })
      found.push(label)
    }
  }

  // ── Taleo (Oracle) ───────────────────────────────────────────────────────────

  private async _fillTaleo(page: Page, c: CandidateData, found: string[]): Promise<void> {
    const nameParts = c.name.trim().split(/\s+/)
    const map: Array<[string, string, string]> = [
      ['input[id*="firstName" i], input[name*="firstName" i]', nameParts[0],                    'first name'],
      ['input[id*="lastName" i],  input[name*="lastName" i]',  nameParts.slice(1).join(' ') || nameParts[0], 'last name'],
      ['input[id*="email" i],     input[name*="email" i], input[type="email"]', c.email,        'email'],
      ['input[id*="phone" i],     input[name*="phone" i], input[type="tel"]',   c.phone,        'phone'],
    ]
    for (const [sel, val, label] of map) {
      if (!val) continue
      const el = page.locator(sel).first()
      if ((await el.count()) === 0) continue
      await el.fill(val)
      found.push(label)
    }
  }

  // ── SmartRecruiters ──────────────────────────────────────────────────────────

  private async _fillSmartRecruiters(page: Page, c: CandidateData, found: string[]): Promise<void> {
    const nameParts = c.name.trim().split(/\s+/)
    const map: Array<[string, string, string]> = [
      ['input[id="firstName"], input[name="firstName"]', nameParts[0],                    'first name'],
      ['input[id="lastName"],  input[name="lastName"]',  nameParts.slice(1).join(' ') || nameParts[0], 'last name'],
      ['input[id="email"],     input[name="email"], input[type="email"]', c.email,        'email'],
      ['input[id="phone"],     input[name="phone"], input[type="tel"]',   c.phone,        'phone'],
    ]
    for (const [sel, val, label] of map) {
      if (!val) continue
      const el = page.locator(sel).first()
      if ((await el.count()) === 0) continue
      await el.fill(val)
      found.push(label)
    }
  }

  // ── Generic fill + screenshot (used by ATS paths) ───────────────────────────

  private async _fillAndScreenshot(
    page:      Page,
    candidate: CandidateData,
    tag:       string,
  ): Promise<ApplyResult> {
    const fieldsFound = await this._fillForm(page, candidate)

    const cvUploaded = await this._uploadCv(page, candidate.cvPath)
    if (cvUploaded) fieldsFound.push('file (CV upload)')

    await page.waitForTimeout(500)
    const screenshotPath = await this._screenshot(page, `${tag}-filled`)

    logger.info(`[AutoApply] Form filled. Fields: ${fieldsFound.join(', ')}`)

    return {
      status:         'applied',
      screenshotPath,
      fieldsFound,
      message:        `Form filled successfully. ${fieldsFound.length} field(s) detected.`,
    }
  }

  // ── Apply button detection ──────────────────────────────────────────────────

  private async _clickApplyButton(page: Page): Promise<boolean> {
    // Strategy 1: text-based role matching (most reliable)
    for (const pattern of APPLY_BUTTON_TEXTS) {
      try {
        // getByRole searches buttons and links
        const locator = page.getByRole('button', { name: pattern })
          .or(page.getByRole('link', { name: pattern }))
          .first()

        const count = await locator.count()
        if (count > 0) {
          await locator.scrollIntoViewIfNeeded()
          await locator.click({ timeout: 5_000 })
          return true
        }
      } catch {
        // pattern didn't match — continue
      }
    }

    // Strategy 2: CSS attribute selectors
    for (const sel of APPLY_BUTTON_SELECTORS) {
      try {
        const el = page.locator(sel).first()
        if ((await el.count()) > 0) {
          await el.scrollIntoViewIfNeeded()
          await el.click({ timeout: 5_000 })
          return true
        }
      } catch {
        // selector didn't match — continue
      }
    }

    // Strategy 3: scan all visible buttons/links for text fragments
    try {
      const applyEl = page.locator('button, a, [role="button"]').filter({
        hasText: /bewerben|apply/i,
      }).first()

      if ((await applyEl.count()) > 0) {
        await applyEl.scrollIntoViewIfNeeded()
        await applyEl.click({ timeout: 5_000 })
        return true
      }
    } catch {
      // nothing found
    }

    return false
  }

  // ── Cookie banner dismissal ─────────────────────────────────────────────────

  private async _dismissCookieBanner(page: Page): Promise<void> {
    // ID / attribute-based selectors (fast, checked first)
    const attrSelectors = [
      '#onetrust-accept-btn-handler',
      '[data-testid="cookie-accept"]',
      '[data-testid*="cookie-accept"]',
      '[id*="cookie-accept" i]',
      '[id*="cookieAccept" i]',
      'button[id*="accept" i]',
      'button[class*="accept" i]',
      'button[aria-label*="accept" i]',
      'button[aria-label*="akzeptieren" i]',
      '.cc-btn.cc-accept',
      '.cc-accept',
      '[data-cookiebanner="accept_button"]',
    ]
    for (const sel of attrSelectors) {
      try {
        const btn = page.locator(sel).first()
        if ((await btn.count()) > 0) {
          await btn.click({ timeout: 3_000 })
          await page.waitForTimeout(500)
          return
        }
      } catch {
        // not found — try next
      }
    }

    // Text-based fallback — catches any language variant not covered above
    const textPatterns = [
      'Akzeptieren',
      'Alle akzeptieren',
      'Accept',
      'Accept all',
      'Accept All',
      'Alle Cookies akzeptieren',
      'Allow all',
      'Zustimmen',
      'Ich stimme zu',
    ]
    for (const text of textPatterns) {
      try {
        const btn = page.locator(`button:has-text("${text}")`).first()
        if ((await btn.count()) > 0) {
          await btn.click({ timeout: 3_000 })
          await page.waitForTimeout(500)
          return
        }
      } catch {
        // not found — try next
      }
    }
  }

  // ── Form field detection and filling ───────────────────────────────────────

  private async _fillForm(page: Page, candidate: CandidateData): Promise<string[]> {
    const filled: string[] = []

    // Split name into first / last for forms that split the field
    const nameParts = candidate.name.trim().split(/\s+/)
    const firstName = nameParts[0] ?? candidate.name
    const lastName  = nameParts.slice(1).join(' ') || candidate.name

    // Collect all visible, enabled text-like inputs + textareas
    const inputs = page.locator(
      'input[type="text"]:visible, input[type="email"]:visible, '
      + 'input[type="tel"]:visible, input:not([type]):visible, textarea:visible'
    )

    const count = await inputs.count()

    for (let i = 0; i < count; i++) {
      const input = inputs.nth(i)

      // Skip hidden or disabled
      if (!(await input.isVisible()) || !(await input.isEnabled())) continue

      const attrs = await this._getFieldHints(page, input)
      const type  = (await input.getAttribute('type')) ?? 'text'
      const role  = inferRole(attrs, type)

      let value: string | null = null
      let label: string | null = null

      switch (role) {
        case 'email':
          value = candidate.email
          label = 'email'
          break
        case 'phone':
          value = candidate.phone
          label = 'phone'
          break
        case 'firstName':
          value = firstName
          label = 'first name'
          break
        case 'lastName':
          value = lastName
          label = 'last name'
          break
        case 'name':
          value = candidate.name
          label = 'full name'
          break
        default:
          // Leave unknown fields blank — don't risk filling the wrong thing
          break
      }

      if (value !== null) {
        try {
          await input.click()
          await input.selectText().catch(() => {})   // clear existing value
          await input.type(value, { delay: TYPE_DELAY_MS })
          filled.push(label!)
        } catch (err) {
          logger.warn(`[AutoApply] Could not fill ${label} field: ${err}`)
        }
      }
    }

    return filled
  }

  // ── CV file upload ──────────────────────────────────────────────────────────

  private async _uploadCv(page: Page, cvPath: string): Promise<boolean> {
    if (!cvPath) {
      logger.warn('[AutoApply] No CV path provided')
      return false
    }

    // Resume.filePath is stored relative to the uploads dir when multer saves it.
    // Resolve to an absolute path so fs.existsSync and setInputFiles work from any cwd.
    const UPLOAD_DIR = path.resolve(process.cwd(), process.env.UPLOAD_DIR ?? 'uploads')
    const absolutePath = path.isAbsolute(cvPath)
      ? cvPath
      : path.resolve(UPLOAD_DIR, cvPath)

    if (!fs.existsSync(absolutePath)) {
      logger.warn(`[AutoApply] CV file not found at: ${absolutePath} (original: ${cvPath})`)
      return false
    }

    try {
      const fileInput = page.locator(
        'input[type="file"][accept*="pdf" i], '
        + 'input[type="file"][accept*="docx" i], '
        + 'input[type="file"]:not([accept])'
      ).first()

      if ((await fileInput.count()) === 0) return false

      await fileInput.setInputFiles(absolutePath)
      logger.info(`[AutoApply] CV uploaded: ${path.basename(absolutePath)}`)
      return true
    } catch (err) {
      logger.warn(`[AutoApply] CV upload failed: ${err}`)
      return false
    }
  }

  // ── Screenshot helper ───────────────────────────────────────────────────────

  private async _screenshot(page: Page, tag: string): Promise<string> {
    const name = `${Date.now()}-${tag}.png`
    const full = path.join(SCREENSHOTS_DIR, name)
    try {
      await page.screenshot({ path: full, fullPage: false })
    } catch (err) {
      logger.warn(`[AutoApply] Screenshot failed: ${err}`)
    }
    return full
  }

  // ── Attribute aggregation for heuristics ────────────────────────────────────

  private async _getFieldHints(page: Page, input: ReturnType<Page['locator']>): Promise<string> {
    const parts: (string | null)[] = await Promise.all([
      input.getAttribute('name'),
      input.getAttribute('id'),
      input.getAttribute('placeholder'),
      input.getAttribute('aria-label'),
      input.getAttribute('autocomplete'),
      // Try to find the associated <label> text via 'for' attribute or wrapping label
      input.getAttribute('id').then(async id => {
        if (!id) return null
        const label = page.locator(`label[for="${id}"]`)
        return (await label.count()) > 0 ? label.textContent() : null
      }),
      // Check parent/ancestor label
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      input.evaluate((el: any) => el.closest?.('label')?.textContent ?? null),
    ])
    return parts.filter(Boolean).join(' ')
  }
}

// Singleton for the BullMQ worker (re-uses the same browser instance across jobs)
export const autoApplyService = new AutoApplyService()

// ─── saveApplication ──────────────────────────────────────────────────────────
// Creates or updates a JobApplication row after an auto-apply attempt.
// Called by the trigger route so the result is always persisted.

export async function saveApplication(opts: {
  userId:         string
  jobListingId:   string
  result:         ApplyResult
  resumeId?:      string
}): Promise<void> {
  const { userId, jobListingId, result, resumeId } = opts

  const dbStatus = (result.status === 'submitted' || result.status === 'applied') ? 'applied'
                 : result.status === 'manual_required'  ? 'pending'
                 : 'failed'

  const existing = await prisma.jobApplication.findFirst({
    where: { userId, jobListingId },
    select: { id: true },
  })

  const data = {
    status:          dbStatus as 'applied' | 'pending' | 'failed',
    appliedAt:       result.status === 'applied' ? new Date() : undefined,
    errorMessage:    ['no_apply_button', 'no_form', 'error'].includes(result.status)
                       ? result.message ?? null
                       : null,
    // Store filled-form screenshot; if we also have a confirmation screenshot, prefer that
    coverLetterPath: result.confirmationScreenshotPath ?? result.screenshotPath ?? null,
    notes:           result.status === 'manual_required'
                       ? `Manual apply required. Company portal: ${result.applyUrl ?? 'unknown'}`
                       : null,
    ...(resumeId ? { resumeId } : {}),
  }

  if (existing) {
    await prisma.jobApplication.update({ where: { id: existing.id }, data })
  } else {
    await prisma.jobApplication.create({
      data: { userId, jobListingId, ...data },
    })
  }

  logger.info(`[saveApplication] userId=${userId} jobListingId=${jobListingId} status=${dbStatus}`)
}
