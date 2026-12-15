/**
 * Heal6 Authenticated Real-Time Streaming Client
 * Full-duplex WebSocket with exponential backoff reconnection, SSE fallback,
 * clinician JWT token authentication, and clean disconnect on sign-out.
 */

import { API_BASE_URL, getAuthToken, notifyAuthExpired } from './api'

const resolveStreamEndpoints = () => {
  const envUrl = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
  const envHost = (import.meta.env.VITE_API_HOST ?? '').trim()

  // 1. Explicit full API URL configured for hosted cloud deployment (e.g. https://api.heal6.yourdomain.com)
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    try {
      const u = new URL(envUrl)
      const wsProto = u.protocol === 'https:' ? 'wss:' : 'ws:'
      return {
        wsBase: `${wsProto}//${u.host}/api/v1/stream/ws/triage`,
        sseBase: `${u.protocol}//${u.host}/api/v1/stream/events/triage`,
      }
    } catch {
      // fall through
    }
  }

  // 2. Explicit VITE_API_HOST override
  if (envHost) {
    const secure = typeof window !== 'undefined' && window.location.protocol === 'https:'
    return {
      wsBase: `${secure ? 'wss:' : 'ws:'}//${envHost}/api/v1/stream/ws/triage`,
      sseBase: `${secure ? 'https:' : 'http:'}//${envHost}/api/v1/stream/events/triage`,
    }
  }

  if (typeof window !== 'undefined' && window.location?.host) {
    const { protocol, hostname, host } = window.location
    const wsProto = protocol === 'https:' ? 'wss:' : 'ws:'
    // 3. Production builds (including Docker Compose Nginx on :5173 or cloud proxies): ALWAYS use same-origin
    if (!import.meta.env.DEV) {
      return {
        wsBase: `${wsProto}//${host}/api/v1/stream/ws/triage`,
        sseBase: `${protocol}//${host}/api/v1/stream/events/triage`,
      }
    }
    // 4. Local Vite dev server -> target backend :8000
    const devHost = hostname === 'localhost' ? '127.0.0.1' : hostname
    return {
      wsBase: `${wsProto}//${devHost}:8000/api/v1/stream/ws/triage`,
      sseBase: `${protocol}//${devHost}:8000/api/v1/stream/events/triage`,
    }
  }

  return {
    wsBase: 'ws://127.0.0.1:8000/api/v1/stream/ws/triage',
    sseBase: 'http://127.0.0.1:8000/api/v1/stream/events/triage',
  }
}

const { wsBase: WS_BASE_URL, sseBase: SSE_BASE_URL } = resolveStreamEndpoints()

class TriageStreamClient {
  constructor() {
    this.ws = null
    this.sse = null
    this.protocol = 'DISCONNECTED'
    this.isConnected = false
    this.latencyMs = 0
    this.reconnectAttempts = 0
    this.maxReconnectDelay = 10000
    this.pingInterval = null
    this.pongTimeout = null
    this.reconnectTimer = null
    this.lastPingTime = 0
    this.sseAttempts = 0
    this.manuallyDisconnected = false

    this.hasConnectedOnce = false
    this.listeners = {
      intake: [],
      critical: [],
      verified: [],
      reverify: [],
      referral: [],
      appointment: [],
      appointmentUpdated: [],
      archived: [],
      reconnected: [],
      status: []
    }
  }

  connect() {
    const token = getAuthToken()
    if (!token) {
      this.disconnect()
      return
    }
    this.manuallyDisconnected = false
    this.reconnectAttempts = 0
    this.initWebSocket()
  }

  async fetchStreamTicket(token) {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/stream/ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      })
      if (res.status === 401 || res.status === 403) {
        notifyAuthExpired('Your clinical session expired. Please sign in again to resume real-time triage alerts.')
        this.manuallyDisconnected = true
        return { ticket: null, authExpired: true }
      }
      if (!res.ok) return { ticket: null, authExpired: false }
      const data = await res.json().catch(() => null)
      return { ticket: data?.ticket || null, authExpired: false }
    } catch {
      return { ticket: null, authExpired: false }
    }
  }

  async initWebSocket() {
    if (this.manuallyDisconnected) return
    const token = getAuthToken()
    if (!token) {
      this.disconnect()
      return
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return
    }

    try {
      const { ticket, authExpired } = await this.fetchStreamTicket(token)
      if (this.manuallyDisconnected || authExpired) return
      // Never leak long-lived 24h JWT into URL query strings — retry cleanly if short-lived ticket endpoint is temporarily unreachable
      if (!ticket) {
        this.scheduleReconnect()
        return
      }
      const wsUrl = `${WS_BASE_URL}?ticket=${encodeURIComponent(ticket)}`
      this.ws = new WebSocket(wsUrl)

      this.ws.onopen = () => {
        if (this.sse) {
          this.sse.close()
          this.sse = null
        }
        const wasReconnect = this.hasConnectedOnce
        this.hasConnectedOnce = true
        this.isConnected = true
        this.protocol = 'WS'
        this.reconnectAttempts = 0
        this.notifyStatus()
        this.startHeartbeat()
        if (wasReconnect) {
          this.listeners.reconnected.forEach((fn) => fn())
        }
        console.log('⚡ [Heal6 WS] Authenticated triage stream connected via WebSocket.')
      }

      this.ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data)
          this.handleIncomingMessage(payload)
        } catch (e) {
          console.warn('[Heal6 WS] Failed to parse event payload:', e)
        }
      }

      this.ws.onclose = (ev) => {
        this.cleanupHeartbeat()
        this.isConnected = false
        this.protocol = 'DISCONNECTED'
        this.notifyStatus()
        if (ev?.code === 4401) {
          notifyAuthExpired('Your clinical session expired. Please sign in again.')
          this.manuallyDisconnected = true
          return
        }
        if (this.manuallyDisconnected) {
          return
        }
        this.scheduleReconnect()
      }

      this.ws.onerror = () => {
        this.ws?.close()
      }
    } catch {
      this.initSSE()
    }
  }

  async initSSE() {
    if (this.manuallyDisconnected) return
    const token = getAuthToken()
    if (!token) return
    if (this.sse) this.sse.close()

    try {
      const { ticket, authExpired } = await this.fetchStreamTicket(token)
      if (this.manuallyDisconnected || authExpired) return
      if (!ticket) {
        this.reconnectTimer = setTimeout(() => this.initWebSocket(), 4000)
        return
      }
      const sseUrl = `${SSE_BASE_URL}?ticket=${encodeURIComponent(ticket)}`
      this.sse = new EventSource(sseUrl)

      this.sse.onopen = () => {
        const wasReconnect = this.hasConnectedOnce
        this.hasConnectedOnce = true
        this.isConnected = true
        this.protocol = 'SSE'
        this.sseAttempts = 0
        this.notifyStatus()
        if (wasReconnect) {
          this.listeners.reconnected.forEach((fn) => fn())
        }
        console.log('📡 [Heal6 SSE] Authenticated triage stream connected via SSE.')
      }

      this.sse.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data)
          this.handleIncomingMessage(payload)
        } catch {
          // Heartbeats/comments ignored
        }
      }

      this.sse.onerror = () => {
        this.isConnected = false
        this.protocol = 'DISCONNECTED'
        this.notifyStatus()
        if (this.sse) {
          this.sse.close()
          this.sse = null
        }
        if (this.manuallyDisconnected || !getAuthToken()) return
        this.reconnectAttempts = 0
        this.sseAttempts += 1
        const delayMs = Math.min(30000, 3000 * Math.pow(2, Math.min(4, this.sseAttempts - 1)))
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
        this.reconnectTimer = setTimeout(() => this.initWebSocket(), delayMs)
      }
    } catch (e) {
      console.error('[Heal6 SSE] Failed to initialize SSE fallback:', e)
    }
  }

  handleIncomingMessage(payload) {
    const { type, data } = payload

    if (type === 'PONG') {
      if (this.pongTimeout) {
        clearTimeout(this.pongTimeout)
        this.pongTimeout = null
      }
      if (this.lastPingTime > 0) {
        this.latencyMs = Math.max(1, Math.round(performance.now() - this.lastPingTime))
        this.notifyStatus()
      }
      return
    }

    if (type === 'PATIENT_INTAKE_PROCESSED') {
      this.listeners.intake.forEach(fn => fn(data))
    } else if (type === 'CRITICAL_TRIAGE_ALERT') {
      this.listeners.critical.forEach(fn => fn(data))
    } else if (type === 'PATIENT_VERIFIED') {
      this.listeners.verified.forEach(fn => fn(data))
    } else if (type === 'REVERIFY_REQUESTED') {
      this.listeners.reverify.forEach(fn => fn(data))
    } else if (type === 'VASCULAR_REFERRAL_DISPATCHED') {
      this.listeners.referral.forEach(fn => fn(data))
    } else if (type === 'APPOINTMENT_REQUESTED') {
      this.listeners.appointment.forEach(fn => fn(data))
    } else if (type === 'APPOINTMENT_UPDATED') {
      this.listeners.appointmentUpdated.forEach(fn => fn(data))
    } else if (type === 'PATIENT_ARCHIVED') {
      this.listeners.archived.forEach(fn => fn(data))
    }
  }

  startHeartbeat() {
    this.cleanupHeartbeat()
    this.pingInterval = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.lastPingTime = performance.now()
        this.ws.send(JSON.stringify({ type: 'PING', timestamp: Date.now() }))
        if (this.pongTimeout) clearTimeout(this.pongTimeout)
        this.pongTimeout = setTimeout(() => {
          console.warn('[Heal6 WS] Heartbeat PONG timeout — closing dead socket to reconnect.')
          this.ws?.close()
        }, 10000)
      }
    }, 15000)
  }

  cleanupHeartbeat() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval)
      this.pingInterval = null
    }
    if (this.pongTimeout) {
      clearTimeout(this.pongTimeout)
      this.pongTimeout = null
    }
  }

  scheduleReconnect() {
    if (this.manuallyDisconnected || !getAuthToken()) return
    this.reconnectAttempts++
    if (this.reconnectAttempts > 3) {
      this.initSSE()
      return
    }

    const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), this.maxReconnectDelay)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.initWebSocket()
    }, delay)
  }

  notifyStatus() {
    this.listeners.status.forEach(fn => fn({
      isConnected: this.isConnected,
      protocol: this.protocol,
      latencyMs: this.latencyMs
    }))
  }

  on(event, callback) {
    if (this.listeners[event]) {
      this.listeners[event].push(callback)
    }
    return () => {
      if (this.listeners[event]) {
        this.listeners[event] = this.listeners[event].filter(fn => fn !== callback)
      }
    }
  }

  disconnect() {
    this.manuallyDisconnected = true
    this.cleanupHeartbeat()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
    if (this.sse) {
      this.sse.close()
      this.sse = null
    }
    this.isConnected = false
    this.protocol = 'DISCONNECTED'
    this.notifyStatus()
  }
}

export const triageStream = new TriageStreamClient()
