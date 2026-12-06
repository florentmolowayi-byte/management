import React, { useState } from 'react';
import { ArrowRight, Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { api, setAuthToken } from '../lib/api.ts';
import { AuthUser } from '../shared/types.ts';

interface AuthPortalProps {
  requiresSetup: boolean;
  adminPasscodeConfigured: boolean;
  hospitalName: string;
  onAuthenticated: (user: AuthUser) => void;
  onSetupComplete: () => void;
}

const DEMO_DIRECTORY = [
  { role: 'Administrator', email: 'admin@meridian.demo', owner: 'Sarah Jenkins' },
  { role: 'Doctor', email: 'dr.chen@meridian.demo', owner: 'Dr. Marcus Chen (Cardiology)' },
  { role: 'Receptionist', email: 'reception@meridian.demo', owner: 'Clara Vance' },
  { role: 'Nurse', email: 'nurse.patel@meridian.demo', owner: 'Priya Patel, RN' },
  { role: 'Patient', email: 'patient.olivia@meridian.demo', owner: 'Olivia Bennett' },
];

export function AuthPortal({
  requiresSetup,
  adminPasscodeConfigured,
  hospitalName,
  onAuthenticated,
  onSetupComplete,
}: AuthPortalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');

  // Setup state
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [enableDemoAccounts, setEnableDemoAccounts] = useState(true);

  // Login state
  const [email, setEmail] = useState('admin@meridian.demo');
  const [password, setPassword] = useState('');

  // Patient registration state
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regDob, setRegDob] = useState('1994-06-15');
  const [regGender, setRegGender] = useState('Female');
  const [regPassword, setRegPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (setupPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.post<{ token: string; user: AuthUser }>('/api/auth/setup', {
        password: setupPassword,
        enableDemoAccounts,
      });
      setAuthToken(res.token);
      onSetupComplete();
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace initialization failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<{ token: string; user: AuthUser }>('/api/auth/login', {
        email,
        password,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<{ token: string; user: AuthUser }>('/api/auth/register', {
        firstName,
        lastName,
        email: regEmail,
        phone: regPhone,
        dateOfBirth: regDob,
        gender: regGender,
        password: regPassword,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Clinical Overview Panel */}
        <div className="lg:col-span-5 bg-slate-900 text-white rounded-2xl p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-white p-1 flex items-center justify-center shrink-0">
                <img
                  src="/assets/aistudio/YDU_LOGO-300x300_44ed2aa5.png"
                  alt="NEAR EAST HOSPİTOL logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <span className="text-lg font-bold tracking-tight font-display">NEAR EAST HOSPİTOL</span>
            </div>

            <h1 className="mt-8 text-2xl font-semibold tracking-tight leading-snug text-white">
              {hospitalName}
            </h1>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              Unified clinical operations for administrators, attending physicians, nursing teams, front-desk coordinators, and patients.
            </p>

            <div className="mt-8 space-y-4 border-t border-slate-800 pt-6">
              <div>
                <p className="text-sm font-medium text-white">Role-Based Clinical Access</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Strict backend enforcement across EMR charts, triage vitals, appointment queues, and billing ledgers.
                </p>
              </div>
              <div>
                <p className="text-sm font-medium text-white">Audit Trail & Data Integrity</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Every consultation note, vital sign entry, invoice, and sign-in attempt is logged with role attribution.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-800">
            <p className="text-xs font-medium text-slate-300 mb-3">
              Fictional Sandbox Accounts (Click email to fill)
            </p>
            <div className="space-y-2">
              {DEMO_DIRECTORY.map((item) => (
                <button
                  key={item.email}
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setEmail(item.email);
                    setError(null);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg bg-slate-800/70 hover:bg-slate-800 transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{item.role} · {item.owner}</p>
                    <p className="text-[11px] font-mono text-teal-300 truncate">{item.email}</p>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-8 flex flex-col justify-center">
          {requiresSetup ? (
            <div>
              <div className="flex items-center gap-2 text-sky-700 text-xs font-medium">
                <ShieldCheck className="w-4 h-4" />
                <span>Initial Workspace Security Setup</span>
              </div>
              <h2 className="mt-2 text-2xl font-semibold text-slate-900">
                Claim Administrator Account
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                Set the primary password for <span className="font-mono text-slate-800">admin@meridian.demo</span> to initialize the hospital workspace.
              </p>

              {error && (
                <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                  {error}
                </div>
              )}

              <form onSubmit={handleSetupSubmit} className="mt-6 space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Administrator Password (min 8 characters)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="Enter secure workspace password"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={setupConfirm}
                    onChange={(e) => setSetupConfirm(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
                  />
                </div>
                <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableDemoAccounts}
                    onChange={(e) => setEnableDemoAccounts(e.target.checked)}
                    className="mt-1 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                  />
                  <span className="text-xs text-slate-600 leading-relaxed">
                    Also apply this password to the fictional sandbox staff &amp; patient accounts (Doctor, Receptionist, Nurse, Patient) so all roles can be tested immediately.
                  </span>
                </label>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-sky-700 hover:bg-sky-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  <span>{loading ? 'Initializing Workspace...' : 'Initialize Hospital Workspace'}</span>
                </button>
              </form>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <h2 className="text-xl font-semibold text-slate-900">
                    {mode === 'login' ? 'Sign In to Clinical Portal' : 'Patient Portal Registration'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {mode === 'login'
                      ? 'Authenticated sessions are verified server-side with role-based permissions.'
                      : 'Register a personal patient account to request appointments and view released records.'}
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      mode === 'login'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      mode === 'register'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    New Patient
                  </button>
                </div>
              </div>

              {adminPasscodeConfigured && mode === 'login' && (
                <div className="mt-4 p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900">
                  Environment administrator passcode is active. Use the configured passcode to sign in as <span className="font-mono">admin@meridian.demo</span>.
                </div>
              )}

              {error && (
                <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                  {error}
                </div>
              )}

              {mode === 'login' ? (
                <form onSubmit={handleLoginSubmit} className="mt-6 space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@meridian.demo"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 focus:border-sky-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 bg-sky-700 hover:bg-sky-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    {loading ? 'Signing In...' : 'Sign In'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleRegisterSubmit} className="mt-6 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">First Name</label>
                      <input
                        type="text"
                        required
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Last Name</label>
                      <input
                        type="text"
                        required
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
                      <input
                        type="email"
                        required
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Phone</label>
                      <input
                        type="tel"
                        required
                        value={regPhone}
                        onChange={(e) => setRegPhone(e.target.value)}
                        placeholder="(617) 555-0199"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Date of Birth</label>
                      <input
                        type="date"
                        required
                        value={regDob}
                        onChange={(e) => setRegDob(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Gender</label>
                      <select
                        value={regGender}
                        onChange={(e) => setRegGender(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                      >
                        <option value="Female">Female</option>
                        <option value="Male">Male</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Password (min 8 characters)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>{loading ? 'Creating Account...' : 'Register Patient Account'}</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
