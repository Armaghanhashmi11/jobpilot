'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { getBackendToken } from '@/lib/backend-auth'
import type { SSEEvent, SSEEventType } from '@/types'

interface ActivityItem {
  id: string
  type: SSEEventType
  message: string
  timestamp: string
  color: string
}

function buildMessage(event: SSEEvent): string {
  const d = event.data as Record<string, string | number>
  switch (event.type) {
    case 'job_applied':         return `Applied to ${d.title} at ${d.company}`
    case 'job_scored':          return `Scored ${d.title} at ${d.company} — ${d.score}/100`
    case 'job_found':           return `Found ${d.count} new jobs on ${d.platform}`
    case 'cv_tailored':         return `CV tailored for ${d.title} at ${d.company}`
    case 'scrape_complete':      return `Scrape done — ${d.totalNew} new jobs found`
    case 'error':               return `Error: ${d.message}`
    case 'daily_limit_reached': return `Daily limit of ${d.limit} applications reached`
    default:                    return JSON.stringify(d)
  }
}

function eventColor(type: SSEEventType): string {
  const map: Record<SSEEventType, string> = {
    job_applied:         'text-green-400',
    job_scored:          'text-blue-400',
    job_found:           'text-purple-400',
    cv_tailored:         'text-yellow-400',
    error:               'text-red-400',
    queue_stats:         'text-dark-400',
    daily_limit_reached: 'text-orange-400',
    scrape_complete:     'text-purple-400',
  }
  return map[type] || 'text-dark-300'
}

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:3001'

export function useSSE() {
  const { status } = useSession()
  const [isConnected, setIsConnected] = useState(false)
  const [lastEvent, setLastEvent] = useState<SSEEvent | null>(null)
  const esRef = useRef<EventSource | null>(null)
  const retryRef = useRef(1000)
  const mountedRef = useRef(true)

  const connect = useCallback(async () => {
    if (esRef.current) {
      esRef.current.close()
      esRef.current = null
    }

    const token = await getBackendToken()
    if (!token || !mountedRef.current) return

    const es = new EventSource(`${BACKEND}/api/events/stream?token=${encodeURIComponent(token)}`)
    esRef.current = es

    es.onopen = () => {
      if (!mountedRef.current) return
      setIsConnected(true)
      retryRef.current = 1000
    }

    es.onmessage = (e) => {
      if (!mountedRef.current) return
      try {
        const parsed: SSEEvent = JSON.parse(e.data)
        setLastEvent({ ...parsed, timestamp: new Date().toISOString() })
      } catch { /* ignore */ }
    }

    es.onerror = () => {
      if (!mountedRef.current) return
      setIsConnected(false)
      es.close()
      esRef.current = null
      const delay = Math.min(retryRef.current, 30_000)
      retryRef.current = Math.min(retryRef.current * 2, 30_000)
      setTimeout(connect, delay)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    // Only connect once authenticated
    if (status === 'authenticated') connect()
    return () => {
      mountedRef.current = false
      esRef.current?.close()
    }
  }, [status, connect])

  return { isConnected, lastEvent }
}

export function useActivityFeed() {
  const { isConnected, lastEvent } = useSSE()
  const [feed, setFeed] = useState<ActivityItem[]>([])

  useEffect(() => {
    if (!lastEvent || lastEvent.type === 'queue_stats') return
    const item: ActivityItem = {
      id: `${Date.now()}-${Math.random()}`,
      type: lastEvent.type,
      message: buildMessage(lastEvent),
      timestamp: lastEvent.timestamp,
      color: eventColor(lastEvent.type),
    }
    setFeed(prev => [item, ...prev].slice(0, 50))
  }, [lastEvent])

  return { feed, isConnected }
}
