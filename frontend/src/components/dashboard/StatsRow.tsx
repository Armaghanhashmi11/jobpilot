'use client'

import { useStats } from '@/hooks/use-stats'
import { TrendingUp, TrendingDown, Briefcase, Calendar, Trophy, Target } from 'lucide-react'
import { cn } from '@/lib/utils'

function StatCard({
  title, value, change, icon: Icon, color
}: {
  title: string
  value: string | number
  change: number
  icon: React.ElementType
  color: string
}) {
  const up = change >= 0
  return (
    <div className="card p-5 flex items-start justify-between">
      <div>
        <p className="text-sm text-dark-400 mb-1">{title}</p>
        <p className="text-2xl font-bold text-white">{value}</p>
        <div className={cn('flex items-center gap-1 mt-1.5 text-xs font-medium', up ? 'text-green-400' : 'text-red-400')}>
          {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
          {Math.abs(change)}% vs last week
        </div>
      </div>
      <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center', color)}>
        <Icon className="w-5 h-5" />
      </div>
    </div>
  )
}

export default function StatsRow() {
  const { data, isLoading } = useStats()

  if (isLoading || !data) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="card p-5 h-28 animate-pulse bg-dark-800" />
        ))}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard title="Total Applications" value={data.totalApplications.toLocaleString()} change={data.totalApplicationsChange} icon={Briefcase} color="bg-brand-600/10 text-brand-400" />
      <StatCard title="This Week"           value={data.thisWeek}                            change={data.thisWeekChange}          icon={Calendar} color="bg-purple-600/10 text-purple-400" />
      <StatCard title="Interviews"          value={data.interviews}                          change={data.interviewsChange}        icon={Trophy}   color="bg-yellow-600/10 text-yellow-400" />
      <StatCard title="Success Rate"        value={`${data.successRate}%`}                   change={data.successRateChange}       icon={Target}   color="bg-green-600/10 text-green-400" />
    </div>
  )
}
