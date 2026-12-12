import React, { useState } from 'react';
import {
  AlertCircle,
  AtSign,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogIn,
  Mail,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import type { UserRole } from '../types/lifora';

interface AuthPanelProps {
  onSuccess?: (role: UserRole) => void;
  onClose?: () => void;
  isModal?: boolean;
}

export function AuthPanel({ onSuccess, onClose, isModal = false }: AuthPanelProps) {
  const { signInWithGoogle, signInWithPassword, signUpWithPassword, sendResetPassword, authError, clearAuthError } =
    useAuth();
  const { branding } = useSettings();
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [identifier, setIdentifier] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localMsg, setLocalMsg] = useState<string | null>(null);

  const switchMode = (nextMode: 'signin' | 'signup' | 'reset') => {
    setMode(nextMode);
    clearAuthError();
    setLocalMsg(null);
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setLocalMsg(null);
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        const resolved = await signInWithPassword(identifier, password);
        if (resolved && onSuccess) onSuccess(resolved);
      } else if (mode === 'signup') {
        const resolved = await signUpWithPassword({ displayName, email, password, username });
        if (resolved && onSuccess) onSuccess(resolved);
      } else {
        await sendResetPassword(identifier);
        setLocalMsg('Password reset instructions sent if this email is registered.');
      }
    } catch (err) {
      setLocalMsg(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    clearAuthError();
    setLocalMsg(null);
    setSubmitting(true);
    try {
      const resolved = await signInWithGoogle();
      if (resolved && onSuccess) onSuccess(resolved);
    } finally {
      setSubmitting(false);
    }
  };

  const inputBaseClass =
    'w-full min-h-[42px] py-2 text-[15px] sm:text-sm text-slate-900 placeholder:text-slate-400 bg-white/65 hover:bg-white/85 focus:bg-white/95 backdrop-blur-md border border-slate-300/70 focus:border-blue-600 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-500/15 transition-all duration-150';

  return (
    <div
      className={`lifora-glass-enter relative w-full max-w-[440px] md:max-w-[780px] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl p-5 sm:p-6 md:p-7 bg-gradient-to-br from-white/88 via-white/80 to-white/72 backdrop-blur-2xl backdrop-saturate-150 border border-white/75 ring-1 ring-slate-900/5 ${
        isModal
          ? 'shadow-[0_30px_80px_-15px_rgba(2,12,32,0.65),inset_0_1px_1px_rgba(255,255,255,0.95)]'
          : 'shadow-[0_28px_72px_-16px_rgba(2,12,32,0.58),inset_0_1px_1px_rgba(255,255,255,0.95)]'
      }`}
    >
      {/* Subtle top specular glass rim */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent"
      />

      {isModal && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="z-20 p-2 rounded-xl text-slate-500 hover:text-slate-900 bg-white/65 hover:bg-white border border-slate-200/75 transition-all duration-150 absolute right-3.5 top-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <X className="w-4 h-4" />
        </button>
      )}

      <div className="grid grid-cols-1 md:grid-cols-[0.92fr_1.08fr] md:grid-rows-[auto_1fr] md:gap-x-7">
        {/* Left Top (md) / Top (mobile): Brand, Title, Mode Tabs */}
        <div className="md:col-start-1 md:row-start-1 text-center md:text-left">
          <img
            src={branding.logoUrl || '/assets/aistudio/lifora-logo-tight.png'}
            alt={branding.brandName || 'LIFORA'}
            referrerPolicy="no-referrer"
            className="h-12 sm:h-14 w-auto mx-auto md:mx-0 object-contain"
          />
          <h2 className="mt-3 text-xl font-bold tracking-tight text-slate-950 [text-wrap:balance]">
            {mode === 'signin'
              ? 'Sign In to LIFORA Portal'
              : mode === 'signup'
                ? 'Create Your LIFORA Account'
                : 'Reset Password'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            {mode === 'reset'
              ? 'Enter your registered email address to receive password reset instructions.'
              : 'Use your Username or Email ID with Password, or continue with Google.'}
          </p>

          <div className="mt-4 grid grid-cols-2 gap-1 p-1 bg-slate-900/[0.06] backdrop-blur-md border border-white/60 rounded-xl text-xs font-semibold">
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className={`min-h-[36px] py-1.5 rounded-lg transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                mode !== 'signup'
                  ? 'bg-white/95 text-slate-950 shadow-[0_2px_8px_-2px_rgba(15,23,42,0.14)] ring-1 ring-slate-900/5'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className={`min-h-[36px] py-1.5 rounded-lg transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                mode === 'signup'
                  ? 'bg-white/95 text-slate-950 shadow-[0_2px_8px_-2px_rgba(15,23,42,0.14)] ring-1 ring-slate-900/5'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              Create Account
            </button>
          </div>
        </div>

        {/* Right Column (md) / Middle (mobile): Credentials Form */}
        <div
          className={`md:col-start-2 md:row-start-1 md:row-span-2 md:border-l md:border-slate-300/45 md:pl-7 flex flex-col justify-center mt-4 md:mt-0 ${
            isModal ? 'md:pt-4' : ''
          }`}
        >
          {(authError || localMsg) && (
            <div
              role={authError ? 'alert' : 'status'}
              className={`mb-3.5 p-3 rounded-xl border backdrop-blur-sm text-xs leading-relaxed text-left flex items-start gap-2.5 ${
                authError
                  ? 'bg-red-500/10 border-red-500/25 text-red-800'
                  : 'bg-sky-500/10 border-sky-500/25 text-sky-900'
              }`}
            >
              {authError ? (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-sky-700" />
              )}
              <span>{authError || localMsg}</span>
            </div>
          )}

          <form onSubmit={handlePasswordSubmit} className="space-y-3 text-left">
            {mode === 'signup' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="lifora-auth-name" className="block text-xs font-semibold text-slate-700 mb-1">
                      Full Name *
                    </label>
                    <div className="relative group">
                      <User className="w-4 h-4 text-slate-400 group-focus-within:text-blue-600 transition-colors absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="lifora-auth-name"
                        type="text"
                        required
                        autoComplete="name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Your Full Name"
                        className={`${inputBaseClass} pl-9 pr-3`}
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="lifora-auth-username" className="block text-xs font-semibold text-slate-700 mb-1">
                      Username (Optional)
                    </label>
                    <div className="relative group">
                      <AtSign className="w-4 h-4 text-slate-400 group-focus-within:text-blue-600 transition-colors absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="lifora-auth-username"
                        type="text"
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="your_username"
                        className={`${inputBaseClass} pl-9 pr-3`}
                      />
                    </div>
                  </div>
                </div>
                <div>
                  <label htmlFor="lifora-auth-email" className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Address *
                  </label>
                  <div className="relative group">
                    <Mail className="w-4 h-4 text-slate-400 group-focus-within:text-blue-600 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="lifora-auth-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className={`${inputBaseClass} pl-10 pr-3.5`}
                    />
                  </div>
                </div>
              </>
            ) : (
              <div>
                <label htmlFor="lifora-auth-identifier" className="block text-xs font-semibold text-slate-700 mb-1">
                  {mode === 'reset' ? 'Registered Email Address' : 'Username or Email ID'}
                </label>
                <div className="relative group">
                  <Mail className="w-4 h-4 text-slate-400 group-focus-within:text-blue-600 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="lifora-auth-identifier"
                    type="text"
                    required
                    autoComplete={mode === 'reset' ? 'email' : 'username'}
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={mode === 'reset' ? 'name@example.com' : 'Enter username or email ID'}
                    className={`${inputBaseClass} pl-10 pr-3.5`}
                  />
                </div>
              </div>
            )}

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="lifora-auth-password" className="block text-xs font-semibold text-slate-700">
                    Password
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-xs font-semibold text-blue-700 hover:text-blue-800 hover:underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative group">
                  <Lock className="w-4 h-4 text-slate-400 group-focus-within:text-blue-600 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="lifora-auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className={`${inputBaseClass} pl-10 pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-900/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] py-2.5 px-4 text-[13px] font-semibold text-white bg-gradient-to-r from-[#0F274D] via-[#1D4ED8] to-[#0284C7] hover:from-[#16366B] hover:via-[#2563EB] hover:to-[#0EA5E9] rounded-xl flex items-center justify-center gap-2 shadow-[0_10px_24px_-6px_rgba(29,78,216,0.45),inset_0_1px_0_rgba(255,255,255,0.25)] hover:shadow-[0_14px_30px_-6px_rgba(29,78,216,0.55),inset_0_1px_0_rgba(255,255,255,0.3)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99] transition-all duration-150 disabled:opacity-60 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : mode === 'signup' ? (
                <UserPlus className="w-4 h-4" />
              ) : mode === 'reset' ? (
                <Mail className="w-4 h-4" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              <span className="whitespace-nowrap">
                {submitting
                  ? 'Please wait...'
                  : mode === 'signin'
                    ? 'Sign In with Username / Email'
                    : mode === 'signup'
                      ? 'Create Account'
                      : 'Send Reset Email'}
              </span>
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="w-full min-h-[38px] text-xs font-semibold text-slate-600 hover:text-slate-950 py-1.5 rounded-lg hover:bg-white/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                Back to Sign In
              </button>
            )}
          </form>
        </div>

        {/* Left Bottom (md) / Bottom (mobile): OR Divider + Google OAuth */}
        <div className="md:col-start-1 md:row-start-2 flex flex-col justify-end mt-4 md:mt-5">
          <div className="mb-3.5 flex items-center gap-3 text-[11px] font-medium text-slate-500">
            <div className="h-px bg-gradient-to-r from-transparent via-slate-300/90 to-slate-300/90 flex-1" />
            <span>OR</span>
            <div className="h-px bg-gradient-to-l from-transparent via-slate-300/90 to-slate-300/90 flex-1" />
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogle}
            className="w-full min-h-[44px] py-2.5 px-4 text-[13px] font-semibold text-slate-800 bg-white/75 hover:bg-white border border-slate-200/80 backdrop-blur-md rounded-xl flex items-center justify-center gap-2.5 shadow-[0_2px_10px_-3px_rgba(15,23,42,0.08)] hover:shadow-[0_8px_18px_-4px_rgba(15,23,42,0.14)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99] transition-all duration-150 disabled:opacity-60 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.14H1.03v3.14C3.04 21.14 7.23 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.03 14.01c-.25-.73-.39-1.51-.39-2.31s.14-1.58.39-2.31V6.25H1.03C.37 7.56 0 9.04 0 11.7s.37 4.14 1.03 5.45l4-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.85c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.23 0 3.04 2.86 1.03 6.85l4 3.14C6.01 7.04 8.76 4.85 12 4.85Z"
              />
            </svg>
            <span className="whitespace-nowrap">Continue with Google</span>
          </button>
        </div>
      </div>
    </div>
  );
}
