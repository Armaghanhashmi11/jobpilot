import ResumeManager from '@/components/dashboard/ResumeManager'

export default function ResumesPage() {
  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-white">Resume Manager</h1>
        <p className="text-dark-400 text-sm mt-0.5">Upload and manage your resumes</p>
      </div>
      <ResumeManager />
    </div>
  )
}
