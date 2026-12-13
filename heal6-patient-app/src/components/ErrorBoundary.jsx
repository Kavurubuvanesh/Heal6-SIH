import React from 'react'

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'An unexpected display error occurred.'
    }
  }

  componentDidCatch(error, info) {
    console.error('[Heal6 Patient Web ErrorBoundary]', error, info)
    try {
      if (typeof window !== 'undefined' && typeof window.__HEAL6_REPORT_ERROR__ === 'function') {
        window.__HEAL6_REPORT_ERROR__(error, { componentStack: info?.componentStack, surface: 'patient_web' })
      }
    } catch {
      // Never throw inside error boundary
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6 font-sans">
          <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-slate-200 p-8 text-center space-y-4">
            <h2 className="text-xl font-extrabold text-slate-900">Something went wrong</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {this.state.message} Your saved screening data and access code remain safe.
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' })
                window.location.reload()
              }}
              className="w-full py-3 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-bold cursor-pointer"
            >
              Reload Heal6 Patient Portal
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
