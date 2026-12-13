import React, { useState } from 'react';
import { apiRequest, getApiBaseUrl, setApiBaseUrl, setAuthToken } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { ButtonSpinner } from '../ui/LoadingSpinner';

interface LoginViewProps {
  requiresAdminSetup: boolean;
  adminEmail: string;
  backendOffline?: boolean;
  embeddedMode?: boolean;
  onRetryConnection?: () => Promise<void> | void;
  lang: Language;
  onToggleLang: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  requiresAdminSetup,
  adminEmail,
  backendOffline = false,
  embeddedMode = false,
  onRetryConnection,
  lang,
  onToggleLang,
  onAuthenticated,
}) => {
  const t = useTranslation(lang);
  const [email, setEmail] = useState(requiresAdminSetup ? adminEmail : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl() || 'http://localhost:3000');
  const [showRemotePanel, setShowRemotePanel] = useState(false);
  const [connectingServer, setConnectingServer] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleConnectServer = async (overrideUrl?: string) => {
    setError('');
    setConnectingServer(true);
    try {
      setApiBaseUrl(overrideUrl !== undefined ? overrideUrl : serverUrl);
      if (onRetryConnection) {
        await onRetryConnection();
      }
    } finally {
      setConnectingServer(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (requiresAdminSetup) {
      if (password.length < 8) {
        setError(lang === 'ar' ? 'يجب أن لا تقل كلمة المرور عن 8 أحرف.' : 'Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError(lang === 'ar' ? 'كلمة المرور وتأكيدها غير متطابقتين.' : 'Passwords do not match.');
        return;
      }
      setLoading(true);
      try {
        const res = await apiRequest<{ token: string; user?: AuthUser }>('/auth/bootstrap-admin', {
          method: 'POST',
          body: { password },
        });
        setAuthToken(res.token);
        const authedUser = res.user || (await apiRequest<{ user: AuthUser }>('/auth/me')).user;
        onAuthenticated(authedUser);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Initialization failed');
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user?: AuthUser }>('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setAuthToken(res.token);
      const authedUser = res.user || (await apiRequest<{ user: AuthUser }>('/auth/me')).user;
      onAuthenticated(authedUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F5F6F8] flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
          <div>
            <div className="text-base font-bold tracking-tight text-[#0F172A]">APT ERP + WMS</div>
            <div className="text-xs text-[#64748B] mt-0.5">{t.companyName}</div>
          </div>
          <button
            type="button"
            onClick={onToggleLang}
            className="px-3 py-1.5 text-xs font-semibold rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937] transition-colors"
            title={lang === 'en' ? 'Switch to Arabic' : 'Switch to English'}
          >
            {lang === 'en' ? 'AR' : 'EN'}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <h1 className="text-sm font-semibold text-[#1F2937]">
              {requiresAdminSetup ? t.bootstrapTitle : t.loginTitle}
            </h1>
            <p className="text-xs text-[#6B7280] mt-1">
              {requiresAdminSetup
                ? lang === 'ar'
                  ? `الإعداد الأولي لمرة واحدة: قم بتعيين كلمة مرور مدير النظام لحساب (${adminEmail}) لتشغيل المنظومة وإدارة حسابات الإدارات.`
                  : `One-time initial setup: set a strong password for primary Administrator (${adminEmail}) to activate the workspace.`
                : lang === 'ar'
                ? 'أدخل البريد الإلكتروني الوظيفي وكلمة المرور للوصول إلى قاعدة البيانات الموحدة.'
                : 'Enter your corporate credentials to access the unified ERP + WMS database.'}
            </p>
          </div>

          {(backendOffline || showRemotePanel) && (
            <div className="p-3 rounded border border-[#FDE68A] bg-[#FFFBEB] text-xs text-[#92400E] space-y-2">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>
                  {lang === 'ar' ? 'الاتصال بخادم API خارجي' : 'Connect Remote Node.js API Server'}
                </span>
                {backendOffline && (
                  <button
                    type="button"
                    disabled={connectingServer}
                    onClick={() => handleConnectServer('')}
                    className="text-[11px] font-medium underline text-[#92400E] hover:text-[#78350F]"
                  >
                    {lang === 'ar' ? 'استخدام قاعدة المتصفح' : 'Use Browser DB'}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://your-server.example.com"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-[#FCD34D] rounded bg-white text-[#1F2937] focus:outline-none focus:border-[#1F2937]"
                />
                <button
                  type="button"
                  disabled={connectingServer}
                  onClick={() => handleConnectServer()}
                  className="px-3 py-1.5 text-xs font-medium rounded bg-[#1F2937] text-white hover:bg-[#111827] disabled:opacity-50 shrink-0"
                >
                  {connectingServer ? '...' : lang === 'ar' ? 'اتصال' : 'Connect'}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded border border-[#FCA5A5] bg-[#FEF2F2] text-xs text-[#B91C1C] font-medium">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#1F2937] mb-1.5">{t.email}</label>
            <input
              type="email"
              required
              disabled={requiresAdminSetup}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@apt-corp.com"
              className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#1F2937] focus:outline-none focus:border-[#6B7280] disabled:bg-[#F9FAFB]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#1F2937] mb-1.5">{t.password}</label>
            <input
              type="password"
              required
              minLength={requiresAdminSetup ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#1F2937] focus:outline-none focus:border-[#6B7280]"
            />
          </div>

          {requiresAdminSetup && (
            <div>
              <label className="block text-xs font-medium text-[#1F2937] mb-1.5">{t.confirmPassword}</label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#1F2937] focus:outline-none focus:border-[#6B7280]"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full h-10 px-4 rounded-lg bg-[#0F172A] hover:bg-[#334155] text-white text-sm font-medium transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-2"
          >
            {loading ? <ButtonSpinner light /> : requiresAdminSetup ? t.activateAdmin : t.signIn}
          </button>
        </form>

        <div className="px-6 py-3 border-t border-[#E5E7EB] bg-[#F9FAFB] text-[11px] text-[#6B7280] flex items-center justify-between gap-2">
          <span>{t.oneSource}</span>
          {embeddedMode && !backendOffline && (
            <button
              type="button"
              onClick={() => setShowRemotePanel((v) => !v)}
              className="text-[11px] font-medium text-[#1F2937] hover:underline shrink-0"
            >
              {showRemotePanel
                ? lang === 'ar'
                  ? 'إخفاء رابط الخادم'
                  : 'Hide Server'
                : lang === 'ar'
                ? 'ربط خادم خارجي'
                : 'Remote Server'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
