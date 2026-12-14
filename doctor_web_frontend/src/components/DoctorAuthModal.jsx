import React, { useState } from 'react'
import {
  Mail,
  Eye,
  EyeOff,
  ArrowRight,
  Loader2,
  AlertCircle,
  KeyRound,
  UserPlus,
  User,
  BadgeCheck,
  ShieldCheck
} from 'lucide-react'
import Heal6Logo from './Heal6Logo'
import { loginDoctor, registerDoctor, requestDoctorPasswordReset, confirmDoctorPasswordReset } from '../services/api'

export default function DoctorAuthModal({ isOpen, onClose, onLoginSuccess, noticeMessage = '' }) {
  const [authMode, setAuthMode] = useState('signin')

  // Forgot-password state
  const [resetEmail, setResetEmail] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [resetNewPass, setResetNewPass] = useState('')
  const [resetConfirmPass, setResetConfirmPass] = useState('')
  const [resetStep, setResetStep] = useState('request')
  const [resetLoading, setResetLoading] = useState(false)
  const [resetError, setResetError] = useState('')
  const [resetBanner, setResetBanner] = useState('')

  // Sign In state (never pre-fill credentials in client code)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  // Sign Up state (invite-code gated clinician registration)
  const [signupName, setSignupName] = useState('')
  const [signupEmail, setSignupEmail] = useState('')
  const [signupDepartment, setSignupDepartment] = useState('Endocrinology & Diabetic Foot Unit')
  const [signupFacility, setSignupFacility] = useState('Heal6 Podiatric & Limb Preservation Center')
  const [signupLicense, setSignupLicense] = useState('')
  const [signupInviteCode, setSignupInviteCode] = useState('')
  const [signupPassword, setSignupPassword] = useState('')
  const [signupConfirmPassword, setSignupConfirmPassword] = useState('')
  const [showSignupPassword, setShowSignupPassword] = useState(false)
  const [showSignupConfirm, setShowSignupConfirm] = useState(false)
  const [signupLoading, setSignupLoading] = useState(false)
  const [signupError, setSignupError] = useState('')

  if (!isOpen) return null

  const switchMode = (mode) => {
    setAuthMode(mode)
    setErrorMessage('')
    setSignupError('')
    setResetError('')
    setResetBanner('')
  }

  const handleRequestReset = async (e) => {
    e.preventDefault()
    setResetError('')
    setResetBanner('')
    if (!resetEmail.trim() || !resetEmail.includes('@')) {
      setResetError('Please enter your registered clinician email address.')
      return
    }
    setResetLoading(true)
    try {
      const res = await requestDoctorPasswordReset(resetEmail.trim())
      if (res.success) {
        const d = res.data || {}
        const devHint = d.devResetCode ? ` (Local dev reset code: ${d.devResetCode})` : ''
        setResetBanner((d.message || 'Verification code sent if the clinician account exists.') + devHint)
        setResetStep('confirm')
      } else {
        setResetError(res.error || 'Could not initiate password reset.')
      }
    } finally {
      setResetLoading(false)
    }
  }

  const handleConfirmReset = async (e) => {
    e.preventDefault()
    setResetError('')
    if (!resetCode.trim() || resetCode.trim().length < 6) {
      setResetError('Enter the 6-digit verification code sent to your email.')
      return
    }
    if (resetNewPass.length < 8) {
      setResetError('Clinician password must be at least 8 characters.')
      return
    }
    if (resetNewPass !== resetConfirmPass) {
      setResetError('Passwords do not match.')
      return
    }
    setResetLoading(true)
    try {
      const res = await confirmDoctorPasswordReset(resetEmail.trim(), resetCode.trim(), resetNewPass)
      if (res.success) {
        setEmail(resetEmail.trim())
        setPassword('')
        setResetCode('')
        setResetNewPass('')
        setResetConfirmPass('')
        setResetStep('request')
        setAuthMode('signin')
        setResetBanner('Password updated successfully. Please sign in with your new password.')
      } else {
        setResetError(res.error || 'Invalid or expired verification code.')
      }
    } finally {
      setResetLoading(false)
    }
  }

  const handleSignIn = async (e) => {
    e.preventDefault()
    setErrorMessage('')

    if (!email.trim() || !password) {
      setErrorMessage('Please enter both your clinical email and password.')
      return
    }

    setIsLoading(true)
    try {
      const res = await loginDoctor({
        email: email.trim(),
        password
      })
      setIsLoading(false)

      if (res.success && res.data && res.data.doctor) {
        setPassword('')
        onLoginSuccess(res.data.doctor)
      } else {
        setErrorMessage(res.error || 'Authentication failed. Please verify your staff credentials.')
      }
    } catch (err) {
      setIsLoading(false)
      setErrorMessage(err.message || 'Authentication error. Please try again.')
    }
  }

  const handleSignUp = async (e) => {
    e.preventDefault()
    setSignupError('')

    if (!signupName.trim()) {
      setSignupError('Please enter your full name.')
      return
    }
    if (!signupEmail.trim() || !signupEmail.includes('@')) {
      setSignupError('Please enter a valid clinical email address.')
      return
    }
    if (signupLicense.trim().length < 5) {
      setSignupError('Please enter a valid Medical License / Registration number.')
      return
    }
    if (!signupInviteCode.trim()) {
      setSignupError('A clinic administrator invitation code is required to register.')
      return
    }
    if (signupPassword.length < 8) {
      setSignupError('Password must be at least 8 characters.')
      return
    }
    if (signupPassword !== signupConfirmPassword) {
      setSignupError('Passwords do not match.')
      return
    }

    setSignupLoading(true)
    try {
      const res = await registerDoctor({
        name: signupName.trim(),
        email: signupEmail.trim(),
        password: signupPassword,
        department: signupDepartment.trim() || 'Endocrinology & Diabetic Foot Unit',
        facility: signupFacility.trim() || 'Heal6 Podiatric & Limb Preservation Center',
        license: signupLicense.trim(),
        inviteCode: signupInviteCode.trim()
      })
      setSignupLoading(false)

      if (res.success && res.data?.doctor) {
        setSignupPassword('')
        setSignupConfirmPassword('')
        onLoginSuccess(res.data.doctor)
      } else {
        setSignupError(res.error || 'Registration rejected. Verify your clinic invite code and details.')
      }
    } catch (err) {
      setSignupLoading(false)
      setSignupError(err.message || 'Registration failed. Please try again.')
    }
  }

  const inputClass =
    'w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 text-xs font-semibold focus:outline-hidden focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 transition-all'

  const inputWithToggleClass =
    'w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 text-xs font-semibold focus:outline-hidden focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 transition-all'

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
      <div className="bg-white dark:bg-[#0c1524] backdrop-blur-xl rounded-3xl max-w-md w-full border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-visible flex flex-col my-8 relative">

        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer z-10"
        >
          ✕
        </button>

        <div className="pt-6 pb-2 px-8 text-center flex flex-col items-center">
          <Heal6Logo size="large" className="my-0.5" />
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
            {authMode === 'signin'
              ? 'Enter your verified clinical credentials to access patient telemetry'
              : 'Clinician onboarding requires a clinic invite code & medical license'}
          </p>
        </div>

        <div className="px-8 pt-2 pb-1">
          <div className="flex bg-slate-100 dark:bg-slate-800/80 rounded-xl p-1 gap-1">
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                authMode === 'signin'
                  ? 'bg-white dark:bg-slate-700 text-[#0d9488] shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                authMode === 'signup'
                  ? 'bg-white dark:bg-slate-700 text-[#0d9488] shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Register
            </button>
          </div>
        </div>

        {authMode === 'signin' && (
          <form onSubmit={handleSignIn} className="p-8 pt-4 space-y-4">
            {resetBanner && authMode === 'signin' && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{resetBanner}</span>
              </div>
            )}
            {noticeMessage && !errorMessage && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{noticeMessage}</span>
              </div>
            )}
            {errorMessage && (
              <div className="p-3 rounded-xl bg-[#fff1f2] dark:bg-rose-950/50 border border-[#f43f5e]/40 text-[#f43f5e] dark:text-rose-400 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{typeof errorMessage === 'string' ? errorMessage : 'Authentication failed.'}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Hospital Email / Clinician ID
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="clinician@hospital.org"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Medical Portal Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setResetEmail(email.trim())
                    setResetStep('request')
                    switchMode('reset')
                  }}
                  className="text-[11px] font-bold text-[#0d9488] hover:underline cursor-pointer"
                >
                  Forgot Password?
                </button>
              </div>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className={inputWithToggleClass}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full mt-3 py-3.5 px-6 rounded-2xl bg-gradient-to-r from-[#0d9488] via-[#0f766e] to-[#0284c7] hover:from-[#0f766e] hover:to-[#0369a1] text-white font-bold text-xs tracking-wide shadow-lg shadow-teal-700/25 transition-all hover:scale-[1.02] active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-75 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Authenticating...</span>
                </>
              ) : (
                <>
                  <span>Sign In to Clinical Workstation</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {authMode === 'reset' && (
          <form onSubmit={resetStep === 'request' ? handleRequestReset : handleConfirmReset} className="p-8 pt-4 space-y-4">
            {resetError && (
              <div className="p-3 rounded-xl bg-[#fff1f2] dark:bg-rose-950/50 border border-[#f43f5e]/40 text-[#f43f5e] dark:text-rose-400 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{resetError}</span>
              </div>
            )}
            {resetBanner && (
              <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-950/50 border border-teal-300 dark:border-teal-700 text-teal-800 dark:text-teal-300 text-xs font-semibold">
                {resetBanner}
              </div>
            )}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Registered Clinician Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  disabled={resetStep === 'confirm'}
                  placeholder="clinician@hospital.org"
                  className={inputClass}
                />
              </div>
            </div>
            {resetStep === 'confirm' && (
              <>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    6-Digit Verification Code
                  </label>
                  <input
                    type="text"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="Enter 6-digit code"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-mono font-bold tracking-widest"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    New Password (Min. 8 characters)
                  </label>
                  <input
                    type="password"
                    required
                    value={resetNewPass}
                    onChange={(e) => setResetNewPass(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Confirm New Password
                  </label>
                  <input
                    type="password"
                    required
                    value={resetConfirmPass}
                    onChange={(e) => setResetConfirmPass(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-semibold"
                  />
                </div>
              </>
            )}
            <button
              type="submit"
              disabled={resetLoading}
              className="w-full py-3.5 px-6 rounded-2xl bg-gradient-to-r from-[#0d9488] via-[#0f766e] to-[#0284c7] text-white font-bold text-xs shadow-lg flex items-center justify-center gap-2 disabled:opacity-75 cursor-pointer"
            >
              {resetLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{resetStep === 'request' ? 'Sending Code...' : 'Updating Password...'}</span>
                </>
              ) : (
                <span>{resetStep === 'request' ? 'Send Verification Code' : 'Confirm Password Reset'}</span>
              )}
            </button>
            <div className="text-center">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="text-xs font-bold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 cursor-pointer"
              >
                ← Back to Sign In
              </button>
            </div>
          </form>
        )}

        {authMode === 'signup' && (
          <form onSubmit={handleSignUp} className="p-8 pt-4 space-y-3.5">
            {signupError && (
              <div className="p-3 rounded-xl bg-[#fff1f2] dark:bg-rose-950/50 border border-[#f43f5e]/40 text-[#f43f5e] dark:text-rose-400 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{signupError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Full Name
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  required
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  placeholder="Dr. Jane Smith"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Hospital Email / Clinician ID
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  value={signupEmail}
                  onChange={(e) => setSignupEmail(e.target.value)}
                  placeholder="doctor@hospital.org"
                  className={inputClass}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Department / Specialty
                </label>
                <input
                  type="text"
                  value={signupDepartment}
                  onChange={(e) => setSignupDepartment(e.target.value)}
                  placeholder="Endocrinology & DFU Unit"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 text-xs font-semibold focus:outline-hidden focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 transition-all"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Hospital / Clinic Facility
                </label>
                <input
                  type="text"
                  value={signupFacility}
                  onChange={(e) => setSignupFacility(e.target.value)}
                  placeholder="Clinic or Hospital Name"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 text-xs font-semibold focus:outline-hidden focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 transition-all"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Medical License #
                </label>
                <div className="relative">
                  <BadgeCheck className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    required
                    value={signupLicense}
                    onChange={(e) => setSignupLicense(e.target.value)}
                    placeholder="MED-IND-2026-..."
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Clinic Invite Code
                </label>
                <div className="relative">
                  <ShieldCheck className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    required
                    value={signupInviteCode}
                    onChange={(e) => setSignupInviteCode(e.target.value)}
                    placeholder="Admin invite code"
                    className={inputClass}
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Create Password
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showSignupPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  placeholder="Min. 8 characters"
                  className={inputWithToggleClass}
                />
                <button
                  type="button"
                  onClick={() => setShowSignupPassword(!showSignupPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
                >
                  {showSignupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Confirm Password
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showSignupConfirm ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={signupConfirmPassword}
                  onChange={(e) => setSignupConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className={inputWithToggleClass}
                />
                <button
                  type="button"
                  onClick={() => setShowSignupConfirm(!showSignupConfirm)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
                >
                  {showSignupConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={signupLoading}
              className="w-full mt-2 py-3.5 px-6 rounded-2xl bg-gradient-to-r from-[#0d9488] via-[#0f766e] to-[#0284c7] hover:from-[#0f766e] hover:to-[#0369a1] text-white font-bold text-xs tracking-wide shadow-lg shadow-teal-700/25 transition-all hover:scale-[1.02] active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-75 cursor-pointer"
            >
              {signupLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying & Creating Account...</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>Register Clinician Account</span>
                </>
              )}
            </button>
          </form>
        )}

      </div>
    </div>
  )
}
