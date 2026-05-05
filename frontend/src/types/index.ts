// ─── User & Profile ───────────────────────────────────────────────────────────

export interface User {
  id: string
  email: string
  name: string
  avatar?: string
  plan: 'free' | 'pro' | 'agency'
  createdAt: string
  updatedAt: string
  profile?: CandidateProfile
}

export interface SkillLevel {
  skill: string   // e.g. "Docker"
  level: string   // e.g. "Experte"
}

export interface CandidateProfile {
  id: string
  userId: string
  fullName: string
  phone?: string
  location?: string
  targetRoles: string[]
  targetLocations: string[]
  workType: 'remote' | 'hybrid' | 'onsite' | 'any'
  experienceLevel: 'junior' | 'mid' | 'senior' | 'lead'
  salaryMin?: number
  salaryMax?: number
  salaryCurrency: string
  linkedinUrl?: string
  githubUrl?: string
  portfolioUrl?: string
  summary?: string
  skills: string[]
  languages: string[]
  // Application Q&A answers (used by AutoApply bot for Auswahlfragen)
  nationality: string
  euWorkPermit: string
  availableFrom?: string | null   // ISO date string or null
  hoursPerWeekMin: number
  hoursPerWeekMax: number
  officeCommute: string
  salaryNegotiable: boolean
  germanLevel: string
  skillLevels: SkillLevel[]
  remoteAnswer: string
  willingToRelocate: boolean
  createdAt: string
  updatedAt: string
}

// ─── Resume ───────────────────────────────────────────────────────────────────

export interface Resume {
  id: string
  userId: string
  fileName: string
  filePath: string
  fileSize: number
  isDefault: boolean
  parsedData?: ParsedResume
  createdAt: string
}

export interface ParsedResume {
  name?: string
  email?: string
  phone?: string
  location?: string
  summary?: string
  experience_years?: number
  skills: string[]
  languages: string[]
  experience: WorkExperience[]
  education: Education[]
  certifications: string[]
}

export interface WorkExperience {
  company: string
  role: string
  start: string
  end?: string
  description?: string
}

export interface Education {
  institution: string
  degree: string
  field?: string
  year?: string
}

// ─── Job Listings ─────────────────────────────────────────────────────────────

export type JobPlatform = 'linkedin' | 'indeed' | 'stepstone' | 'xing' | 'glassdoor' | 'monster' | 'jobware'
export type JobType = 'full-time' | 'part-time' | 'contract' | 'freelance'
export type WorkType = 'remote' | 'hybrid' | 'onsite'

export interface JobListing {
  id: string
  title: string
  company: string
  location: string
  salary?: string
  jobType?: JobType
  workType?: WorkType
  platform: JobPlatform
  sourceUrl: string
  description: string
  postedAt?: string
  scrapedAt: string
  isActive: boolean
  isEasyApply: boolean
}

// ─── Applications ─────────────────────────────────────────────────────────────

export type ApplicationStatus =
  | 'pending'
  | 'scoring'
  | 'tailoring'
  | 'applying'
  | 'applied'
  | 'failed'
  | 'interview'

export interface JobApplication {
  id: string
  userId: string
  jobListingId: string
  jobListing: JobListing
  resumeId?: string
  status: ApplicationStatus
  relevanceScore?: number
  tailoredCvPath?: string
  coverLetterPath?: string
  appliedAt?: string
  updatedAt: string
  errorMessage?: string
  notes?: string
}

// ─── Settings ─────────────────────────────────────────────────────────────────

export interface AutoApplySettings {
  id: string
  userId: string
  isEnabled: boolean
  minRelevanceScore: number
  dailyLimit: number
  platforms: JobPlatform[]
  excludeCompanies: string[]
  includeKeywords: string[]
  excludeKeywords: string[]
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export interface DashboardStats {
  totalApplications: number
  thisWeek: number
  interviews: number
  successRate: number
  totalApplicationsChange: number
  thisWeekChange: number
  interviewsChange: number
  successRateChange: number
}

export interface QueueStats {
  scrapeJobs: { waiting: number; active: number; completed: number; failed: number }
  scoreAndTailor: { waiting: number; active: number; completed: number; failed: number }
  autoApply: { waiting: number; active: number; completed: number; failed: number }
  notifications: { waiting: number; active: number; completed: number; failed: number }
}

// ─── AI Results ───────────────────────────────────────────────────────────────

export interface AIScoreResult {
  score: number
  verdict: string
  matched_skills: string[]
  missing_skills: string[]
  reason: string
}

export interface AICVTailorResult {
  tailored_cv: string
  changes_made: string[]
}

export interface AICoverLetterResult {
  cover_letter: string
  word_count: number
}

export interface AIFormAnswerResult {
  answer: string
}

// ─── SSE Events ───────────────────────────────────────────────────────────────

export type SSEEventType =
  | 'job_applied'
  | 'job_scored'
  | 'job_found'
  | 'cv_tailored'
  | 'error'
  | 'queue_stats'
  | 'daily_limit_reached'
  | 'scrape_complete'

export interface SSEEvent {
  type: SSEEventType
  data: Record<string, unknown>
  timestamp: string
}

// ─── Pagination ───────────────────────────────────────────────────────────────

export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  limit: number
  totalPages: number
}

// ─── Jobs Browse ──────────────────────────────────────────────────────────────

export type JobDateFilter    = 'today' | '3days' | '1week' | '1month' | 'all'
export type EasyApplyFilter = 'easy' | 'portal' | 'all'

export interface JobsFilters {
  posted?:     JobDateFilter
  easyApply?:  EasyApplyFilter
  platform?:   string
  search?:     string
  page?:       number
  limit?:      number
}

export interface JobsResponse {
  jobs: JobListing[]
  pagination: {
    page:       number
    limit:      number
    total:      number
    totalPages: number
  }
  filters: {
    posted:   JobDateFilter
    platform: string | null
    search:   string | null
  }
}

export interface ApplicationFilters {
  search?: string
  status?: ApplicationStatus[]
  platform?: JobPlatform[]
  dateFrom?: string
  dateTo?: string
  scoreMin?: number
  scoreMax?: number
  page?: number
  limit?: number
  sortBy?: string
  sortOrder?: 'asc' | 'desc'
}
