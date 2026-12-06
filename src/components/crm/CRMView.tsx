import React, { useEffect, useState } from 'react';
import { Lock, Plus, RefreshCw, ShieldAlert, Unlock, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { StatusIndicator } from '../ui/StatusIndicator';

interface CRMViewProps {
  user: AuthUser;
  lang: Language;
}

export const CRMView: React.FC<CRMViewProps> = ({ user, lang }) => {
  const t = useTranslation(lang);
  const [customers, setCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [holdTarget, setHoldTarget] = useState<Record<string, unknown> | null>(null);
  const [holdReason, setHoldReason] = useState('');
  const [form, setForm] = useState({ name: '', nameAr: '', category: 'Corporate', email: '', phone: '', taxNumber: '', creditLimit: 250000, city: 'Cairo', address: '' });

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') || user.departmentCode === 'Sales' || user.departmentCode === 'Administration' || user.departmentCode === 'Management');

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ customers: Array<Record<string, unknown>> }>('/customers');
      setCustomers(res.customers || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/customers', { method: 'POST', body: form });
    setModalOpen(false);
    setForm({ name: '', nameAr: '', category: 'Corporate', email: '', phone: '', taxNumber: '', creditLimit: 250000, city: 'Cairo', address: '' });
    load();
  };

  const toggleHold = async (c: Record<string, unknown>, nextHold: boolean) => {
    await apiRequest(`/customers/${c.id}`, {
      method: 'PATCH',
      body: { isOnHold: nextHold, holdReason: nextHold ? holdReason || 'Credit / Compliance Review Hold' : null },
    });
    setHoldTarget(null);
    setHoldReason('');
    load();
  };

  return (
    <div className="space-y-4 w-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navCRM}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar' ? 'إدارة ملفات العملاء وحدود الائتمان وحالات الإيقاف' : 'Customer directory, credit limits, and Operations compliance holds'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F8FAFC]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
          {user.permissions.includes('customers.write') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'إضافة عميل' : 'New Customer'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الكود' : 'Code'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.customer}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المدينة' : 'City'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'حد الائتمان' : 'Credit Limit'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الرصيد الحالي' : 'Balance'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {customers.map((c) => {
                const onHold = Number(c.is_on_hold) === 1;
                return (
                  <tr key={String(c.id)} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5 font-mono font-medium">{String(c.code)}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">{lang === 'ar' ? String(c.name_ar) : String(c.name)}</div>
                      <div className="text-[11px] text-[#64748B]">{String(c.email)} · {String(c.phone)}</div>
                    </td>
                    <td className="px-4 py-2.5 text-[#64748B]">{String(c.city)}</td>
                    <td className="px-4 py-2.5"><FinancialCell value={c.credit_limit} canView={canViewFinance} /></td>
                    <td className="px-4 py-2.5"><FinancialCell value={c.current_balance} canView={canViewFinance} /></td>
                    <td className="px-4 py-2.5">
                      {onHold ? (
                        <div>
                          <StatusIndicator status="On Hold" />
                          <div className="text-[10px] text-[#DC2626] mt-0.5">{String(c.hold_reason || '')}</div>
                        </div>
                      ) : (
                        <StatusIndicator status={String(c.status)} />
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {user.permissions.includes('customers.write') && (
                        onHold ? (
                          <button
                            type="button"
                            onClick={() => toggleHold(c, false)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF] hover:bg-[#F7F8FA] text-[#16A34A]"
                          >
                            <Unlock className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'فك الإيقاف' : 'Release Hold'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setHoldTarget(c);
                              setHoldReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF] hover:bg-red-50 text-[#DC2626]"
                          >
                            <Lock className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'إيقاف تعامل' : 'Place Hold'}</span>
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-lg bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#172033]">{lang === 'ar' ? 'إضافة عميل جديد' : 'Create Customer'}</h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">English Name</label>
                  <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Arabic Name</label>
                  <input required value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Email</label>
                  <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Phone</label>
                  <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">City</label>
                  <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Credit Limit (EGP)</label>
                  <input type="number" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: Number(e.target.value) })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{t.save}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {holdTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-[#DC2626] font-semibold text-sm">
              <ShieldAlert className="w-4 h-4" />
              <span>{lang === 'ar' ? 'إيقاف تعامل العميل' : 'Place Customer Hold'} — {String(holdTarget.name)}</span>
            </div>
            <input
              type="text"
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              placeholder={lang === 'ar' ? 'سبب الإيقاف (مثال: تجاوز الحد الائتماني)...' : 'Reason for hold (e.g. Overdue balance)...'}
              className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setHoldTarget(null)} className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded">{t.cancel}</button>
              <button type="button" onClick={() => toggleHold(holdTarget, true)} className="px-3 py-1.5 text-xs bg-[#DC2626] text-white rounded font-medium">
                {lang === 'ar' ? 'تأكيد الإيقاف' : 'Confirm Hold'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
