/**
 * Lightweight, Zero-Dependency Clinical Frontend Error Reporter
 * - Hooks `window.__HEAL6_REPORT_ERROR__` (called by ClinicalErrorBoundary)
 * - Captures unhandled global runtime errors / promise rejections without logging PHI
 * - If SENTRY_DSN is configured (via runtime-config.js or VITE_SENTRY_DSN), posts a
 *   Sentry envelope payload asynchronously.
 */

let _initialized = false

function parseSentryDsn(dsn) {
  try {
    const u = new URL(String(dsn || '').trim())
    const pubKey = u.username
    const projectId = u.pathname.replace(/^\/+/, '').split('/')[0]
    if (!pubKey || !projectId) return null
    const base = `${u.protocol}//${u.host}`
    return {
      envelopeUrl: `${base}/api/${projectId}/envelope/?sentry_key=${encodeURIComponent(pubKey)}&sentry_version=7`,
      dsn: String(dsn).trim()
    }
  } catch {
    return null
  }
}

export function reportClientError(error, context = {}) {
  const runtimeDsn =
    (typeof window !== 'undefined' && window.__HEAL6_CONFIG__?.sentryDsn) ||
    import.meta.env.VITE_SENTRY_DSN ||
    ''
  const name = error?.name || 'Error'
  const message = String(error?.message || error || 'Unknown frontend error').slice(0, 300)
  const stack = String(error?.stack || '').slice(0, 1500)

  if (import.meta.env.DEV) {
    console.warn('[Heal6 Telemetry]', { name, message, surface: context?.surface || 'doctor_portal' })
  }

  const parsed = parseSentryDsn(runtimeDsn)
  if (!parsed || typeof fetch !== 'function') return

  try {
    const eventId = (crypto?.randomUUID?.() || `${Date.now()}${Math.random()}`).replace(/-/g, '').slice(0, 32)
    const header = JSON.stringify({ event_id: eventId, dsn: parsed.dsn, sent_at: new Date().toISOString() })
    const itemHeader = JSON.stringify({ type: 'event' })
    const body = JSON.stringify({
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: 'javascript',
      level: 'error',
      environment: import.meta.env.MODE || 'production',
      tags: { surface: context?.surface || 'doctor_portal' },
      exception: {
        values: [{ type: name, value: message }]
      },
      extra: {
        stackPreview: stack.slice(0, 600),
        path: typeof window !== 'undefined' ? window.location.pathname : ''
      }
    })
    const envelope = `${header}\n${itemHeader}\n${body}`
    fetch(parsed.envelopeUrl, {
      method: 'POST',
      body: envelope,
      keepalive: true
    }).catch(() => {})
  } catch {
    // Never cascade inside error reporter
  }
}

export function initErrorReporting() {
  if (_initialized || typeof window === 'undefined') return
  _initialized = true
  window.__HEAL6_REPORT_ERROR__ = reportClientError

  window.addEventListener('error', (event) => {
    reportClientError(event.error || new Error(event.message || 'Unhandled window error'), {
      surface: 'doctor_portal_window'
    })
  })

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason instanceof Error ? event.reason : new Error(String(event.reason || 'Unhandled promise rejection'))
    reportClientError(reason, { surface: 'doctor_portal_promise' })
  })
}
