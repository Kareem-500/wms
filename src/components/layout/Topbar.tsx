import React, { useEffect, useState } from 'react';
import { Bell, Globe, KeyRound, LogOut, Menu, Search, Warehouse, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';

interface TopbarProps {
  user: AuthUser;
  lang: Language;
  onToggleLang: () => void;
  activeWarehouseId: string;
  onWarehouseChange: (whId: string) => void;
  warehouses: Array<{ id: string; code: string; name: string; name_ar: string }>;
  globalSearch: string;
  onGlobalSearchChange: (val: string) => void;
  onOpenMobileMenu: () => void;
  onLogout: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({
  user,
  lang,
  onToggleLang,
  activeWarehouseId,
  onWarehouseChange,
  warehouses,
  globalSearch,
  onGlobalSearchChange,
  onOpenMobileMenu,
  onLogout,
}) => {
  const t = useTranslation(lang);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState('');

  const loadNotifications = async () => {
    try {
      const res = await apiRequest<{ notifications: Array<Record<string, unknown>> }>('/notifications');
      setNotifications(res.notifications || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadNotifications();
  }, [user.id]);

  const unreadCount = notifications.filter((n) => Number(n.is_read) === 0).length;

  const markRead = async (id: string) => {
    try {
      await apiRequest(`/notifications/${id}/read`, { method: 'POST' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
    } catch {
      // ignore
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg('');
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setPwdMsg(lang === 'ar' ? 'تم تحديث كلمة المرور بنجاح.' : 'Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setPwdMsg(err instanceof Error ? err.message : 'Failed to update password');
    }
  };

  return (
    <>
      <header className="no-print sticky top-0 z-30 h-14 bg-[#FFFFFF] border-b border-[#E5E7EB] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="lg:hidden p-1.5 rounded border border-[#E5E7EB] text-[#172033] hover:bg-[#F7F8FA]"
            aria-label="Open menu"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="hidden md:flex items-center relative w-72 lg:w-80">
            <Search className="w-4 h-4 text-[#64748B] absolute start-2.5 pointer-events-none" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder={t.searchGlobal}
              className="w-full ps-8 pe-3 py-1.5 text-xs bg-[#F7F8FA] border border-[#E5E7EB] rounded text-[#172033] placeholder:text-[#64748B] focus:outline-none focus:bg-[#FFFFFF] focus:border-[#2563EB]"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Warehouse Selector */}
          <div className="hidden sm:flex items-center gap-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF] px-2 py-1">
            <Warehouse className="w-3.5 h-3.5 text-[#64748B]" />
            <select
              value={activeWarehouseId}
              onChange={(e) => onWarehouseChange(e.target.value)}
              className="text-xs font-medium text-[#172033] bg-transparent focus:outline-none"
              aria-label={t.activeWarehouse}
            >
              <option value="">{t.allWarehouses}</option>
              {warehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.code} — {lang === 'ar' ? wh.name_ar : wh.name}
                </option>
              ))}
            </select>
          </div>

          {/* Language Toggle */}
          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#172033] hover:bg-[#F7F8FA]"
          >
            <Globe className="w-3.5 h-3.5 text-[#64748B]" />
            <span>{lang === 'en' ? 'AR' : 'EN'}</span>
          </button>

          {/* Notifications */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((v) => !v);
                if (!notifOpen) loadNotifications();
              }}
              className="relative p-1.5 rounded border border-[#E5E7EB] bg-[#FFFFFF] text-[#172033] hover:bg-[#F7F8FA]"
              aria-label={t.notifications}
            >
              <Bell className="w-4 h-4 text-[#64748B]" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -end-1 min-w-4 h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute end-0 mt-1.5 w-80 bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg z-50 overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F7F8FA]">
                  <span className="text-xs font-semibold text-[#172033]">{t.notifications}</span>
                  <button type="button" onClick={() => setNotifOpen(false)} className="text-[#64748B] hover:text-[#172033]">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-[#E5E7EB]">
                  {notifications.length === 0 ? (
                    <div className="p-4 text-xs text-[#64748B] text-center">{t.noRecords}</div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={String(n.id)}
                        type="button"
                        onClick={() => markRead(String(n.id))}
                        className={`w-full text-start px-3.5 py-2.5 hover:bg-[#F7F8FA] transition-colors ${
                          Number(n.is_read) === 0 ? 'bg-blue-50/40' : ''
                        }`}
                      >
                        <div className="text-xs font-medium text-[#172033]">
                          {lang === 'ar' ? String(n.title_ar || n.title) : String(n.title)}
                        </div>
                        <div className="text-[11px] text-[#64748B] mt-0.5">
                          {lang === 'ar' ? String(n.message_ar || n.message) : String(n.message)}
                        </div>
                        <div className="text-[10px] text-[#64748B] mt-1 tabular-nums">{String(n.created_at)}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Account Badge + Controls */}
          <div className="hidden sm:flex items-center gap-2 ps-2 border-s border-[#E5E7EB]">
            <div className="text-end leading-tight">
              <div className="text-xs font-semibold text-[#172033]">{lang === 'ar' ? user.nameAr : user.name}</div>
              <div className="text-[11px] text-[#64748B]">
                {user.departmentName} · {user.roleName}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPwdOpen(true)}
              title={t.accountSettings}
              className="p-1.5 rounded border border-[#E5E7EB] text-[#64748B] hover:text-[#172033] hover:bg-[#F7F8FA]"
            >
              <KeyRound className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onLogout}
              title={t.logout}
              className="p-1.5 rounded border border-[#E5E7EB] text-[#64748B] hover:text-[#DC2626] hover:bg-red-50"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {pwdOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-sm bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#172033]">{t.accountSettings}</h3>
              <button type="button" onClick={() => setPwdOpen(false)} className="text-[#64748B] hover:text-[#172033]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePasswordChange} className="p-4 space-y-3">
              {pwdMsg && <div className="text-xs p-2 rounded bg-[#F7F8FA] border border-[#E5E7EB] text-[#172033]">{pwdMsg}</div>}
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  {lang === 'ar' ? 'كلمة المرور الحالية' : 'Current Password'}
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-[#E5E7EB] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">
                  {lang === 'ar' ? 'كلمة المرور الجديدة (8 أحرف فأكثر)' : 'New Password (min 8 chars)'}
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-[#E5E7EB] rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPwdOpen(false)} className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded">
                  {t.close}
                </button>
                <button type="submit" className="px-3 py-1.5 text-xs bg-[#2563EB] text-white rounded font-medium">
                  {t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
