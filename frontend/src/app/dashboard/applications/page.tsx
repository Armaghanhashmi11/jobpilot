import ApplicationsTable from '@/components/dashboard/ApplicationsTable'

export default function ApplicationsPage() {
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-white">My Applications</h1>
        <p className="text-dark-400 text-sm mt-0.5">Track and manage all your job applications</p>
      </div>
      <ApplicationsTable />
    </div>
  )
}
