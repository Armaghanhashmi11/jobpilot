'use client'

import { useState, useCallback, useEffect } from 'react'
import toast from 'react-hot-toast'
import { useJobs } from '@/hooks/use-jobs'
import { useSSE } from '@/hooks/use-sse'
import { apiClient } from '@/lib/api-client'
import { formatRelativeTime } from '@/lib/utils'
import { cn } from '@/lib/utils'
import type { JobDateFilter, EasyApplyFilter, JobsFilters } from '@/types'
import {
  Search, ExternalLink, MapPin, Building2,
  ChevronLeft, ChevronRight, Briefcase, Loader2, CheckCircle2, Zap, RefreshCw,
} from 'lucide-react'

// ─── Filter config ────────────────────────────────────────────────────────────

const DATE_FILTERS: { value: JobDateFilter; label: string }[] = [
  { value: 'today',  label: 'Today'   },
  { value: '3days',  label: '3 Days'  },
  { value: '1week',  label: '1 Week'  },
  { value: '1month', label: '1 Month' },
  { value: 'all',    label: 'All'     },
]

const EASY_FILTERS: { value: EasyApplyFilter; label: string }[] = [
  { value: 'all',    label: 'All Jobs'       },
  { value: 'easy',   label: 'Easy Apply'     },
  { value: 'portal', label: 'Company Portal' },
]

// ─── Apply button ─────────────────────────────────────────────────────────────

type ApplyState = 'idle' | 'loading' | 'applied' | 'error'

interface ApplyButtonProps {
  jobId:       string
  sourceUrl:   string
  platform:    string
  isEasyApply: boolean
}

function ApplyButton({ jobId, sourceUrl, platform, isEasyApply }: ApplyButtonProps) {
  const [state, setState] = useState<ApplyState>('idle')

  const handleAutoApply = useCallback(async () => {
    if (state !== 'idle') return
    setState('loading')
    try {
      const { data } = await apiClient.post('/auto-apply/trigger', {
        jobUrl: sourceUrl,
        jobId,
        platform,
      })
      setState('applied')
      const extra = data.fieldsFound?.length ? ` · ${data.fieldsFound.length} field(s) filled` : ''
      toast.success(`Applied successfully! Status: ${data.status ?? 'applied'}${extra}`, { duration: 5000 })
    } catch (err: unknown) {
      setState('error')
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error
        ?? (err as Error)?.message
        ?? 'Auto-apply failed'
      toast.error(message, { duration: 6000 })
      setTimeout(() => setState('idle'), 4_000)
    }
  }, [jobId, sourceUrl, platform, state])

  // ── Applied (permanent) ────────────────────────────────────────────────────
  if (state === 'applied') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-green-400 bg-green-400/10 border border-green-400/20 whitespace-nowrap cursor-default">
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        Applied
      </span>
    )
  }

  // ── Loading ────────────────────────────────────────────────────────────────
  if (state === 'loading') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-green-400 bg-green-400/10 border border-green-400/20 whitespace-nowrap cursor-not-allowed">
        <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
        Applying…
      </span>
    )
  }

  // ── Easy Apply — auto-fill via bot ─────────────────────────────────────────
  if (isEasyApply) {
    return (
      <div className="flex items-center gap-1 justify-end">
        <button
          onClick={handleAutoApply}
          className={cn(
            'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap',
            state === 'error'
              ? 'bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500/20'
              : 'bg-green-600 text-white hover:bg-green-500',
          )}
        >
          <Zap className="w-3 h-3 shrink-0" />
          {state === 'error' ? 'Retry' : 'Auto Apply'}
        </button>
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          title="Open job listing"
          className="p-1 rounded text-dark-600 hover:text-dark-300 hover:bg-dark-800 transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    )
  }

  // ── Company portal — open externally ──────────────────────────────────────
  return (
    <div className="flex items-center gap-1 justify-end">
      <a
        href={sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap',
          'bg-blue-600/10 text-blue-400 border border-blue-600/20 hover:bg-blue-600/20',
        )}
      >
        Apply
        <ExternalLink className="w-3 h-3 shrink-0" />
      </a>
    </div>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function JobsBoard() {
  const [filters, setFilters] = useState<JobsFilters>({
    posted:    'today',
    easyApply: 'all',
    page:      1,
    limit:     20,
  })
  const [isRefreshing, setIsRefreshing] = useState(false)

  const { data, isLoading, mutate } = useJobs(filters)
  const { lastEvent } = useSSE()

  // Auto-reload when scrape completes
  useEffect(() => {
    if (lastEvent?.type === 'scrape_complete') {
      setIsRefreshing(false)
      mutate()
      const d = lastEvent.data as Record<string, number>
      toast.success(
        d.totalNew > 0
          ? `Found ${d.totalNew} new jobs — list updated`
          : 'Scrape complete — no new jobs',
        { duration: 5000 },
      )
    }
  }, [lastEvent, mutate])

  const handleRefresh = useCallback(async () => {
    if (isRefreshing) return
    setIsRefreshing(true)
    try {
      await apiClient.post('/scrape/refresh')
      toast('Scraping in progress…', { icon: '🔄', duration: 4000 })
    } catch (err: unknown) {
      setIsRefreshing(false)
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error
          ?? 'Failed to start scrape',
      )
    }
  }, [isRefreshing])
  const jobs       = data?.jobs       ?? []
  const pagination = data?.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 }

  return (
    <div className="space-y-4">

      {/* ── Filter bar ───────────────────────────────────────────────────── */}
      <div className="card p-4 flex flex-wrap gap-4 items-center">

        {/* Easy Apply filter */}
        <div className="flex gap-1.5">
          {EASY_FILTERS.map(({ value, label }) => (
            <button
              key={value}
              onClick={() => setFilters(f => ({ ...f, easyApply: value, page: 1 }))}
              className={cn(
                'px-3.5 py-1.5 rounded-full text-xs font-medium transition-all border',
                filters.easyApply === value
                  ? value === 'easy'
                    ? 'bg-green-600 text-white border-green-600'
                    : value === 'portal'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-brand-600 text-white border-brand-600'
                  : 'text-dark-300 border-dark-700 hover:border-dark-500 hover:text-dark-100',
              )}
            >
              {value === 'easy' && <Zap className="w-3 h-3 inline mr-1 -mt-px" />}
              {label}
            </button>
          ))}
        </div>

        {/* Divider */}
        <div className="w-px h-5 bg-dark-700" />

        {/* Date filter */}
        <div className="flex gap-1.5 flex-wrap">
          {DATE_FILTERS.map(({ value, label }) => (
            <button
              key={value}
              onClick={() => setFilters(f => ({ ...f, posted: value, page: 1 }))}
              className={cn(
                'px-3 py-1.5 rounded-full text-xs font-medium transition-all border',
                filters.posted === value
                  ? 'bg-dark-600 text-white border-dark-600'
                  : 'text-dark-400 border-dark-700 hover:border-dark-500 hover:text-dark-200',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1" />

        {/* Search */}
        <div className="relative min-w-48">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-dark-500" />
          <input
            className="input pl-9 text-sm w-full"
            placeholder="Search title or company…"
            defaultValue={filters.search ?? ''}
            onChange={e => setFilters(f => ({ ...f, search: e.target.value || undefined, page: 1 }))}
          />
        </div>

        {/* Refresh */}
        <button
          onClick={handleRefresh}
          disabled={isRefreshing}
          title={isRefreshing ? 'Scraping in progress…' : 'Scrape fresh jobs now'}
          className={cn(
            'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all border',
            isRefreshing
              ? 'bg-dark-800 text-dark-400 border-dark-700 cursor-not-allowed'
              : 'bg-dark-800 text-dark-200 border-dark-700 hover:border-brand-500 hover:text-brand-400',
          )}
        >
          <RefreshCw className={cn('w-3.5 h-3.5', isRefreshing && 'animate-spin')} />
          {isRefreshing ? 'Scraping…' : 'Refresh'}
        </button>
      </div>

      {/* ── Results count ────────────────────────────────────────────────── */}
      <p className="text-dark-400 text-sm">
        {isLoading
          ? 'Loading…'
          : `${pagination.total.toLocaleString()} job${pagination.total !== 1 ? 's' : ''} found`}
      </p>

      {/* ── Table ────────────────────────────────────────────────────────── */}
      <div className="card overflow-hidden">
        <table className="w-full text-sm table-fixed">
          <colgroup>
            <col className="w-auto" />
            <col className="w-36" />
            <col className="w-24" />
            <col className="w-24" />
            <col className="w-24" />
            <col className="w-36" />
          </colgroup>

          <thead className="bg-dark-800/50">
            <tr className="text-dark-400 text-xs border-b border-dark-700">
              <th className="px-4 py-3 text-left font-medium">Job</th>
              <th className="px-4 py-3 text-left font-medium">Location</th>
              <th className="px-4 py-3 text-left font-medium">Type</th>
              <th className="px-4 py-3 text-left font-medium">Posted</th>
              <th className="px-4 py-3 text-left font-medium">Platform</th>
              <th className="px-4 py-3 text-right font-medium">Actions</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-dark-800">
            {isLoading ? (
              [...Array(8)].map((_, i) => (
                <tr key={i}>
                  {[...Array(6)].map((_, j) => (
                    <td key={j} className="px-4 py-3">
                      <div className="h-4 bg-dark-800 rounded animate-pulse" />
                    </td>
                  ))}
                </tr>
              ))
            ) : jobs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-16 text-center">
                  <Briefcase className="w-10 h-10 text-dark-700 mx-auto mb-3" />
                  <p className="text-dark-400 text-sm">No jobs found for this filter.</p>
                  <p className="text-dark-600 text-xs mt-1">Try a wider date range or run a scrape job.</p>
                </td>
              </tr>
            ) : (
              jobs.map(job => (
                <tr key={job.id} className="hover:bg-dark-800/40 transition-colors">

                  {/* Title + company */}
                  <td className="px-4 py-3 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="font-medium text-white truncate leading-snug">{job.title}</p>
                      {job.isEasyApply && (
                        <span className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-green-500/15 text-green-400 border border-green-500/20">
                          <Zap className="w-2.5 h-2.5" />
                          Easy
                        </span>
                      )}
                    </div>
                    <p className="text-dark-400 text-xs flex items-center gap-1 mt-0.5">
                      <Building2 className="w-3 h-3 shrink-0 text-dark-600" />
                      <span className="truncate">{job.company}</span>
                    </p>
                  </td>

                  {/* Location */}
                  <td className="px-4 py-3 min-w-0">
                    <span className="flex items-center gap-1 text-dark-300 text-xs">
                      <MapPin className="w-3 h-3 shrink-0 text-dark-600" />
                      <span className="truncate">{job.location}</span>
                    </span>
                  </td>

                  {/* Work type */}
                  <td className="px-4 py-3">
                    {job.workType ? (
                      <span className={cn(
                        'badge text-xs',
                        job.workType === 'remote' && 'bg-green-400/10 text-green-400',
                        job.workType === 'hybrid' && 'bg-yellow-400/10 text-yellow-400',
                        job.workType === 'onsite' && 'bg-blue-400/10 text-blue-400',
                      )}>
                        {job.workType}
                      </span>
                    ) : (
                      <span className="text-dark-600 text-xs">—</span>
                    )}
                  </td>

                  {/* Posted */}
                  <td className="px-4 py-3 text-dark-400 text-xs whitespace-nowrap">
                    {job.postedAt ? formatRelativeTime(job.postedAt) : <span className="text-dark-600">—</span>}
                  </td>

                  {/* Platform */}
                  <td className="px-4 py-3">
                    <span className="badge bg-dark-700 text-dark-300 text-xs capitalize">
                      {job.platform}
                    </span>
                  </td>

                  {/* Actions */}
                  <td className="px-4 py-3">
                    <ApplyButton
                      jobId={job.id}
                      sourceUrl={job.sourceUrl}
                      platform={job.platform}
                      isEasyApply={job.isEasyApply}
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        {/* ── Pagination ───────────────────────────────────────────────────── */}
        {pagination.totalPages > 1 && (
          <div className="px-4 py-3 border-t border-dark-700 flex items-center justify-between">
            <p className="text-dark-400 text-xs">
              Page {pagination.page} of {pagination.totalPages}
              <span className="text-dark-600 ml-2">({pagination.total} total)</span>
            </p>
            <div className="flex items-center gap-1">
              <button
                className="btn-ghost p-1.5"
                disabled={pagination.page <= 1}
                onClick={() => setFilters(f => ({ ...f, page: (f.page ?? 1) - 1 }))}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {Array.from({ length: pagination.totalPages }, (_, i) => i + 1)
                .filter(n => Math.abs(n - pagination.page) <= 2)
                .map(n => (
                  <button
                    key={n}
                    onClick={() => setFilters(f => ({ ...f, page: n }))}
                    className={cn(
                      'w-7 h-7 rounded text-xs font-medium transition-colors',
                      n === pagination.page
                        ? 'bg-brand-600 text-white'
                        : 'text-dark-400 hover:text-dark-100 hover:bg-dark-800',
                    )}
                  >
                    {n}
                  </button>
                ))}

              <button
                className="btn-ghost p-1.5"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setFilters(f => ({ ...f, page: (f.page ?? 1) + 1 }))}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
