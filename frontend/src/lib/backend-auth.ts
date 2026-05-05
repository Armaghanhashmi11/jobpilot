/**
 * Client-side token manager.
 * Fetches a backend JWT from the Next.js bridge route and caches it.
 * The token expires in 1h; we refresh it 2 minutes before expiry.
 */

const TOKEN_KEY = 'access_token'
const REFRESH_MARGIN_MS = 2 * 60 * 1000 // refresh 2 min before expiry

let fetchPromise: Promise<string | null> | null = null

function decodeExpiry(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]))
    return (payload.exp ?? 0) * 1000
  } catch {
    return 0
  }
}

function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null
  const token = localStorage.getItem(TOKEN_KEY)
  if (!token) return null
  // Treat as valid if it doesn't expire for at least REFRESH_MARGIN_MS
  if (decodeExpiry(token) > Date.now() + REFRESH_MARGIN_MS) return token
  localStorage.removeItem(TOKEN_KEY)
  return null
}

async function fetchFreshToken(): Promise<string | null> {
  try {
    const res = await fetch('/api/auth/token', { credentials: 'same-origin' })
    if (!res.ok) return null
    const { token } = await res.json()
    if (token) {
      localStorage.setItem(TOKEN_KEY, token)
      return token
    }
    return null
  } catch {
    return null
  }
}

/**
 * Returns a valid backend JWT, fetching a new one if necessary.
 * Concurrent calls share the same fetch promise.
 */
export async function getBackendToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null

  const stored = getStoredToken()
  if (stored) return stored

  if (!fetchPromise) {
    fetchPromise = fetchFreshToken().finally(() => { fetchPromise = null })
  }
  return fetchPromise
}

export function clearBackendToken() {
  fetchPromise = null
  if (typeof window !== 'undefined') localStorage.removeItem(TOKEN_KEY)
}
