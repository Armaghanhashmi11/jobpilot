'use client'

import { useState, useCallback } from 'react'
import { useDropzone } from 'react-dropzone'
import { useResumes, useUploadResume, useDeleteResume, useSetDefaultResume } from '@/hooks/use-resumes'
import { formatBytes, formatRelativeTime } from '@/lib/utils'
import { cn } from '@/lib/utils'
import toast from 'react-hot-toast'
import { Upload, FileText, Star, Trash2, Eye } from 'lucide-react'
import type { Resume } from '@/types'

export default function ResumeManager() {
  const { data: resumes, isLoading } = useResumes()
  const { upload } = useUploadResume()
  const { deleteResume } = useDeleteResume()
  const { setDefault } = useSetDefaultResume()
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [viewer, setViewer] = useState<Resume | null>(null)

  const onDrop = useCallback(async (files: File[]) => {
    const file = files[0]
    if (!file) return
    if (resumes && resumes.length >= 5) return toast.error('Maximum 5 resumes allowed')
    setUploading(true)
    setProgress(0)
    try {
      await upload(file, setProgress)
    } finally {
      setUploading(false)
      setProgress(0)
    }
  }, [resumes, upload])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'] },
    maxSize: 5 * 1024 * 1024,
    maxFiles: 1,
    disabled: uploading,
  })

  return (
    <div className="space-y-6">
      {/* Upload zone */}
      <div
        {...getRootProps()}
        className={cn(
          'border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-all',
          isDragActive ? 'border-brand-500 bg-brand-500/5' : 'border-dark-600 hover:border-dark-500 bg-dark-900',
          uploading && 'opacity-50 cursor-not-allowed'
        )}
      >
        <input {...getInputProps()} />
        <Upload className="w-10 h-10 text-dark-500 mx-auto mb-3" />
        {uploading ? (
          <div className="space-y-2">
            <p className="text-sm text-dark-300">Uploading and analyzing your resume...</p>
            <div className="w-48 mx-auto h-1.5 bg-dark-700 rounded-full">
              <div className="h-full bg-brand-500 rounded-full transition-all" style={{ width: `${progress}%` }} />
            </div>
            <p className="text-xs text-dark-500">{progress}%</p>
          </div>
        ) : (
          <>
            <p className="text-dark-300 text-sm">Drag & drop your resume or <span className="text-brand-400">browse</span></p>
            <p className="text-xs text-dark-500 mt-1">PDF or DOCX · Max 5MB · Up to 5 resumes</p>
          </>
        )}
      </div>

      {/* Resume list */}
      {isLoading ? (
        <div className="space-y-3">
          {[...Array(2)].map((_, i) => <div key={i} className="card h-24 animate-pulse bg-dark-800" />)}
        </div>
      ) : resumes?.length === 0 ? (
        <p className="text-dark-500 text-sm text-center py-4">No resumes uploaded yet</p>
      ) : (
        <div className="space-y-3">
          {resumes?.map(resume => (
            <div key={resume.id} className="card p-4 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <FileText className="w-8 h-8 text-brand-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-white truncate">{resume.fileName}</p>
                    {resume.isDefault && (
                      <span className="badge bg-green-400/10 text-green-400 text-xs">Default</span>
                    )}
                  </div>
                  <p className="text-xs text-dark-400 mt-0.5">
                    {formatBytes(resume.fileSize)} · {formatRelativeTime(resume.createdAt)}
                  </p>
                  {resume.parsedData?.skills?.length ? (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {resume.parsedData.skills.slice(0, 6).map(s => (
                        <span key={s} className="badge bg-dark-700 text-dark-300 text-xs">{s}</span>
                      ))}
                      {resume.parsedData.skills.length > 6 && (
                        <span className="badge bg-dark-700 text-dark-400 text-xs">+{resume.parsedData.skills.length - 6}</span>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button title="View parsed data" onClick={() => setViewer(resume)} className="btn-ghost p-1.5"><Eye className="w-4 h-4" /></button>
                {!resume.isDefault && (
                  <button title="Set as default" onClick={() => setDefault(resume.id)} className="btn-ghost p-1.5"><Star className="w-4 h-4" /></button>
                )}
                <button title="Delete" onClick={() => deleteResume(resume.id)} className="btn-ghost p-1.5 text-red-400 hover:text-red-300"><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Parsed data viewer */}
      {viewer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60" onClick={() => setViewer(null)} />
          <div className="relative card w-full max-w-2xl max-h-[80vh] overflow-y-auto p-6 space-y-4">
            <button onClick={() => setViewer(null)} className="absolute top-4 right-4 btn-ghost p-1.5">✕</button>
            <h3 className="text-lg font-bold text-white">{viewer.fileName} — Parsed Data</h3>
            {viewer.parsedData ? (
              <div className="space-y-3 text-sm">
                {viewer.parsedData.name && <div><span className="text-dark-400">Name:</span> <span className="text-white">{viewer.parsedData.name}</span></div>}
                {viewer.parsedData.experience_years != null && <div><span className="text-dark-400">Experience:</span> <span className="text-white">{viewer.parsedData.experience_years} years</span></div>}
                {viewer.parsedData.skills.length > 0 && (
                  <div>
                    <p className="text-dark-400 mb-1.5">Skills</p>
                    <div className="flex flex-wrap gap-1.5">
                      {viewer.parsedData.skills.map(s => <span key={s} className="badge bg-brand-900/40 text-brand-300">{s}</span>)}
                    </div>
                  </div>
                )}
                {viewer.parsedData.summary && (
                  <div>
                    <p className="text-dark-400 mb-1">Summary</p>
                    <p className="text-dark-300">{viewer.parsedData.summary}</p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-dark-500">No parsed data available</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
