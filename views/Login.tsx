import React, { useState } from 'react';
import { UserRole } from '../types';
import { apiUrl, setAuthToken } from '../services/persistence';
import { cryptoService } from '../services/cryptoService';
import { JOIS_LOGO_URL, JOIS_LOCAL_LOGO } from '../data/mockData';
import { Shield, Lock, Phone, Loader2, Info, Eye, EyeOff } from 'lucide-react';

interface LoginProps {
  onLogin: (user: any, role: UserRole) => void;
  sessionError?: string;
  onClearSessionError?: () => void;
}

export const Login: React.FC<LoginProps> = ({ onLogin, sessionError, onClearSessionError }) => {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const displayError = error || sessionError || '';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    onClearSessionError?.();

    const cleanPhone = phoneNumber.replace(/\s+/g, '');

    try {
      const response = await fetch(apiUrl('/api/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ phone: cleanPhone, password })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(data.error || 'Invalid phone number or password. Please try again.');
        return;
      }

      if (data.token) {
        setAuthToken(data.token);
      }
      if (data.e2eeKey) {
        cryptoService.setSessionKey(data.e2eeKey);
      }

      const assignedRole = (data.role as UserRole) || UserRole.PARENT;
      onLogin(data.user, assignedRole);
    } catch (err: any) {
      console.error('Login Pipeline Error:', err);
      setError('Connection error or server unreachable. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] bg-slate-50 flex flex-col items-center justify-center p-4 overflow-y-auto safe-top safe-bottom">
      <div className="absolute top-0 left-0 w-full h-full overflow-hidden pointer-events-none opacity-20">
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-400 rounded-full blur-[120px]"></div>
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-indigo-400 rounded-full blur-[120px]"></div>
      </div>

      <div className="w-full max-w-md relative z-10 my-auto animate-in fade-in zoom-in duration-500">
        <div className="bg-white rounded-[2rem] sm:rounded-[2.5rem] shadow-2xl shadow-blue-100/50 border border-slate-100 p-6 sm:p-8 md:p-10 relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1.5 jois-gradient-bar" />
          {/* Logo Branding */}
          <div className="flex flex-col items-center mb-6 sm:mb-8 pt-1">
            <div className="w-36 sm:w-44 h-16 sm:h-20 flex items-center justify-center mb-2">
              <img
                src={JOIS_LOGO_URL}
                onError={(e) => { (e.currentTarget as HTMLImageElement).src = JOIS_LOCAL_LOGO; }}
                alt="Junior Odyssey International School Logo"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="text-center">
              <h1 className="text-2xl font-black text-slate-900 uppercase tracking-tight leading-none">Junior Odyssey</h1>
              <p className="text-[10px] font-black text-blue-600 uppercase tracking-[0.3em] mt-2">International School</p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-5" aria-label="Sign in form">
            <div className="space-y-1.5">
              <label htmlFor="login-phone" className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1 block">Username or Phone Number</label>
              <div className="relative">
                <Phone className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                <input
                  id="login-phone"
                  type="text"
                  autoComplete="username"
                  required
                  placeholder="Enter portal username or 10-digit phone..."
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  className="w-full pl-12 pr-4 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:bg-white transition-all shadow-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1 block">Password</label>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-12 pr-12 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold outline-none focus:border-blue-500 focus:bg-white transition-all shadow-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(p => !p)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {displayError && (
              <div role="alert" className="flex items-center gap-3 p-3.5 bg-rose-50 border border-rose-100 rounded-2xl">
                <Info className="w-4 h-4 text-rose-500 shrink-0" aria-hidden="true" />
                <p className="text-[11px] font-bold text-rose-600">{displayError}</p>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-slate-900 text-white py-4 rounded-[1.5rem] font-black uppercase tracking-widest hover:bg-black shadow-xl shadow-slate-200 transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-3"
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <><Shield className="w-4 h-4" /> Secure Login</>}
            </button>
          </form>

          <div className="mt-6 text-center space-y-2">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
              Authorized access only. By logging in, you agree to our{' '}
              <a href="/privacy-policy.html" target="_blank" rel="noreferrer" className="text-blue-600 underline hover:text-blue-700">
                Privacy Policy
              </a>.
            </p>
          </div>
        </div>

        <p className="text-center mt-4 text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em]">© 2026 JOIS - Junior Odyssey International School</p>
      </div>
    </div>
  );
};
