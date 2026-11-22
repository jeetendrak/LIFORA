import React, { useState } from 'react';
import { Lock, LogIn, Mail, UserPlus, X } from 'lucide-react';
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
  const [submitting, setSubmitting] = useState(false);
  const [localMsg, setLocalMsg] = useState<string | null>(null);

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

  return (
    <div
      className={`bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 sm:p-7 relative ${
        isModal ? 'shadow-2xl' : ''
      }`}
    >
      {isModal && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 absolute right-4 top-4"
        >
          <X className="w-4 h-4" />
        </button>
      )}

      <div className="text-center">
        <img
          src={branding.logoUrl || '/assets/aistudio/lifora-logo-tight.png'}
          alt={branding.brandName || 'LIFORA'}
          referrerPolicy="no-referrer"
          className="h-16 sm:h-20 w-auto mx-auto object-contain"
        />
        <h2 className="mt-3 text-lg font-bold text-slate-950">
          {mode === 'signin'
            ? 'Sign In to LIFORA Portal'
            : mode === 'signup'
              ? 'Create Your LIFORA Account'
              : 'Reset Password'}
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Use your Username / Email ID with Password, or continue with Google.
        </p>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg text-xs font-semibold">
        <button
          type="button"
          onClick={() => {
            setMode('signin');
            clearAuthError();
            setLocalMsg(null);
          }}
          className={`py-1.5 rounded-md transition-colors ${
            mode !== 'signup' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('signup');
            clearAuthError();
            setLocalMsg(null);
          }}
          className={`py-1.5 rounded-md transition-colors ${
            mode === 'signup' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Create Account
        </button>
      </div>

      {(authError || localMsg) && (
        <div
          className={`mt-4 p-3 rounded-lg border text-xs text-left ${
            authError
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          {authError || localMsg}
        </div>
      )}

      <form onSubmit={handlePasswordSubmit} className="mt-4 space-y-3 text-left">
        {mode === 'signup' ? (
          <>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Aarav Sharma"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Username (Optional)</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. aarav_sharma"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address *</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
          </>
        ) : (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {mode === 'reset' ? 'Registered Email Address' : 'Username or Email ID'}
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Enter username or email ID"
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
        )}

        {mode !== 'reset' && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-slate-700">Password</label>
              {mode === 'signin' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('reset');
                    clearAuthError();
                    setLocalMsg(null);
                  }}
                  className="text-[11px] font-semibold text-blue-700 hover:underline"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center justify-center gap-2 disabled:opacity-60"
        >
          {mode === 'signup' ? <UserPlus className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
          {submitting
            ? 'Please wait...'
            : mode === 'signin'
              ? 'Sign In with Username / Email'
              : mode === 'signup'
                ? 'Create Account'
                : 'Send Reset Email'}
        </button>

        {mode === 'reset' && (
          <button
            type="button"
            onClick={() => setMode('signin')}
            className="w-full text-xs font-semibold text-slate-600 hover:text-slate-900 py-1"
          >
            Back to Sign In
          </button>
        )}
      </form>

      <div className="my-4 flex items-center gap-3 text-[11px] text-slate-400">
        <div className="h-px bg-slate-200 flex-1" />
        <span>OR</span>
        <div className="h-px bg-slate-200 flex-1" />
      </div>

      <button
        type="button"
        disabled={submitting}
        onClick={handleGoogle}
        className="w-full py-2.5 px-4 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center justify-center gap-2.5 disabled:opacity-60"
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
        Continue with Google
      </button>
    </div>
  );
}
