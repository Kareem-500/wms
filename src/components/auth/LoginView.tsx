import React, { useState } from 'react';
import { Globe, Lock, ShieldCheck } from 'lucide-react';
import { apiRequest, setAuthToken } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';

interface LoginViewProps {
  requiresAdminSetup: boolean;
  adminEmail: string;
  lang: Language;
  onToggleLang: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  requiresAdminSetup,
  adminEmail,
  lang,
  onToggleLang,
  onAuthenticated,
}) => {
  const t = useTranslation(lang);
  const [email, setEmail] = useState(requiresAdminSetup ? adminEmail : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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
        const res = await apiRequest<{ token: string }>('/auth/bootstrap-admin', {
          method: 'POST',
          body: { password },
        });
        setAuthToken(res.token);
        const me = await apiRequest<{ user: AuthUser }>('/auth/me');
        onAuthenticated(me.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Initialization failed');
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{ token: string }>('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setAuthToken(res.token);
      const me = await apiRequest<{ user: AuthUser }>('/auth/me');
      onAuthenticated(me.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-screen bg-[#F7F8FA] flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-sm overflow-hidden">
        <div className="px-6 py-5 border-b border-[#E5E7EB] flex items-center justify-between">
          <div>
            <div className="text-base font-bold tracking-tight text-[#172033]">APT ERP + WMS</div>
            <div className="text-xs text-[#64748B] mt-0.5">{t.companyName}</div>
          </div>
          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#172033] hover:bg-[#F7F8FA]"
          >
            <Globe className="w-3.5 h-3.5 text-[#64748B]" />
            <span>{lang === 'en' ? 'العربية' : 'English'}</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="flex items-start gap-2.5">
            {requiresAdminSetup ? (
              <ShieldCheck className="w-5 h-5 text-[#2563EB] shrink-0 mt-0.5" />
            ) : (
              <Lock className="w-5 h-5 text-[#2563EB] shrink-0 mt-0.5" />
            )}
            <div>
              <h1 className="text-sm font-semibold text-[#172033]">
                {requiresAdminSetup ? t.bootstrapTitle : t.loginTitle}
              </h1>
              <p className="text-xs text-[#64748B] mt-1">
                {requiresAdminSetup
                  ? lang === 'ar'
                    ? `الإعداد الأولي لمرة واحدة: قم بتعيين كلمة مرور مدير النظام لحساب (${adminEmail}) لتشغيل المنظومة وإدارة حسابات الإدارات.`
                    : `One-time initial setup: set a strong password for primary Administrator (${adminEmail}) to activate the workspace and configure department accounts.`
                  : lang === 'ar'
                  ? 'أدخل البريد الإلكتروني الوظيفي وكلمة المرور للوصول إلى قاعدة البيانات الموحدة.'
                  : 'Enter your corporate credentials to access the unified ERP + WMS database.'}
              </p>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded border border-red-200 bg-red-50 text-xs text-[#DC2626] font-medium">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1.5">{t.email}</label>
            <input
              type="email"
              required
              disabled={requiresAdminSetup}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@apt-corp.com"
              className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#172033] focus:outline-none focus:border-[#2563EB] disabled:bg-[#F7F8FA]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#172033] mb-1.5">{t.password}</label>
            <input
              type="password"
              required
              minLength={requiresAdminSetup ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#172033] focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          {requiresAdminSetup && (
            <div>
              <label className="block text-xs font-medium text-[#172033] mb-1.5">{t.confirmPassword}</label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#172033] focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium transition-colors disabled:opacity-50"
          >
            {loading ? t.loading : requiresAdminSetup ? t.activateAdmin : t.signIn}
          </button>
        </form>

        <div className="px-6 py-3 border-t border-[#E5E7EB] bg-[#F7F8FA] text-[11px] text-[#64748B] flex items-center justify-between">
          <span>{t.oneSource}</span>
        </div>
      </div>
    </div>
  );
};
