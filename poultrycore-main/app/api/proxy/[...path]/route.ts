import { NextRequest, NextResponse } from 'next/server'
import {
  DEFAULT_FARM_API_HOST,
  DEFAULT_LOGIN_API_HOST,
  DEFAULT_LOGIN_API_ORIGIN,
} from '@/lib/api/default-api-hosts'

// Never cache — each request must hit the live backend
export const dynamic = 'force-dynamic'

// Proxy API route: browser calls same-origin /api/proxy/...; this handler forwards server-side (no browser CORS).

function normalizeBaseUrl(apiBase: string): string {
  const trimmed = apiBase.trim().replace(/\/+$/, '')
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }
  if (trimmed.includes('localhost')) {
    return `http://${trimmed}`
  }
  return `https://${trimmed}`
}

function getApiBaseUrl(pathSegments: string[]): string {
  const isAdminApi =
    pathSegments[0] === 'Admin' ||
    pathSegments[0] === 'Authentication' ||
    pathSegments[0] === 'Payments' ||
    pathSegments[0] === 'UserProfile' ||
    pathSegments[0] === 'Companies'

  // Login API: optional ADMIN_API_URL overrides (server-only). Otherwise same URL as the client:
  // NEXT_PUBLIC_LOGIN_API_URL or NEXT_PUBLIC_ADMIN_API_URL (no separate LOGIN_API_URL).
  // Defaults: Cloud Run URLs when env is unset (custom domains may lag or point at old revisions).
  // Override with ADMIN_API_URL / FARM_API_URL / NEXT_PUBLIC_* for other environments.
  const apiBase = isAdminApi
    ? process.env.ADMIN_API_URL ||
      process.env.NEXT_PUBLIC_LOGIN_API_URL ||
      process.env.NEXT_PUBLIC_ADMIN_API_URL ||
      DEFAULT_LOGIN_API_HOST
    : process.env.FARM_API_URL ||
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      DEFAULT_FARM_API_HOST

  return normalizeBaseUrl(apiBase)
}

/** If Login API env points at this same Next.js host:port, /api/Payments/* hits the web app and returns HTML 404. */
function isAdminProxyMisconfiguredAsSameOrigin(
  request: NextRequest,
  adminBaseUrl: string
): boolean {
  try {
    const upstream = new URL(adminBaseUrl)
    const inc = request.nextUrl
    const incPort = inc.port || (inc.protocol === 'https:' ? '443' : '80')
    const upPort = upstream.port || (upstream.protocol === 'https:' ? '443' : '80')
    return (
      upstream.hostname.toLowerCase() === inc.hostname.toLowerCase() &&
      upPort === incPort
    )
  } catch {
    return false
  }
}

/** Shown when the proxy gives up waiting on Login/Admin Cloud Run (cold start, DB hang). */
function loginAdminTimeoutHelp(apiBaseUrl: string): string {
  return (
    `Login flow: browser → this site’s /api/proxy/Authentication/* → forwards to:\n${apiBaseUrl}\n\n` +
    `Checks:\n` +
    `• Redeploy the frontend after code/env changes (Next must serve /api/proxy).\n` +
    `• On Render/hosting: set NEXT_PUBLIC_ADMIN_API_URL to your Login Cloud Run URL (full https://….run.app); optional ADMIN_API_URL if the server needs a different base.\n` +
    `• GCP → Cloud Run → Login service → Logs: fix startup if the container crashes (DB connection string, JWT, etc.).\n` +
    `• From your PC: curl -sI "${apiBaseUrl}/" — expect HTTP 200 or 404 from the app, not timeout.`
  )
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params
  return handleRequest(request, path, 'GET')
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params
  return handleRequest(request, path, 'POST')
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params
  return handleRequest(request, path, 'PUT')
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params
  return handleRequest(request, path, 'DELETE')
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params
  return handleRequest(request, path, 'PATCH')
}

async function handleRequest(
  request: NextRequest,
  pathSegments: string[],
  method: string
) {
  try {
    const apiBaseUrl = getApiBaseUrl(pathSegments)
    const isAdminPath =
      pathSegments[0] === 'Admin' ||
      pathSegments[0] === 'Authentication' ||
      pathSegments[0] === 'Payments' ||
      pathSegments[0] === 'UserProfile' ||
      pathSegments[0] === 'Companies'

    if (isAdminPath && isAdminProxyMisconfiguredAsSameOrigin(request, apiBaseUrl)) {
      return NextResponse.json(
        {
          success: false,
          message:
            `Login API URL is set to this same website. Set NEXT_PUBLIC_ADMIN_API_URL (or NEXT_PUBLIC_LOGIN_API_URL) and ADMIN_API_URL to your User Management API (e.g. ${DEFAULT_LOGIN_API_ORIGIN}), not the Next.js app URL. Payments routes live on the Login API only.`,
          errorCode: 'PROXY_ADMIN_SAME_ORIGIN',
        },
        { status: 502 }
      )
    }

    const path = pathSegments.join('/')
    
    // Get the full URL with query parameters
    const searchParams = request.nextUrl.searchParams.toString()
    const queryString = searchParams ? `?${searchParams}` : ''
    const targetUrl = `${apiBaseUrl}/api/${path}${queryString}`

    // Get headers from the incoming request (except problematic ones)
    const headers = new Headers()
    // Headers that should NOT be forwarded to backend
    const skipHeaders = [
      'host',
      'content-length',
      'expect',              // Node.js fetch doesn't support Expect header
      'connection',          // Don't forward connection-specific headers
      'transfer-encoding',   // Let fetch handle transfer encoding
      'upgrade',             // Don't forward upgrade headers
      'keep-alive',          // Don't forward keep-alive headers
      // x-forwarded-* describe the browser→Next hop, not Next→backend. Next's dev
      // server injects x-forwarded-proto: http (since :3000 is plain HTTP); the .NET
      // backend's UseForwardedHeaders + UseHttpsRedirection then 307-redirects to
      // HTTPS, we re-forward the same header, and it loops ("redirect count exceeded").
      'x-forwarded-proto',
      'x-forwarded-host',
      'x-forwarded-port',
      'x-forwarded-for',
    ]
    
    request.headers.forEach((value, key) => {
      // Skip headers that shouldn't be forwarded
      if (!skipHeaders.includes(key.toLowerCase())) {
        headers.set(key, value)
      }
    })

    // The browser's address, for the backends' sign-in rate limits and the
    // security history (x-forwarded-for itself is dropped above). The last
    // entry is the one our own front end added; earlier ones are client-supplied.
    // Always overwritten here, so a browser cannot choose its own value.
    const xff = request.headers.get('x-forwarded-for') || ''
    const clientIp = xff.split(',').map((v) => v.trim()).filter(Boolean).pop() || ''
    headers.delete('x-vc-client-ip')
    if (clientIp) headers.set('x-vc-client-ip', clientIp)

    // Prepare fetch options
    const fetchOptions: RequestInit = {
      method,
      headers,
    }

    // Add body for methods that support it. Binary / multipart bodies (e.g. the
    // PDF upload to /Email/Report) MUST be forwarded as raw bytes — reading them
    // with request.text() decodes the bytes as UTF-8, corrupting the file and
    // the multipart boundary (and changing the byte length). Only textual bodies
    // (JSON etc.) go through the text() path so the existing JSON logging stays.
    if (['POST', 'PUT', 'PATCH'].includes(method)) {
      const reqContentType = (request.headers.get('content-type') || '').toLowerCase()
      const isTextual =
        reqContentType === '' ||
        reqContentType.includes('application/json') ||
        reqContentType.includes('text/') ||
        reqContentType.includes('application/x-www-form-urlencoded')

      if (isTextual) {
        const body = await request.text()
        if (body) {
          fetchOptions.body = body
          // Log request body for debugging (limit to first 2000 chars to avoid huge logs)
          // Never log credentials: sign-in, password, recovery and token bodies
          // are summarised, and secret-looking fields are masked everywhere.
          try {
            const bodyPreview = redactForLog(body)
            console.log('[Proxy API] Request body:', bodyPreview.length > 2000 ? bodyPreview.substring(0, 2000) + '...' : bodyPreview)
          } catch (e) {
            console.log('[Proxy API] Could not log request body:', e)
          }
        } else {
          console.log('[Proxy API] No request body found')
        }
      } else {
        // Multipart / binary: forward the raw bytes unchanged.
        const buf = await request.arrayBuffer()
        if (buf.byteLength) {
          fetchOptions.body = Buffer.from(buf)
          console.log(`[Proxy API] Forwarding binary body (${buf.byteLength} bytes, ${reqContentType})`)
        } else {
          console.log('[Proxy API] No request body found')
        }
      }
    }

    // Forward the request to the backend API
    console.log(
      `[Proxy API] ${isAdminPath ? 'Login/Admin' : 'Farm'} API → ${method} ${targetUrl}`
    )
    // Deliberately NOT logged: the forwarded header set carries the Authorization
    // bearer token and the browser's cookies. Dumping it puts live credentials in the
    // dev terminal and in Cloud Run logs, where anyone with log access can replay them.

    // Login/Admin: allow longer (Cloud Run cold start + SQL). Farm: keep shorter.
    const upstreamTimeoutMs = isAdminPath ? 75_000 : 30_000
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), upstreamTimeoutMs)

    let response: Response
    try {
      response = await fetch(targetUrl, {
        ...fetchOptions,
        signal: controller.signal,
      })
    } catch (fetchErr: any) {
      if (fetchErr?.name === 'AbortError') {
        console.error('[Proxy API] Upstream fetch aborted (timeout)', {
          targetUrl,
          upstreamTimeoutMs,
        })
        const msg = isAdminPath
          ? `Login API did not respond in time (${upstreamTimeoutMs / 1000}s).\n\n${loginAdminTimeoutHelp(apiBaseUrl)}`
          : `Farm API did not respond in time (${upstreamTimeoutMs / 1000}s). Check Cloud Run Farm logs and ConnectionStrings__PoultryConn.`
        return NextResponse.json(
          {
            success: false,
            message: msg,
            errorType: 'AbortError',
            errorCode: 'PROXY_UPSTREAM_TIMEOUT',
          },
          { status: 504 }
        )
      }
      throw fetchErr
    } finally {
      clearTimeout(timeoutId)
    }
    
    console.log('[Proxy API] Response status:', response.status, response.statusText)
    // Response headers are not logged either - upstream may set-cookie.

    // Handle 204 No Content - no body to read
    if (response.status === 204) {
      return new NextResponse(null, {
        status: 204,
        statusText: response.statusText,
      })
    }

    // Get response body for other status codes
    const contentType = response.headers.get('content-type') || ''
    let body: any
    
    try {
      // Try to read response as text first (safer than assuming JSON)
      const textBody = await response.text()
      
      if (textBody && textBody.trim()) {
        // We have a body, parse it appropriately
        if (contentType.includes('application/json') || contentType.includes('text/json')) {
          try {
            body = JSON.parse(textBody)
          } catch (e) {
            // If JSON parsing fails, use the text
            console.warn('[Proxy API] Failed to parse JSON, using text:', e)
            body = { message: textBody, raw: textBody }
          }
        } else {
          // Try to parse as JSON if it looks like JSON
          if (textBody.trim().startsWith('{') || textBody.trim().startsWith('[')) {
            try {
              body = JSON.parse(textBody)
            } catch {
              body = { message: textBody, raw: textBody }
            }
          } else {
            body = { message: textBody, raw: textBody }
          }
        }
      } else {
        // Empty body - return empty object
        body = {}
      }
      
      // Log error responses for debugging
      if (response.status >= 400) {
        console.error('[Proxy API] Error response body:', JSON.stringify(body, null, 2))
        console.error('[Proxy API] Error response status:', response.status, response.statusText)
        console.error('[Proxy API] Target URL that failed:', targetUrl)
        console.error('[Proxy API] Upstream Content-Type was:', contentType || '(none)')
      }
    } catch (error) {
      console.error('[Proxy API] Error reading response body:', error)
      body = { error: 'Failed to read response body', details: error instanceof Error ? error.message : String(error) }
    }

    // Upstream returned HTML (e.g. Next/Vercel "Page not found") — replace with JSON so clients never show raw markup
    const textForHtmlCheck =
      body &&
      typeof body === 'object' &&
      (typeof (body as { message?: string }).message === 'string'
        ? (body as { message: string }).message
        : typeof (body as { raw?: string }).raw === 'string'
          ? (body as { raw: string }).raw
          : '')
    if (response.status >= 400 && textForHtmlCheck && /<\s*html[\s>]/i.test(textForHtmlCheck)) {
      let upstreamHost = ''
      try {
        upstreamHost = new URL(targetUrl).hostname
      } catch {
        /* ignore */
      }
      const apiPath = `/api/${path}`
      body = {
        success: false,
        message: isAdminPath
          ? `Login API host "${upstreamHost}" returned an HTML page (HTTP ${response.status}) for ${apiPath}, not JSON. Fix: set NEXT_PUBLIC_ADMIN_API_URL and ADMIN_API_URL on this Next.js service to that Login API hostname — not your marketing/Next site. Then redeploy User.Management.API so ${apiPath} exists (e.g. open https://${upstreamHost}${apiPath} and confirm JSON).`
          : `Farm API host "${upstreamHost}" returned an HTML page (HTTP ${response.status}) for ${apiPath}, not JSON. Check FARM_API_URL / NEXT_PUBLIC_API_BASE_URL and the Farm API deployment.`,
        errorCode: 'UPSTREAM_HTML_RESPONSE',
        upstreamHost,
        upstreamStatus: response.status,
        attemptedPath: apiPath,
      }
    }

    // NextResponse.json sets application/json; never forward upstream Content-Type (ASP.NET 500 HTML would break the client)
    const nextResponse = NextResponse.json(body, {
      status: response.status,
      statusText: response.statusText,
    })

    const skipResponseHeaders = [
      'content-encoding',
      'content-length',
      'transfer-encoding',
      'content-type', // critical: upstream text/html was overwriting application/json
    ]

    response.headers.forEach((value, key) => {
      if (!skipResponseHeaders.includes(key.toLowerCase())) {
        nextResponse.headers.set(key, value)
      }
    })

    nextResponse.headers.set('Content-Type', 'application/json; charset=utf-8')

    return nextResponse
  } catch (error: any) {
    console.error('[Proxy API] Error forwarding request:', error)
    console.error('[Proxy API] Error name:', error?.name)
    console.error('[Proxy API] Error cause:', error?.cause)
    console.error('[Proxy API] Full error:', JSON.stringify(error, Object.getOwnPropertyNames(error), 2))
    
    // Provide more detailed error information
    const errorMessage = error?.cause?.message || error?.message || 'Failed to forward request to backend API'
    const errorDetails = {
      success: false,
      message: errorMessage,
      errorType: error?.name || 'Unknown',
      errorCode: error?.cause?.code || error?.code || null,
    }
    
    return NextResponse.json(errorDetails, { status: 500 })
  }
}

const SECRET_KEY = /pass(word)?|token|secret|otp|code|pin|credential/i

/** A loggable copy of a request body with every secret-looking field masked. */
function redactForLog(body: string): string {
  try {
    const mask = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(mask)
      if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {}
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          out[k] = SECRET_KEY.test(k) && !/^(farm|org|loan|sale|item|product|currency|country)code$/i.test(k) ? '[redacted]' : mask(val)
        }
        return out
      }
      return v
    }
    return JSON.stringify(mask(JSON.parse(body)))
  } catch {
    // Not JSON: say how big it was, never what it said.
    return `[${body.length} bytes, not JSON]`
  }
}
