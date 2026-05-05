import useSWR from 'swr'
import { apiClient } from '@/lib/api-client'
import type { JobsFilters, JobsResponse } from '@/types'

const fetcher = (url: string) => apiClient.get(url).then(r => r.data)

function buildUrl(filters: JobsFilters): string {
  const params = new URLSearchParams()
  if (filters.posted    && filters.posted    !== 'all') params.set('posted',    filters.posted)
  if (filters.easyApply && filters.easyApply !== 'all') params.set('easyApply', filters.easyApply)
  if (filters.platform) params.set('platform', filters.platform)
  if (filters.search)   params.set('search',   filters.search)
  if (filters.page  && filters.page  > 1) params.set('page',  String(filters.page))
  if (filters.limit && filters.limit !== 20) params.set('limit', String(filters.limit))
  const qs = params.toString()
  return `/jobs${qs ? `?${qs}` : ''}`
}

export function useJobs(filters: JobsFilters = {}) {
  const url = buildUrl(filters)
  return useSWR<JobsResponse>(url, fetcher, {
    keepPreviousData: true,
    revalidateOnFocus: false,
  })
}
