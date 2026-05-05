import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios'
import toast from 'react-hot-toast'
import { getBackendToken, clearBackendToken } from './backend-auth'

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:3001'

export const apiClient = axios.create({
  baseURL: `${BACKEND_URL}/api`,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
})

// Attach JWT — async, fetches from bridge route if needed
apiClient.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  if (typeof window !== 'undefined') {
    const token = await getBackendToken()
    if (token) config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Handle 401 — clear stale token and retry ONCE with a fresh one
let isRefreshing = false
let failedQueue: Array<{ resolve: (v: string) => void; reject: (e: unknown) => void }> = []

function processQueue(error: unknown, token: string | null) {
  failedQueue.forEach(p => (error ? p.reject(error) : p.resolve(token!)))
  failedQueue = []
}

apiClient.interceptors.response.use(
  res => res,
  async (error: AxiosError) => {
    const original = error.config as InternalAxiosRequestConfig & { _retry?: boolean }

    if (error.response?.status === 401 && !original._retry) {
      // If we have no config to retry, just bail
      if (!original) return Promise.reject(error)

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject })
        }).then(token => {
          original.headers.Authorization = `Bearer ${token}`
          return apiClient(original)
        }).catch(e => Promise.reject(e))
      }

      original._retry = true
      isRefreshing = true

      try {
        // Clear stale token so getBackendToken fetches a fresh one
        clearBackendToken()
        const newToken = await getBackendToken()

        if (!newToken) {
          processQueue(new Error('Unauthenticated'), null)
          // Don't redirect here — let the caller/page handle it
          return Promise.reject(error)
        }

        apiClient.defaults.headers.common.Authorization = `Bearer ${newToken}`
        processQueue(null, newToken)
        original.headers.Authorization = `Bearer ${newToken}`
        return apiClient(original)
      } catch (refreshError) {
        processQueue(refreshError, null)
        clearBackendToken()
        return Promise.reject(refreshError)
      } finally {
        isRefreshing = false
      }
    }

    const msg = (error.response?.data as { message?: string })?.message || error.message
    if (error.response?.status !== 401) toast.error(msg)
    return Promise.reject(new Error(msg))
  }
)

export const aiClient = axios.create({
  baseURL: process.env.NEXT_PUBLIC_AI_SERVICE_URL || 'http://localhost:8000',
  headers: { 'Content-Type': 'application/json' },
})
