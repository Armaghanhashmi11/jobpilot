'use client'

import { useActivityFeed } from '@/hooks/use-sse'
import { formatRelativeTime } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { Wifi, WifiOff } from 'lucide-react'

export default function ActivityFeed() {
  const { feed, isConnected } = useActivityFeed()

  return (
    <div className="card p-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-white">Live Activity</h3>
        <div className={cn('flex items-center gap-1.5 text-xs', isConnected ? 'text-green-400' : 'text-dark-500')}>
          {isConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
          {isConnected ? 'Live' : 'Offline'}
        </div>
      </div>

      <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
        {feed.length === 0 ? (
          <p className="text-dark-500 text-sm text-center py-8">
            Activity will appear here once auto-pilot starts
          </p>
        ) : (
          feed.map(item => (
            <div
              key={item.id}
              className="flex gap-2.5 items-start animate-slide-up"
            >
              <div className={cn('w-1.5 h-1.5 rounded-full mt-1.5 shrink-0', item.color.replace('text-', 'bg-'))} />
              <div className="min-w-0">
                <p className={cn('text-sm', item.color)}>{item.message}</p>
                <p className="text-xs text-dark-500 mt-0.5">{formatRelativeTime(item.timestamp)}</p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
