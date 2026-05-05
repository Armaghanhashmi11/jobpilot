import JobsBoard from '@/components/dashboard/JobsBoard'

export default function JobsPage() {
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-white">Browse Jobs</h1>
        <p className="text-dark-400 text-sm mt-0.5">Scraped listings — filter by posting date and apply directly</p>
      </div>
      <JobsBoard />
    </div>
  )
}
