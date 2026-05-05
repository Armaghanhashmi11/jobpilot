'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { apiClient } from '@/lib/api-client'
import toast from 'react-hot-toast'
import { cn } from '@/lib/utils'
import { Zap, Pause } from 'lucide-react'
import type { AutoApplySettings } from '@/types'

const fetcher = (url: string) => apiClient.get(url).then(r => r.data)

export default function AutoApplyWidget() {
  const { data: settings, mutate } = useSWR<AutoApplySettings>('/user/preferences', fetcher)
  const { data: stats } = useSWR<{ todayCount: number }>('/user/today-stats', fetcher, { refreshInterval: 10_000 })
  const [toggling, setToggling] = useState(false)

  const toggle = async () => {
    if (!settings) return
    setToggling(true)
    try {
      await apiClient.put('/user/preferences', { isEnabled: !settings.isEnabled })
      await mutate()
      toast.success(settings.isEnabled ? 'Auto-apply paused' : 'Auto-apply enabled!')
    } catch {
      toast.error('Failed to update settings')
    } finally {
      setToggling(false)
    }
  }

  const todayCount = stats?.todayCount ?? 0
  const dailyLimit = settings?.dailyLimit ?? 10
  const progress = Math.min((todayCount / dailyLimit) * 100, 100)
  const enabled = settings?.isEnabled ?? false

  return (
    <div className="card p-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-white flex items-center gap-2">
          <Zap className="w-4 h-4 text-brand-400" />
          Auto-Apply
        </h3>
        <button
          onClick={toggle}
          disabled={toggling}
          className={cn(
            'relative w-12 h-6 rounded-full transition-all duration-300 focus:outline-none',
            enabled ? 'bg-brand-600' : 'bg-dark-700'
          )}
        >
          <span className={cn(
            'absolute top-1 w-4 h-4 rounded-full bg-white transition-all duration-300',
            enabled ? 'left-7' : 'left-1'
          )} />
        </button>
      </div>

      <div className="space-y-3">
        <div className="flex justify-between text-sm">
          <span className="text-dark-400">Today&apos;s progress</span>
          <span className="text-white font-medium">{todayCount} / {dailyLimit}</span>
        </div>
        <div className="w-full h-2 bg-dark-700 rounded-full overflow-hidden">
          <div
            className="h-full bg-brand-500 rounded-full transition-all duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
        {progress >= 100 && (
          <p className="text-xs text-orange-400">Daily limit reached. Resets at midnight.</p>
        )}

        <button className="btn-ghost w-full text-sm gap-2 mt-1">
          <Pause className="w-4 h-4" />
          Pause for today
        </button>
      </div>
    </div>
  )
}
