'use client'

import useSWR from 'swr'
import { apiClient } from '@/lib/api-client'
import { formatScore, formatStatus } from '@/lib/utils'
import type { JobApplication, ApplicationStatus } from '@/types'

const fetcher = (url: string) => apiClient.get(url).then(r => r.data)

const COLUMNS: ApplicationStatus[] = ['pending', 'scoring', 'tailoring', 'applying', 'applied', 'interview']

interface PipelineData {
  [key: string]: JobApplication[]
}

export default function ApplicationPipeline() {
  const { data, isLoading } = useSWR<PipelineData>('/applications/pipeline', fetcher, {
    refreshInterval: 8_000,
  })

  if (isLoading) {
    return (
      <div className="card p-5">
        <h3 className="font-semibold text-white mb-4">Application Pipeline</h3>
        <div className="flex gap-3 overflow-x-auto pb-2">
          {COLUMNS.map(c => <div key={c} className="w-40 h-32 bg-dark-800 rounded-lg animate-pulse shrink-0" />)}
        </div>
      </div>
    )
  }

  return (
    <div className="card p-5">
      <h3 className="font-semibold text-white mb-4">Application Pipeline</h3>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {COLUMNS.map(status => {
          const apps = data?.[status] ?? []
          const { label, color, bgColor } = formatStatus(status)
          return (
            <div key={status} className="shrink-0 w-44">
              <div className="flex items-center justify-between mb-2">
                <span className={`text-xs font-medium ${color}`}>{label}</span>
                <span className="text-xs text-dark-500 bg-dark-800 px-1.5 py-0.5 rounded-full">{apps.length}</span>
              </div>
              <div className="space-y-2">
                {apps.slice(0, 3).map(app => {
                  const score = app.relevanceScore
                  const scoreInfo = score != null ? formatScore(score) : null
                  return (
                    <div key={app.id} className={`p-2.5 rounded-lg border text-xs ${bgColor} border-current/10`}>
                      <p className="font-medium text-white truncate">{app.jobListing?.title}</p>
                      <p className="text-dark-400 truncate mt-0.5">{app.jobListing?.company}</p>
                      {scoreInfo && (
                        <span className={`${scoreInfo.bgColor} ${scoreInfo.color} px-1.5 py-0.5 rounded text-xs mt-1 inline-block`}>
                          {score}
                        </span>
                      )}
                    </div>
                  )
                })}
                {apps.length > 3 && (
                  <p className="text-xs text-dark-500 text-center">+{apps.length - 3} more</p>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
