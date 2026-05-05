import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { formatDistanceToNow } from 'date-fns'
import type { ApplicationStatus } from '@/types'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatRelativeTime(date: string | Date): string {
  return formatDistanceToNow(new Date(date), { addSuffix: true })
}

export function formatScore(score: number): { label: string; color: string; bgColor: string } {
  if (score >= 80) return { label: 'Excellent', color: 'text-green-400', bgColor: 'bg-green-400/10' }
  if (score >= 60) return { label: 'Good', color: 'text-yellow-400', bgColor: 'bg-yellow-400/10' }
  return { label: 'Low', color: 'text-red-400', bgColor: 'bg-red-400/10' }
}

export function formatStatus(status: ApplicationStatus): { label: string; color: string; bgColor: string } {
  const map: Record<ApplicationStatus, { label: string; color: string; bgColor: string }> = {
    pending:    { label: 'Pending',    color: 'text-dark-300',  bgColor: 'bg-dark-700' },
    scoring:    { label: 'Scoring',    color: 'text-blue-400',  bgColor: 'bg-blue-400/10' },
    tailoring:  { label: 'Tailoring',  color: 'text-purple-400',bgColor: 'bg-purple-400/10' },
    applying:   { label: 'Applying',   color: 'text-yellow-400',bgColor: 'bg-yellow-400/10' },
    applied:    { label: 'Applied',    color: 'text-green-400', bgColor: 'bg-green-400/10' },
    failed:     { label: 'Failed',     color: 'text-red-400',   bgColor: 'bg-red-400/10' },
    interview:  { label: 'Interview',  color: 'text-brand-400', bgColor: 'bg-brand-400/10' },
  }
  return map[status] ?? { label: status, color: 'text-dark-300', bgColor: 'bg-dark-700' }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function downloadFile(url: string, filename: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

export function parseSSEEvent(raw: string): { type: string; data: unknown } | null {
  try {
    const lines = raw.split('\n')
    let type = ''
    let dataStr = ''
    for (const line of lines) {
      if (line.startsWith('event:')) type = line.slice(6).trim()
      if (line.startsWith('data:')) dataStr = line.slice(5).trim()
    }
    return { type, data: dataStr ? JSON.parse(dataStr) : null }
  } catch {
    return null
  }
}
