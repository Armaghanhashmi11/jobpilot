import type { JobType, WorkType } from '@prisma/client'

export interface ScrapedJob {
  title:       string
  company:     string
  location:    string
  salary:      string | null
  jobType:     JobType | null
  workType:    WorkType | null
  platform:    string
  sourceUrl:   string
  description: string
  postedAt:    Date | null
  isEasyApply: boolean
}

export interface ScrapeOptions {
  query:      string        // e.g. "DevOps Engineer"
  location:   string        // e.g. "Germany"
  pages:      number        // how many result pages to scrape
  userId?:    string        // for SSE broadcasts
  ageFilter?: 'age_7' | 'age_1'  // StepStone URL age param (age_7=7d, age_1=24h)
}

export interface ScrapeResult {
  platform:   string
  query:      string
  totalFound: number
  newSaved:   number
  errors:     number
  durationMs: number
}
