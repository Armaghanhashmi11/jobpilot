import StatsRow from '@/components/dashboard/StatsRow'
import ActivityFeed from '@/components/dashboard/ActivityFeed'
import ApplicationPipeline from '@/components/dashboard/ApplicationPipeline'
import TopMatchedJobs from '@/components/dashboard/TopMatchedJobs'
import AutoApplyWidget from '@/components/dashboard/AutoApplyWidget'

export default function DashboardPage() {
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-white">Dashboard</h1>
        <p className="text-dark-400 text-sm mt-0.5">Your job automation overview</p>
      </div>

      <StatsRow />

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-6">
          <ApplicationPipeline />
          <TopMatchedJobs />
        </div>
        <div className="space-y-6">
          <AutoApplyWidget />
          <ActivityFeed />
        </div>
      </div>
    </div>
  )
}
