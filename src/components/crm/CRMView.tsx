import React, { useEffect, useState } from 'react';
import { Calendar, CalendarOff, Edit3, Lock, Plus, RefreshCw, ShieldAlert, Unlock, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { ButtonSpinner, TableSkeleton } from '../ui/LoadingSpinner';
import { StatusIndicator } from '../ui/StatusIndicator';

interface CRMViewProps {
  user: AuthUser;
  lang: Language;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_AR: Record<string, string> = {
  Sunday: 'الأحد',
  Monday: 'الاثنين',
  Tuesday: 'الثلاثاء',
  Wednesday: 'الأربعاء',
  Thursday: 'الخميس',
  Friday: 'الجمعة',
  Saturday: 'السبت',
  None: 'بدون',
};

const DEFAULT_DELIVERY_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];

function parseJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch {
      return raw.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

interface CustomerFormState {
  name: string;
  nameAr: string;
  category: string;
  email: string;
  phone: string;
  taxNumber: string;
  creditLimit: number;
  city: string;
  address: string;
  weeklyHoliday: string;
  deliverySchedule: string[];
  specialNonDeliveryDates: string[];
  deliveryRestrictions: string;
  holidayNotes: string;
}

const EMPTY_FORM: CustomerFormState = {
  name: '',
  nameAr: '',
  category: 'Corporate',
  email: '',
  phone: '',
  taxNumber: '',
  creditLimit: 250000,
  city: 'Cairo',
  address: '',
  weeklyHoliday: 'Friday',
  deliverySchedule: [...DEFAULT_DELIVERY_DAYS],
  specialNonDeliveryDates: [],
  deliveryRestrictions: '',
  holidayNotes: '',
};

export const CRMView: React.FC<CRMViewProps> = ({ user, lang }) => {
  const t = useTranslation(lang);
  const [customers, setCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Record<string, unknown> | null>(null);
  const [form, setForm] = useState<CustomerFormState>(EMPTY_FORM);
  const [newSpecialDate, setNewSpecialDate] = useState('');

  const [holdTarget, setHoldTarget] = useState<Record<string, unknown> | null>(null);
  const [holdReason, setHoldReason] = useState('');

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') ||
      user.departmentCode === 'Sales' ||
      user.departmentCode === 'Administration' ||
      user.departmentCode === 'Management');

  const canWrite = user.permissions.includes('customers.write');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ customers: Array<Record<string, unknown>> }>('/customers');
      setCustomers(res.customers || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreateModal = () => {
    setEditingCustomer(null);
    setForm({ ...EMPTY_FORM, deliverySchedule: [...DEFAULT_DELIVERY_DAYS], specialNonDeliveryDates: [] });
    setNewSpecialDate('');
    setError('');
    setModalOpen(true);
  };

  const openEditModal = (c: Record<string, unknown>) => {
    const schedule = parseJsonArray(c.delivery_schedule);
    const specialDates = parseJsonArray(c.special_non_delivery_dates);
    setEditingCustomer(c);
    setForm({
      name: String(c.name || ''),
      nameAr: String(c.name_ar || ''),
      category: String(c.category || 'Corporate'),
      email: String(c.email || ''),
      phone: String(c.phone || ''),
      taxNumber: String(c.tax_number || ''),
      creditLimit: Number(c.credit_limit || 0),
      city: String(c.city || ''),
      address: String(c.address || ''),
      weeklyHoliday: String(c.weekly_holiday || 'Friday'),
      deliverySchedule: schedule.length > 0 ? schedule : [...DEFAULT_DELIVERY_DAYS],
      specialNonDeliveryDates: specialDates,
      deliveryRestrictions: String(c.delivery_restrictions || ''),
      holidayNotes: String(c.holiday_notes || ''),
    });
    setNewSpecialDate('');
    setError('');
    setModalOpen(true);
  };

  const toggleDeliveryDay = (day: string) => {
    setForm((prev) => ({
      ...prev,
      deliverySchedule: prev.deliverySchedule.includes(day)
        ? prev.deliverySchedule.filter((d) => d !== day)
        : [...prev.deliverySchedule, day],
    }));
  };

  const addSpecialDate = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newSpecialDate)) return;
    if (form.specialNonDeliveryDates.includes(newSpecialDate)) {
      setNewSpecialDate('');
      return;
    }
    setForm((prev) => ({
      ...prev,
      specialNonDeliveryDates: [...prev.specialNonDeliveryDates, newSpecialDate].sort(),
    }));
    setNewSpecialDate('');
  };

  const removeSpecialDate = (dt: string) => {
    setForm((prev) => ({
      ...prev,
      specialNonDeliveryDates: prev.specialNonDeliveryDates.filter((d) => d !== dt),
    }));
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    setBanner('');
    try {
      if (editingCustomer) {
        await apiRequest(`/customers/${editingCustomer.id}`, {
          method: 'PATCH',
          body: {
            name: form.name,
            nameAr: form.nameAr,
            category: form.category,
            email: form.email,
            phone: form.phone,
            city: form.city,
            address: form.address,
            creditLimit: form.creditLimit,
            weeklyHoliday: form.weeklyHoliday,
            deliverySchedule: form.deliverySchedule,
            specialNonDeliveryDates: form.specialNonDeliveryDates,
            deliveryRestrictions: form.deliveryRestrictions || null,
            holidayNotes: form.holidayNotes || null,
          },
        });
        setBanner(lang === 'ar' ? 'تم تحديث ملف العميل وجدول العطلات بنجاح.' : 'Customer profile and holiday schedule updated.');
      } else {
        await apiRequest('/customers', {
          method: 'POST',
          body: form,
        });
        setBanner(lang === 'ar' ? 'تم إنشاء ملف العميل بنجاح.' : 'Customer created successfully.');
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save customer');
    } finally {
      setSaving(false);
    }
  };

  const toggleHold = async (c: Record<string, unknown>, nextHold: boolean) => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await apiRequest(`/customers/${c.id}`, {
        method: 'PATCH',
        body: { isOnHold: nextHold, holdReason: nextHold ? holdReason || 'Credit / Compliance Review Hold' : null },
      });
      setHoldTarget(null);
      setHoldReason('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update hold status');
    } finally {
      setSaving(false);
    }
  };

  const dayLabel = (day: string) => (lang === 'ar' ? WEEKDAYS_AR[day] || day : day);

  return (
    <div className="space-y-4 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navCRM}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'إدارة ملفات العملاء، العطلة الأسبوعية، مواعيد عدم التسليم الخاصة، وحدود الائتمان'
              : 'Customer directory, weekly holiday schedules, special non-delivery dates, credit limits & holds'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'إضافة عميل' : 'New Customer'}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#991B1B] font-medium">{error}</div>
      )}
      {banner && (
        <div className="p-3 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-xs text-[#166534] font-medium flex items-center justify-between">
          <span>{banner}</span>
          <button type="button" onClick={() => setBanner('')} className="underline text-[11px]">{t.close}</button>
        </div>
      )}

      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden w-full">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الكود' : 'Code'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.customer}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'العطلة الأسبوعية' : 'Weekly Holiday'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'مواعيد عدم التسليم الخاصة' : 'Special Non-Delivery Dates'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المدينة' : 'City'}</th>
                {canViewFinance && (
                  <>
                    <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'حد الائتمان' : 'Credit Limit'}</th>
                    <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الرصيد الحالي' : 'Balance'}</th>
                  </>
                )}
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {loading && customers.length === 0 ? (
                <TableSkeleton cols={canViewFinance ? 9 : 7} rows={5} />
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={canViewFinance ? 9 : 7} className="px-4 py-10 text-center text-[#64748B]">
                    {t.noRecords}
                  </td>
                </tr>
              ) : (
                customers.map((c) => {
                  const onHold = Number(c.is_on_hold) === 1;
                  const weeklyHoliday = String(c.weekly_holiday || 'Friday');
                  const specialDates = parseJsonArray(c.special_non_delivery_dates);
                  const restrictions = String(c.delivery_restrictions || '').trim();
                  return (
                    <tr key={String(c.id)} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A] whitespace-nowrap">
                        {String(c.code)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#0F172A]">
                          {lang === 'ar' ? String(c.name_ar) : String(c.name)}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {String(c.email)} · {String(c.phone)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 text-[#0F172A] font-medium">
                          <Calendar className="w-3.5 h-3.5 text-[#64748B]" />
                          <span>{dayLabel(weeklyHoliday)}</span>
                        </div>
                        {restrictions && (
                          <div className="text-[10px] text-[#64748B] max-w-44 truncate mt-0.5" title={restrictions}>
                            {restrictions}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        {specialDates.length > 0 ? (
                          <div className="flex flex-wrap gap-1 max-w-48">
                            {specialDates.slice(0, 3).map((dt) => (
                              <span
                                key={dt}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] font-mono text-[10px] tabular-nums"
                              >
                                <CalendarOff className="w-2.5 h-2.5" />
                                {dt}
                              </span>
                            ))}
                            {specialDates.length > 3 && (
                              <span className="text-[10px] text-[#64748B] font-medium">
                                +{specialDates.length - 3}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#94A3B8]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[#64748B] whitespace-nowrap">{String(c.city)}</td>
                      {canViewFinance && (
                        <>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <FinancialCell value={c.credit_limit} canView={canViewFinance} />
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <FinancialCell value={c.current_balance} canView={canViewFinance} />
                          </td>
                        </>
                      )}
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {onHold ? (
                          <div>
                            <StatusIndicator status="On Hold" />
                            <div className="text-[10px] text-[#991B1B] mt-0.5 max-w-36 truncate">
                              {String(c.hold_reason || '')}
                            </div>
                          </div>
                        ) : (
                          <StatusIndicator status={String(c.status)} />
                        )}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {canWrite && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#0F172A] font-medium"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'العطلات والبيانات' : 'Edit & Holidays'}</span>
                            </button>
                            {onHold ? (
                              <button
                                type="button"
                                onClick={() => toggleHold(c, false)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#BBF7D0] rounded-lg bg-[#DCFCE7] hover:bg-[#BBF7D0]/60 text-[#166534] font-medium"
                              >
                                <Unlock className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'فك الإيقاف' : 'Release'}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setHoldTarget(c);
                                  setHoldReason('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#FECACA] rounded-lg bg-[#FFFFFF] hover:bg-[#FEE2E2] text-[#991B1B] font-medium"
                              >
                                <Lock className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'إيقاف' : 'Hold'}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Customer & Holiday Schedule Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => !saving && setModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">
                  {editingCustomer
                    ? `${lang === 'ar' ? 'تعديل العميل وجدول العطلات' : 'Edit Customer & Holiday Schedule'} — ${String(editingCustomer.code)}`
                    : lang === 'ar'
                    ? 'إضافة عميل جديد'
                    : 'Create Customer'}
                </h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  {lang === 'ar'
                    ? 'ترتبط إعدادات عطلة العميل تلقائياً بالطلبات والفواتير دون تعديل تواريخها الأصلية.'
                    : 'Holiday settings associate automatically with all orders/invoices without modifying invoice or delivery dates.'}
                </p>
              </div>
              <button type="button" onClick={() => !saving && setModalOpen(false)} className="p-1 rounded hover:bg-[#E2E8F0]">
                <X className="w-4 h-4 text-[#475569]" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="p-5 overflow-y-auto space-y-5 text-xs">
              {/* Basic Profile */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1">
                    {lang === 'ar' ? 'الاسم بالإنجليزية' : 'English Name'}
                  </label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#0F172A]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1">
                    {lang === 'ar' ? 'الاسم بالعربية' : 'Arabic Name'}
                  </label>
                  <input
                    required
                    value={form.nameAr}
                    onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
                    className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#0F172A]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1">{lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}</label>
                  <input
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#0F172A]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1">{lang === 'ar' ? 'الهاتف' : 'Phone'}</label>
                  <input
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#0F172A]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1">{lang === 'ar' ? 'المدينة' : 'City'}</label>
                  <input
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#0F172A]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1">
                    {lang === 'ar' ? 'حد الائتمان (EGP)' : 'Credit Limit (EGP)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={form.creditLimit}
                    onChange={(e) => setForm({ ...form, creditLimit: Number(e.target.value) })}
                    className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg tabular-nums focus:outline-none focus:border-[#0F172A]"
                  />
                </div>
              </div>

              {/* Customer Holiday Management Section */}
              <div className="border-t border-[#E2E8F0] pt-4 space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A]">
                  <Calendar className="w-4 h-4 text-[#334155]" />
                  <span>{lang === 'ar' ? 'إدارة عطلات العميل وجدول التسليم' : 'Customer Holiday & Delivery Schedule'}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-[#0F172A] mb-1">
                      {lang === 'ar' ? 'العطلة الأسبوعية' : 'Weekly Holiday'}
                    </label>
                    <select
                      value={form.weeklyHoliday}
                      onChange={(e) => setForm({ ...form, weeklyHoliday: e.target.value })}
                      className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] focus:outline-none focus:border-[#0F172A]"
                    >
                      <option value="None">{lang === 'ar' ? 'بدون عطلة أسبوعية' : 'None'}</option>
                      {WEEKDAYS.map((d) => (
                        <option key={d} value={d}>
                          {dayLabel(d)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#0F172A] mb-1">
                      {lang === 'ar' ? 'قيود التسليم' : 'Delivery Restrictions'}
                    </label>
                    <input
                      value={form.deliveryRestrictions}
                      onChange={(e) => setForm({ ...form, deliveryRestrictions: e.target.value })}
                      placeholder={lang === 'ar' ? 'مثال: عدم التسليم بعد 2 ظهراً...' : 'e.g. No delivery after 14:00...'}
                      className="w-full h-9 px-3 border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#0F172A]"
                    />
                  </div>
                </div>

                {/* Delivery Schedule Days */}
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1.5">
                    {lang === 'ar' ? 'أيام التسليم المسموح بها' : 'Allowed Delivery Days'}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((day) => {
                      const active = form.deliverySchedule.includes(day);
                      const isWeeklyOff = form.weeklyHoliday === day;
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => toggleDeliveryDay(day)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                            active
                              ? 'bg-[#0F172A] text-white border-[#0F172A]'
                              : isWeeklyOff
                              ? 'bg-[#FEE2E2]/50 text-[#991B1B] border-[#FECACA]'
                              : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                          }`}
                        >
                          {dayLabel(day)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Special Non-Delivery Dates */}
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1">
                    {lang === 'ar'
                      ? 'تواريخ عدم التسليم الخاصة (تأخذ الأولوية على الجدول الأسبوعي)'
                      : 'Special Non-Delivery Dates (Takes Precedence Over Weekly Schedule)'}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={newSpecialDate}
                      onChange={(e) => setNewSpecialDate(e.target.value)}
                      className="h-9 px-3 border border-[#E2E8F0] rounded-lg tabular-nums bg-[#FFFFFF]"
                    />
                    <button
                      type="button"
                      onClick={addSpecialDate}
                      disabled={!newSpecialDate}
                      className="h-9 px-3 rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#0F172A] font-medium disabled:opacity-40"
                    >
                      {lang === 'ar' ? 'إضافة تاريخ' : 'Add Date'}
                    </button>
                  </div>
                  {form.specialNonDeliveryDates.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {form.specialNonDeliveryDates.map((dt) => (
                        <span
                          key={dt}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] font-mono text-[11px] tabular-nums"
                        >
                          <span>{dt}</span>
                          <button
                            type="button"
                            onClick={() => removeSpecialDate(dt)}
                            className="hover:text-[#991B1B]"
                            aria-label={`Remove ${dt}`}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Holiday Notes */}
                <div>
                  <label className="block font-semibold text-[#0F172A] mb-1">
                    {lang === 'ar' ? 'ملاحظات العطلات والتسليم' : 'Holiday & Delivery Notes'}
                  </label>
                  <textarea
                    rows={2}
                    value={form.holidayNotes}
                    onChange={(e) => setForm({ ...form, holidayNotes: e.target.value })}
                    placeholder={lang === 'ar' ? 'ملاحظات إضافية لفريق التشغيل والتوصيل...' : 'Operational delivery notes for logistics team...'}
                    className="w-full px-3 py-2 border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#0F172A]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-4 border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#334155] font-medium"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 h-9 px-5 bg-[#0F172A] hover:bg-[#1E293B] text-white rounded-lg font-semibold disabled:opacity-60"
                >
                  {saving ? <ButtonSpinner light /> : null}
                  <span>{t.save}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hold Customer Modal */}
      {holdTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => !saving && setHoldTarget(null)}
        >
          <div
            className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 text-[#991B1B] font-semibold text-sm">
              <ShieldAlert className="w-4 h-4" />
              <span>
                {lang === 'ar' ? 'إيقاف تعامل العميل' : 'Place Customer Hold'} — {String(holdTarget.name)}
              </span>
            </div>
            <input
              type="text"
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              placeholder={lang === 'ar' ? 'سبب الإيقاف (مثال: تجاوز الحد الائتماني)...' : 'Reason for hold (e.g. Overdue balance)...'}
              className="w-full h-9 px-3 text-xs border border-[#E2E8F0] rounded-lg"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => setHoldTarget(null)}
                className="h-8 px-3 text-xs border border-[#E2E8F0] rounded-lg"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => toggleHold(holdTarget, true)}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs bg-[#DC2626] text-white rounded-lg font-semibold disabled:opacity-60"
              >
                {saving ? <ButtonSpinner light /> : null}
                <span>{lang === 'ar' ? 'تأكيد الإيقاف' : 'Confirm Hold'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
