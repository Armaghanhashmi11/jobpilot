'use client'

import { useState } from 'react'
import { useApplications } from '@/hooks/use-applications'
import { formatRelativeTime, formatScore, formatStatus } from '@/lib/utils'
import { cn } from '@/lib/utils'
import type { ApplicationFilters, JobApplication } from '@/types'
import { Search, Download, Trash2, ChevronLeft, ChevronRight } from 'lucide-react'

export default function ApplicationsTable() {
  const [filters, setFilters] = useState<ApplicationFilters>({ page: 1, limit: 25 })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [drawer, setDrawer] = useState<JobApplication | null>(null)
  const { data, isLoading, mutate } = useApplications(filters)

  const apps = data?.data ?? []
  const total = data?.total ?? 0
  const totalPages = data?.totalPages ?? 1

  const toggleSelect = (id: string) => setSelected(prev => {
    const s = new Set(prev)
    s.has(id) ? s.delete(id) : s.add(id)
    return s
  })

  const selectAll = () => {
    if (selected.size === apps.length) setSelected(new Set())
    else setSelected(new Set(apps.map(a => a.id)))
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="card p-4 flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-dark-500" />
          <input
            className="input pl-9"
            placeholder="Search company or title..."
            value={filters.search ?? ''}
            onChange={e => setFilters(f => ({ ...f, search: e.target.value, page: 1 }))}
          />
        </div>
        <select
          className="input w-auto"
          onChange={e => setFilters(f => ({ ...f, status: e.target.value ? [e.target.value as never] : [], page: 1 }))}
        >
          <option value="">All statuses</option>
          {['pending','scoring','tailoring','applying','applied','failed','interview'].map(s => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <button
          className="btn-ghost text-sm"
          onClick={() => setFilters({ page: 1, limit: 25 })}
        >
          Reset
        </button>
        {selected.size > 0 && (
          <button className="btn-secondary text-sm text-red-400 gap-2">
            <Trash2 className="w-4 h-4" />
            Delete ({selected.size})
          </button>
        )}
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-dark-800/50">
              <tr className="text-dark-400 text-xs border-b border-dark-700">
                <th className="p-3 text-left">
                  <input type="checkbox" checked={selected.size === apps.length && apps.length > 0} onChange={selectAll} className="rounded" />
                </th>
                <th className="p-3 text-left font-medium">Job</th>
                <th className="p-3 text-left font-medium">Platform</th>
                <th className="p-3 text-left font-medium">Status</th>
                <th className="p-3 text-left font-medium">Score</th>
                <th className="p-3 text-left font-medium">Applied</th>
                <th className="p-3 text-left font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-800">
              {isLoading ? (
                [...Array(8)].map((_, i) => (
                  <tr key={i}>
                    {[...Array(7)].map((_, j) => (
                      <td key={j} className="p-3"><div className="h-4 bg-dark-800 rounded animate-pulse" /></td>
                    ))}
                  </tr>
                ))
              ) : apps.map(app => {
                const status = formatStatus(app.status)
                const score = app.relevanceScore != null ? formatScore(app.relevanceScore) : null
                return (
                  <tr
                    key={app.id}
                    className="hover:bg-dark-800/50 cursor-pointer transition-colors"
                    onClick={() => setDrawer(app)}
                  >
                    <td className="p-3" onClick={e => { e.stopPropagation(); toggleSelect(app.id) }}>
                      <input type="checkbox" checked={selected.has(app.id)} readOnly className="rounded" />
                    </td>
                    <td className="p-3">
                      <p className="font-medium text-white">{app.jobListing?.title}</p>
                      <p className="text-dark-400 text-xs">{app.jobListing?.company}</p>
                    </td>
                    <td className="p-3 capitalize text-dark-300">{app.jobListing?.platform}</td>
                    <td className="p-3">
                      <span className={cn('badge', status.bgColor, status.color)}>{status.label}</span>
                    </td>
                    <td className="p-3">
                      {score ? (
                        <span className={cn('badge', score.bgColor, score.color)}>
                          {app.relevanceScore}
                        </span>
                      ) : '—'}
                    </td>
                    <td className="p-3 text-dark-400 text-xs whitespace-nowrap">
                      {app.appliedAt ? formatRelativeTime(app.appliedAt) : '—'}
                    </td>
                    <td className="p-3" onClick={e => e.stopPropagation()}>
                      <div className="flex gap-1">
                        {app.tailoredCvPath && (
                          <button className="btn-ghost p-1.5 text-xs" title="Download CV">
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="p-4 border-t border-dark-700 flex items-center justify-between text-sm">
          <p className="text-dark-400">
            Showing {apps.length} of {total} applications
          </p>
          <div className="flex items-center gap-2">
            <button
              className="btn-ghost p-1.5"
              disabled={(filters.page ?? 1) <= 1}
              onClick={() => setFilters(f => ({ ...f, page: (f.page ?? 1) - 1 }))}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-dark-300">Page {filters.page} of {totalPages}</span>
            <button
              className="btn-ghost p-1.5"
              disabled={(filters.page ?? 1) >= totalPages}
              onClick={() => setFilters(f => ({ ...f, page: (f.page ?? 1) + 1 }))}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Drawer */}
      {drawer && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/50" onClick={() => setDrawer(null)} />
          <div className="relative w-full max-w-lg bg-dark-900 border-l border-dark-700 h-full overflow-y-auto p-6 space-y-4 animate-slide-up">
            <button onClick={() => setDrawer(null)} className="btn-ghost absolute top-4 right-4 p-1.5">✕</button>
            <h2 className="text-xl font-bold text-white pr-8">{drawer.jobListing?.title}</h2>
            <p className="text-dark-400">{drawer.jobListing?.company} · {drawer.jobListing?.location}</p>
            <div className="card p-4">
              <h4 className="text-sm font-medium text-dark-300 mb-2">Job Description</h4>
              <p className="text-dark-300 text-sm whitespace-pre-wrap line-clamp-10">
                {drawer.jobListing?.description}
              </p>
            </div>
            {drawer.notes !== undefined && (
              <div>
                <label className="label">Notes</label>
                <textarea
                  className="input h-24 resize-none"
                  defaultValue={drawer.notes ?? ''}
                  placeholder="Add notes about this application..."
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
