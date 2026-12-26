import axios, { AxiosInstance, AxiosError, InternalAxiosRequestConfig } from 'axios'
import { announceRefusal, shouldAnnounceRefusal } from "@/lib/iam/announce-refusal"
import { DEFAULT_FARM_API_ORIGIN } from '@/lib/api/default-api-hosts'

export class ApiError extends Error {
  constructor(
    public status: number,
    public statusText: string,
    public data?: any
  ) {
    // Surface the REAL backend error (GlobalExceptionMiddleware / controllers
    // return { message } or a validation errors bag) instead of a generic
    // "API Error 400" red card. Falls back to the status when there's nothing
    // useful in the body.
    super(ApiError.buildMessage(status, statusText, data))
    this.name = 'ApiError'
  }

  private static buildMessage(status: number, statusText: string, data: any): string {
    let msg = ""
    if (typeof data === "string") {
      // Ignore HTML error pages — they're noise, not a message.
      msg = data.trim().startsWith("<") ? "" : data.trim()
    } else if (data && typeof data === "object") {
      const errs = (data as any).errors
      msg = String(
        (data as any).message ?? (data as any).Message ?? (data as any).title ??
        (data as any).error ??
        (Array.isArray(errs) ? errs.join(", ")
          : errs && typeof errs === "object" ? Object.values(errs).flat().join(", ")
          : "")
      ).trim()
    }
    return msg || `Request failed (${status}${statusText ? " " + statusText : ""})`
  }
}

class ApiClient {
  private client: AxiosInstance
  private token: string | null = null
  private refreshToken: string | null = null

  constructor(baseURL: string) {
    this.client = axios.create({
      baseURL,
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
      },
    })

    // Request interceptor
    this.client.interceptors.request.use(
      (config: InternalAxiosRequestConfig) => {
        if (this.token && config.headers) {
          config.headers.Authorization = `Bearer ${this.token}`
        }
        // Attach a friendly username header for audit logging if available
        if (typeof window !== 'undefined' && config.headers) {
          const username = localStorage.getItem('username') || localStorage.getItem('userName')
          if (username) {
            ;(config.headers as any)['username'] = username
            ;(config.headers as any)['X-Username'] = username
          }
        }
        return config
      },
      (error) => Promise.reject(error)
    )

    // Response interceptor with token refresh logic
    this.client.interceptors.response.use(
      (response) => response,
      async (error: AxiosError) => {
        const originalRequest = error.config as any

        // 403 = signed in but not allowed (page access). Never a logout; just
        // ask every usePermissions to re-read, so a page the owner unticked
        // disappears from the menus straight away.
        if (error.response?.status === 403 && typeof window !== "undefined") {
          window.dispatchEvent(new Event("iam:permissions-stale"))
          const m = (originalRequest?.method ?? "get").toLowerCase()
          if (shouldAnnounceRefusal(m, error.response.data)) announceRefusal(error.response.data)
        }

        // 401 / 403 with a session code: the same rules as every fetch
        // (lib/session). An expired token is renewed (one renewal for all tabs)
        // and the request resent; any other 401 resends reads only, so a write
        // is never replayed on a guess; an ended session shows the notice.
        if (typeof window !== "undefined" && (error.response?.status === 401 || error.response?.status === 403)) {
          const session = await import("@/lib/session/session-client")
          const core = await import("@/lib/session/session-core")
          const failure = core.classifyAuthResponse(error.response.status, error.response.data)
          if (failure?.kind === "company_access_ended") {
            session.notifyAccessChanged({ status: failure.status, farmId: failure.farmId, message: failure.message })
          } else if (error.response.status === 401 && !originalRequest?._retry && session.hasToken() && !session.isSessionEnded()) {
            if (failure?.kind === "session_ended") {
              session.notifySessionEnded(failure.reason, failure.message)
            } else {
              const renewed = await session.refreshTokens()
              if (!renewed.ok) {
                if (renewed.reason !== "network") session.notifySessionEnded(renewed.reason)
              } else if (core.mayRetryAfterRefresh(failure, originalRequest?.method ?? "get")) {
                originalRequest._retry = true
                const token = localStorage.getItem("auth_token")
                this.token = token
                originalRequest.headers.Authorization = `Bearer ${token}`
                return this.client(originalRequest)
              }
            }
          }
        }

        if (error.response) {
          // For 404 errors, provide a more helpful message
          if (error.response.status === 404) {
            throw new ApiError(
              error.response.status,
              error.response.statusText || 'Not Found',
              error.response.data || 'The requested endpoint was not found'
            )
          }
          throw new ApiError(
            error.response.status,
            error.response.statusText,
            error.response.data
          )
        }
        throw error
      }
    )
  }

  setTokens(token: string | null, refreshToken?: string | null) {
    this.token = token
    if (refreshToken !== undefined) {
      this.refreshToken = refreshToken
    }
  }

  setToken(token: string | null) {
    this.token = token
  }

  getToken(): string | null {
    return this.token
  }

  getRefreshToken(): string | null {
    return this.refreshToken
  }

  async get<T>(url: string, params?: any): Promise<T> {
    const response = await this.client.get<T>(url, { params })
    return response.data
  }

  async post<T>(url: string, data?: any): Promise<T> {
    const response = await this.client.post<T>(url, data)
    return response.data
  }

  async put<T>(url: string, data?: any): Promise<T> {
    const response = await this.client.put<T>(url, data)
    return response.data
  }

  async patch<T>(url: string, data?: any): Promise<T> {
    const response = await this.client.patch<T>(url, data)
    return response.data
  }

  async delete<T>(url: string): Promise<T> {
    const response = await this.client.delete<T>(url)
    return response.data
  }
}

// Singleton instance
function normalizeBaseUrl(raw?: string, fallback = DEFAULT_FARM_API_ORIGIN) {
  const val = raw || fallback
  if (val.startsWith('http://') || val.startsWith('https://')) return val
  return `https://${val}`
}

export const apiClient = new ApiClient(
  normalizeBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL, DEFAULT_FARM_API_ORIGIN)
)

// Initialize token from localStorage on client side
if (typeof window !== 'undefined') {
  const token = localStorage.getItem('auth_token')
  if (token) {
    apiClient.setToken(token)
  }
}
