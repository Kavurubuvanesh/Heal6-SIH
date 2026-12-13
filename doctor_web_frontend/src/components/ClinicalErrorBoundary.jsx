import React from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'

export default class ClinicalErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, errorMessage: '' }
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.'
    }
  }

  componentDidCatch(error, info) {
    console.error('[Heal6 Workstation ErrorBoundary]', error, info)
    try {
      if (typeof window !== 'undefined' && typeof window.__HEAL6_REPORT_ERROR__ === 'function') {
        window.__HEAL6_REPORT_ERROR__(error, { componentStack: info?.componentStack, surface: 'doctor_portal' })
      }
    } catch {
      // Never throw inside error boundary
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' })
    if (this.props.onReset) this.props.onReset()
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 max-w-2xl mx-auto my-12">
          <div className="rounded-3xl bg-white dark:bg-[#141c17] border border-rose-200 dark:border-rose-900/60 p-8 shadow-lg text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Workstation Panel Encountered a Display Error
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Your clinical session and saved patient data are unaffected. Reset the view below to continue.
            </p>
            <button
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#12464e] hover:bg-[#0e3940] text-white text-xs font-bold cursor-pointer transition-all"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Return to Master Triage Queue</span>
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
