import useSWR from 'swr'
import { apiClient } from '@/lib/api-client'
import type { DashboardStats, QueueStats } from '@/types'

const fetcher = (url: string) => apiClient.get(url).then(r => r.data)

export function useStats() {
  const { data, error, isLoading, mutate } = useSWR<DashboardStats>('/user/stats', fetcher, {
    refreshInterval: 30_000,
  })
  return { data, isLoading, error, mutate }
}

export function useQueueStats() {
  const { data, error, isLoading, mutate } = useSWR<QueueStats>('/queues/stats', fetcher, {
    refreshInterval: 5_000,
  })
  return { data, isLoading, error, mutate }
}
