import React, { useEffect, useState } from 'react';
import { Calendar, Download, Plus, Save, Trash2, Upload } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { Language } from '../../types';

interface SettingsViewProps {
  lang: Language;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ lang }) => {
  const t = useTranslation(lang);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [workingDays, setWorkingDays] = useState<Array<{ weekday: number; day_name: string; day_name_ar?: string; is_working_day: number }>>([]);
  const [holidays, setHolidays] = useState<Array<{ id: string; holiday_date: string; name: string; name_ar: string; holiday_type: string }>>([]);
  const [newHoliday, setNewHoliday] = useState({ holidayDate: '', name: '', nameAr: '', holidayType: 'Public Holiday' });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const [sRes, calRes] = await Promise.all([
        apiRequest<{ settings: Record<string, string> }>('/admin/settings'),
        apiRequest<{
          workingDays: Array<{ weekday: number; day_name: string; day_name_ar?: string; is_working_day: number }>;
          holidays: Array<{ id: string; holiday_date: string; name: string; name_ar: string; holiday_type: string }>;
        }>('/admin/holidays'),
      ]);
      setSettings(sRes.settings || {});
      setWorkingDays(calRes.workingDays || []);
      setHolidays(calRes.holidays || []);
    } catch {
      // ignore if restricted
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      await apiRequest('/admin/settings', { method: 'PUT', body: { settings } });
      setMsg(lang === 'ar' ? 'تم حفظ إعدادات المنظومة بنجاح.' : 'System settings saved successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const handleToggleWorkingDay = async (weekday: number, currentVal: number) => {
    setError('');
    setMsg('');
    const updated = workingDays.map((d) =>
      d.weekday === weekday ? { ...d, is_working_day: currentVal === 1 ? 0 : 1 } : d
    );
    setWorkingDays(updated);
    try {
      await apiRequest('/admin/working-days', {
        method: 'PUT',
        body: { days: updated.map((d) => ({ weekday: d.weekday, isWorkingDay: d.is_working_day === 1 })) },
      });
      setMsg(lang === 'ar' ? 'تم تحديث تقويم أيام العمل الأسبوعية.' : 'Working weekdays calendar updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update working days');
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      await apiRequest('/admin/holidays', { method: 'POST', body: newHoliday });
      setNewHoliday({ holidayDate: '', name: '', nameAr: '', holidayType: 'Public Holiday' });
      setMsg(lang === 'ar' ? 'تمت إضافة يوم العطلة الرسمية.' : 'Official holiday added.');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add holiday');
    }
  };

  const handleDeleteHoliday = async (id: string) => {
    setError('');
    try {
      await apiRequest(`/admin/holidays/${id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove holiday');
    }
  };

  const handleDownloadBackup = async () => {
    setMsg('');
    const snapshot = await apiRequest<Record<string, unknown>>('/admin/backup');
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apt_erp_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setMsg(lang === 'ar' ? 'تم تنزيل النسخة الاحتياطية الكاملة لقاعدة البيانات.' : 'Full SQLite backup snapshot downloaded.');
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setMsg('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiRequest('/admin/restore', { method: 'POST', body: { tables: parsed.tables } });
      setMsg(lang === 'ar' ? 'تمت استعادة النسخة الاحتياطية بنجاح.' : 'Backup snapshot restored successfully.');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    }
  };

  return (
    <div className="space-y-5 w-full">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navSettings}</h1>
        <p className="text-xs text-[#64748B]">
          {lang === 'ar'
            ? 'إعدادات الشركة، تقويم أيام العمل والعطلات الرسمية، وتصدير واستعادة النسخ الاحتياطية'
            : 'Enterprise tax/numbering defaults, working weekdays & official holidays calendar, and database backup'}
        </p>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}
      {msg && <div className="p-3 rounded-lg border border-green-200 bg-green-50 text-xs text-[#16A34A]">{msg}</div>}

      <form onSubmit={handleSave} className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-4 text-xs">
        <h2 className="text-sm font-semibold text-[#0F172A]">{lang === 'ar' ? 'إعدادات الشركة والتشغيل' : 'Company & Operational Defaults'}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { key: 'company_name', label: 'Company Name (EN)' },
            { key: 'company_name_ar', label: 'Company Name (AR)' },
            { key: 'currency', label: 'Base Currency' },
            { key: 'vat_rate', label: 'Default VAT Rate (%)' },
            { key: 'order_prefix', label: 'Sales Order Prefix' },
            { key: 'pick_prefix', label: 'Picking List Prefix' },
            { key: 'invoice_prefix', label: 'Invoice Prefix' },
            { key: 'bol_prefix', label: 'BOL Prefix' },
          ].map((field) => (
            <div key={field.key}>
              <label className="block font-medium text-[#0F172A] mb-1">{field.label}</label>
              <input
                type="text"
                value={settings[field.key] || ''}
                onChange={(e) => setSettings({ ...settings, [field.key]: e.target.value })}
                className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded-lg"
              />
            </div>
          ))}
        </div>
        <div className="flex justify-end pt-2">
          <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F172A] text-white rounded-lg font-medium hover:bg-[#1E293B]">
            <Save className="w-3.5 h-3.5" />
            <span>{t.save}</span>
          </button>
        </div>
      </form>

      {/* Official Working Weekdays & Holidays Calendar */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-4 text-xs">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-[#0F172A]" />
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {lang === 'ar' ? 'تقويم أيام العمل والعطلات الرسمية' : 'Working Weekdays & Official Holidays Calendar'}
          </h2>
        </div>

        <div>
          <div className="font-medium text-[#64748B] mb-2">
            {lang === 'ar' ? 'أيام العمل الأسبوعية (الأيام غير المحددة تُصنف Non-Working Day في فلاتر الطلبات):' : 'Active Working Weekdays (unchecked days trigger Non-Working Day flags in Orders Control Center):'}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
            {workingDays.map((wd) => (
              <label
                key={wd.weekday}
                className={`flex items-center gap-2 px-2.5 py-2 border rounded-lg cursor-pointer ${
                  wd.is_working_day === 1 ? 'border-[#0F172A] bg-[#F8FAFC] text-[#0F172A]' : 'border-[#E5E7EB] bg-[#F4F6F9] text-[#64748B]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={wd.is_working_day === 1}
                  onChange={() => handleToggleWorkingDay(wd.weekday, wd.is_working_day)}
                />
                <span className="font-medium">{lang === 'ar' && wd.day_name_ar ? wd.day_name_ar : wd.day_name}</span>
              </label>
            ))}
          </div>
        </div>

        <form onSubmit={handleAddHoliday} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-3 border-t border-[#E5E7EB]">
          <input
            type="date"
            required
            value={newHoliday.holidayDate}
            onChange={(e) => setNewHoliday({ ...newHoliday, holidayDate: e.target.value })}
            className="px-2.5 py-1.5 border border-[#E5E7EB] rounded-lg"
          />
          <input
            type="text"
            required
            value={newHoliday.name}
            onChange={(e) => setNewHoliday({ ...newHoliday, name: e.target.value })}
            placeholder="Holiday Name (EN)"
            className="px-2.5 py-1.5 border border-[#E5E7EB] rounded-lg"
          />
          <input
            type="text"
            value={newHoliday.nameAr}
            onChange={(e) => setNewHoliday({ ...newHoliday, nameAr: e.target.value })}
            placeholder="الاسم بالعربية"
            className="px-2.5 py-1.5 border border-[#E5E7EB] rounded-lg"
          />
          <select
            value={newHoliday.holidayType}
            onChange={(e) => setNewHoliday({ ...newHoliday, holidayType: e.target.value })}
            className="px-2.5 py-1.5 border border-[#E5E7EB] rounded-lg bg-[#FFFFFF]"
          >
            <option value="Public Holiday">Public Holiday</option>
            <option value="Company Closure">Company Closure</option>
            <option value="Stocktake Day">Stocktake Day</option>
          </select>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-[#0F172A] text-white rounded-lg font-medium hover:bg-[#1E293B]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'إضافة عطلة' : 'Add Holiday'}</span>
          </button>
        </form>

        <div className="border border-[#E5E7EB] rounded-xl overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Date</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Holiday Name</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Type</th>
                <th className="px-4 py-3 text-end font-semibold text-[11px]">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {holidays.map((h) => (
                <tr key={h.id}>
                  <td className="px-3 py-2 font-mono">{h.holiday_date}</td>
                  <td className="px-3 py-2 font-medium">{lang === 'ar' ? h.name_ar : h.name}</td>
                  <td className="px-3 py-2 text-[#64748B]">{h.holiday_type}</td>
                  <td className="px-3 py-2 text-end">
                    <button type="button" onClick={() => handleDeleteHoliday(h.id)} className="text-[#DC2626] hover:underline">
                      <Trash2 className="w-3.5 h-3.5 inline" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg p-5 space-y-3 text-xs">
        <h2 className="text-sm font-semibold text-[#172033]">{lang === 'ar' ? 'النسخ الاحتياطي واستعادة البيانات' : 'Database Backup & Disaster Recovery'}</h2>
        <p className="text-[#64748B]">
          {lang === 'ar'
            ? 'يمكنك تنزيل نسخة كاملة متماسكة من كافة الجداول واستعادتها عند الحاجة.'
            : 'Export a transactionally checkpointed JSON snapshot of all tables or restore from a verified backup file.'}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#172033] text-white rounded font-medium hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'تنزيل نسخة احتياطية كاملة' : 'Download Full Backup (.json)'}</span>
          </button>
          <label className="inline-flex items-center gap-1.5 px-4 py-2 border border-[#E5E7EB] rounded bg-[#F7F8FA] hover:bg-[#E5E7EB]/60 font-medium cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'استعادة من ملف نسخة احتياطية' : 'Restore from Backup File'}</span>
            <input type="file" accept="application/json" onChange={handleRestoreFile} className="hidden" />
          </label>
        </div>
      </div>
    </div>
  );
};
