'use client'

import useSWR from 'swr'
import { apiClient } from '@/lib/api-client'
import { formatRelativeTime, formatScore } from '@/lib/utils'
import { cn } from '@/lib/utils'
import type { JobListing } from '@/types'
import { ExternalLink } from 'lucide-react'

const fetcher = (url: string) => apiClient.get(url).then(r => r.data)

export default function TopMatchedJobs() {
  const { data: jobs, isLoading } = useSWR<(JobListing & { score: number })[]>(
    '/applications/top-matches',
    fetcher,
    { refreshInterval: 30_000 }
  )

  return (
    <div className="card p-5">
      <h3 className="font-semibold text-white mb-4">Top Matched Jobs Today</h3>
      {isLoading ? (
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-12 bg-dark-800 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : !jobs?.length ? (
        <p className="text-dark-500 text-sm text-center py-8">No matched jobs yet. Auto-scraping will begin shortly.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-dark-500 text-xs border-b border-dark-700">
                <th className="text-left pb-2 font-medium">Job</th>
                <th className="text-left pb-2 font-medium">Platform</th>
                <th className="text-left pb-2 font-medium">Score</th>
                <th className="text-left pb-2 font-medium">Posted</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-800">
              {jobs.map(job => {
                const { label, color, bgColor } = formatScore(job.score)
                return (
                  <tr key={job.id} className="hover:bg-dark-800/50 transition-colors">
                    <td className="py-3 pr-4">
                      <p className="font-medium text-white truncate max-w-48">{job.title}</p>
                      <p className="text-dark-400 text-xs">{job.company}</p>
                    </td>
                    <td className="py-3 pr-4 capitalize text-dark-300">{job.platform}</td>
                    <td className="py-3 pr-4">
                      <span className={cn('badge', bgColor, color)}>
                        {job.score} · {label}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-dark-400 text-xs whitespace-nowrap">
                      {job.postedAt ? formatRelativeTime(job.postedAt) : '—'}
                    </td>
                    <td className="py-3">
                      <a href={job.sourceUrl} target="_blank" rel="noopener noreferrer" className="btn-ghost p-1.5">
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
