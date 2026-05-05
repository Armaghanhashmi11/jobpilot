import useSWR from 'swr'
import { apiClient } from '@/lib/api-client'
import type { PaginatedResponse, JobApplication, ApplicationFilters } from '@/types'

const fetcher = (url: string) => apiClient.get(url).then(r => r.data)

export function useApplications(filters: ApplicationFilters = {}) {
  const params = new URLSearchParams()
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      if (Array.isArray(v)) v.forEach(i => params.append(k, String(i)))
      else params.set(k, String(v))
    }
  })
  const qs = params.toString()
  const { data, error, isLoading, mutate } = useSWR<PaginatedResponse<JobApplication>>(
    `/applications${qs ? `?${qs}` : ''}`,
    fetcher,
    { refreshInterval: 10_000 }
  )
  return { data, isLoading, error, mutate }
}

export function useApplication(id: string) {
  const { data, error, isLoading, mutate } = useSWR<JobApplication>(
    id ? `/applications/${id}` : null,
    fetcher
  )
  return { data, isLoading, error, mutate }
}
