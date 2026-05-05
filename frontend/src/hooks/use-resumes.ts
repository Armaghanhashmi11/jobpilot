import useSWR from 'swr'
import { apiClient } from '@/lib/api-client'
import type { Resume } from '@/types'
import toast from 'react-hot-toast'

const fetcher = (url: string) => apiClient.get(url).then(r => r.data)

export function useResumes() {
  const { data, error, isLoading, mutate } = useSWR<Resume[]>('/resume', fetcher)
  return { data, isLoading, error, mutate }
}

export function useUploadResume() {
  const { mutate } = useResumes()

  const upload = async (file: File, onProgress?: (pct: number) => void): Promise<Resume> => {
    const form = new FormData()
    form.append('file', file)
    const { data } = await apiClient.post<Resume>('/resume/upload', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: e => {
        if (e.total) onProgress?.(Math.round((e.loaded / e.total) * 100))
      },
    })
    await mutate()
    toast.success('Resume uploaded and parsed!')
    return data
  }

  return { upload }
}

export function useDeleteResume() {
  const { mutate } = useResumes()

  const deleteResume = async (id: string) => {
    await apiClient.delete(`/resume/${id}`)
    await mutate()
    toast.success('Resume deleted')
  }

  return { deleteResume }
}

export function useSetDefaultResume() {
  const { mutate } = useResumes()

  const setDefault = async (id: string) => {
    await apiClient.put(`/resume/${id}/default`)
    await mutate()
    toast.success('Default resume updated')
  }

  return { setDefault }
}
