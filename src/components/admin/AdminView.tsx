import React, { useEffect, useState } from 'react';
import { Building2, KeyRound, Plus, RefreshCw, Save, Shield, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { Language } from '../../types';
import { PaginationBar } from '../ui/PaginationBar';
import { StatusIndicator } from '../ui/StatusIndicator';

interface AdminViewProps {
  lang: Language;
}

interface WhPermCell {
  warehouseId: string;
  canView: boolean;
  canPick: boolean;
  canPack: boolean;
  canManageStock: boolean;
  canSupervise: boolean;
  isDefault: boolean;
}

export const AdminView: React.FC<AdminViewProps> = ({ lang }) => {
  const t = useTranslation(lang);
  const [tab, setTab] = useState<'users' | 'warehouses' | 'matrix' | 'audit'>('users');
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [rolesData, setRolesData] = useState<{
    roles: Array<Record<string, unknown>>;
    permissions: Array<Record<string, unknown>>;
    rolePermissions: Array<{ role_id: string; permission_code: string }>;
  }>({ roles: [], permissions: [], rolePermissions: [] });

  // Warehouse permissions matrix (Anshas 1..4)
  const [whWarehouses, setWhWarehouses] = useState<Array<{ id: string; code: string; name: string; name_ar: string }>>([]);
  const [whUsers, setWhUsers] = useState<Array<{ id: string; name: string; email: string; role_name: string }>>([]);
  const [selectedWhUserId, setSelectedWhUserId] = useState('');
  const [whUserPerms, setWhUserPerms] = useState<Record<string, WhPermCell>>({});
  const [whMatrixRaw, setWhMatrixRaw] = useState<Array<Record<string, any>>>([]);

  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newUser, setNewUser] = useState({
    name: '',
    nameAr: '',
    email: '',
    password: '',
    roleId: 'ROLE-SALES-REP',
    defaultWarehouseId: 'WH-ANS1',
  });

  // Set password modal
  const [pwdTarget, setPwdTarget] = useState<Record<string, unknown> | null>(null);
  const [pwdVal, setPwdVal] = useState('');

  const hydrateUserWhGrid = (uid: string, warehouses: Array<{ id: string }>, rawMatrix: Array<Record<string, any>>) => {
    const map: Record<string, WhPermCell> = {};
    for (const w of warehouses) {
      const found = rawMatrix.find((m) => m.user_id === uid && m.warehouse_id === w.id);
      map[w.id] = {
        warehouseId: w.id,
        canView: found ? Number(found.can_view) === 1 : false,
        canPick: found ? Number(found.can_pick) === 1 : false,
        canPack: found ? Number(found.can_pack) === 1 : false,
        canManageStock: found ? Number(found.can_manage_stock) === 1 : false,
        canSupervise: found ? Number(found.can_supervise) === 1 : false,
        isDefault: found ? Number(found.is_default) === 1 : w.id === 'WH-ANS1',
      };
    }
    setWhUserPerms(map);
  };

  const load = async () => {
    setLoading(true);
    try {
      const [uRes, rRes, aRes, wpRes] = await Promise.all([
        apiRequest<{ users: Array<Record<string, unknown>> }>('/admin/users'),
        apiRequest<typeof rolesData>('/admin/roles'),
        apiRequest<{ logs: Array<Record<string, unknown>>; total: number }>(`/admin/audit-logs?page=${auditPage}&pageSize=15`),
        apiRequest<{
          users: Array<{ id: string; name: string; email: string; role_name: string }>;
          warehouses: Array<{ id: string; code: string; name: string; name_ar: string }>;
          matrix: Array<Record<string, any>>;
        }>('/admin/warehouse-permissions'),
      ]);
      setUsers(uRes.users || []);
      setRolesData(rRes);
      setAuditLogs(aRes.logs || []);
      setAuditTotal(aRes.total || 0);
      setWhWarehouses(wpRes.warehouses || []);
      setWhUsers(wpRes.users || []);
      setWhMatrixRaw(wpRes.matrix || []);
      const targetUid = selectedWhUserId || wpRes.users?.[0]?.id || '';
      if (targetUid) {
        setSelectedWhUserId(targetUid);
        hydrateUserWhGrid(targetUid, wpRes.warehouses || [], wpRes.matrix || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [auditPage]);

  const handleSelectWhUser = (uid: string) => {
    setSelectedWhUserId(uid);
    hydrateUserWhGrid(uid, whWarehouses, whMatrixRaw);
  };

  const handleSaveWhPermissions = async () => {
    if (!selectedWhUserId) return;
    setError('');
    setMsg('');
    try {
      await apiRequest(`/admin/warehouse-permissions/${selectedWhUserId}`, {
        method: 'PUT',
        body: { permissions: Object.values(whUserPerms) },
      });
      setMsg(lang === 'ar' ? 'تم حفظ صلاحيات المستودعات للمستخدم بنجاح.' : 'Anshas 1–4 warehouse permissions saved.');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update warehouse permissions');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/admin/users', { method: 'POST', body: newUser });
      setCreateOpen(false);
      setNewUser({ name: '', nameAr: '', email: '', password: '', roleId: 'ROLE-SALES-REP', defaultWarehouseId: 'WH-ANS1' });
      setMsg('User created successfully.');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwdTarget) return;
    setError('');
    try {
      await apiRequest(`/admin/users/${pwdTarget.id}/password`, { method: 'PATCH', body: { password: pwdVal } });
      setMsg(`Password configured for ${String(pwdTarget.email)}.`);
      setPwdTarget(null);
      setPwdVal('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to set password');
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navAdmin}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'إدارة حسابات الأقسام، صلاحيات مستودعات أنشاص 1–4، مصفوفة الصلاحيات، وسجل التدقيق'
              : 'Manage department accounts, Anshas 1–4 warehouse permission matrix, RBAC roles, and Audit Trail'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B] shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'إضافة مستخدم' : 'Create User'}</span>
          </button>
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}
      {msg && <div className="p-3 rounded-lg border border-green-200 bg-green-50 text-xs text-[#16A34A]">{msg}</div>}

      <div className="flex flex-wrap gap-2 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-2 shadow-xs">
        {[
          { id: 'users', label: lang === 'ar' ? 'المستخدمون وكلمات المرور' : 'Department Users' },
          { id: 'warehouses', label: lang === 'ar' ? 'صلاحيات مستودعات أنشاص 1–4' : 'Anshas 1–4 Warehouse Matrix' },
          { id: 'matrix', label: lang === 'ar' ? 'مصفوفة الصلاحيات' : 'RBAC Role Matrix' },
          { id: 'audit', label: lang === 'ar' ? 'سجل التدقيق الكامل' : 'Audit Logs' },
        ].map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => setTab(tb.id as typeof tab)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${tab === tb.id ? 'bg-[#0F172A] text-white' : 'bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'}`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {tab === 'users' && (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">User / Email</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Department</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Role</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Default Warehouse</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Password Status</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {users.map((u) => (
                  <tr key={String(u.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#0F172A]">{lang === 'ar' ? String(u.name_ar) : String(u.name)}</div>
                      <div className="font-mono text-[11px] text-[#64748B]">{String(u.email)}</div>
                    </td>
                    <td className="px-4 py-2.5">{String(u.department_name)}</td>
                    <td className="px-4 py-2.5 font-medium">{String(u.role_name)}</td>
                    <td className="px-4 py-2.5 font-mono text-[#64748B]">{String(u.default_warehouse_id || 'WH-ANS1')}</td>
                    <td className="px-4 py-2.5">
                      <StatusIndicator status={Number(u.has_password) === 1 ? 'Configured' : 'Pending Setup'} />
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusIndicator status={Number(u.is_active) === 1 ? 'Active' : 'Inactive'} />
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setPwdTarget(u);
                          setPwdVal('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded-lg hover:bg-[#F8FAFC]"
                      >
                        <KeyRound className="w-3 h-3 text-[#2563EB]" />
                        <span>{lang === 'ar' ? 'تعيين كلمة المرور' : 'Set Password'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'warehouses' && (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 space-y-4 text-xs shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E5E7EB]">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#2563EB]" />
              <span className="font-semibold text-[#0F172A]">
                {lang === 'ar' ? 'تحديد صلاحيات المستخدم لكل مستودع (أنشاص 1–4):' : 'Select User to Configure Anshas 1–4 Access:'}
              </span>
              <select
                value={selectedWhUserId}
                onChange={(e) => handleSelectWhUser(e.target.value)}
                className="px-3 py-1.5 border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] font-medium"
              >
                {whUsers.map((wu) => (
                  <option key={wu.id} value={wu.id}>
                    {wu.name} — {wu.role_name} ({wu.email})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleSaveWhPermissions}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#1E293B]"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'حفظ صلاحيات المستودعات' : 'Save Warehouse Permissions'}</span>
            </button>
          </div>

          <div className="overflow-x-auto border border-[#E5E7EB] rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Warehouse</th>
                  <th className="px-4 py-2.5 text-center font-semibold">Can View</th>
                  <th className="px-4 py-2.5 text-center font-semibold">Can Pick</th>
                  <th className="px-4 py-2.5 text-center font-semibold">Can Pack</th>
                  <th className="px-4 py-2.5 text-center font-semibold">Manage Stock</th>
                  <th className="px-4 py-2.5 text-center font-semibold">Supervise / Reverse</th>
                  <th className="px-4 py-2.5 text-center font-semibold">Default WH</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {whWarehouses.map((w) => {
                  const cell = whUserPerms[w.id] || {
                    warehouseId: w.id,
                    canView: false,
                    canPick: false,
                    canPack: false,
                    canManageStock: false,
                    canSupervise: false,
                    isDefault: false,
                  };
                  const toggleField = (field: keyof WhPermCell) => {
                    setWhUserPerms((prev) => {
                      const next = { ...prev };
                      if (field === 'isDefault') {
                        Object.keys(next).forEach((k) => {
                          next[k] = { ...next[k], isDefault: k === w.id };
                        });
                      } else {
                        next[w.id] = { ...cell, [field]: !cell[field] };
                      }
                      return next;
                    });
                  };

                  return (
                    <tr key={w.id} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-2.5 font-semibold text-[#0F172A]">
                        {lang === 'ar' ? w.name_ar : w.name} <span className="font-mono text-[#64748B]">({w.code})</span>
                      </td>
                      {(['canView', 'canPick', 'canPack', 'canManageStock', 'canSupervise'] as Array<keyof WhPermCell>).map((fld) => (
                        <td key={fld} className="px-4 py-2.5 text-center">
                          <input type="checkbox" checked={Boolean(cell[fld])} onChange={() => toggleField(fld)} />
                        </td>
                      ))}
                      <td className="px-4 py-2.5 text-center">
                        <input type="radio" name="defaultWh" checked={cell.isDefault} onChange={() => toggleField('isDefault')} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'matrix' && (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center gap-2 text-xs text-[#64748B]">
            <Shield className="w-4 h-4 text-[#2563EB]" />
            <span>Warehouse, Packing, and Shipping roles strictly exclude financial permissions (finance.read, finance.write, reports.finance).</span>
          </div>
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Role</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Department</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Granted Permissions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {rolesData.roles.map((r) => {
                  const granted = rolesData.rolePermissions.filter((rp) => rp.role_id === r.id).map((rp) => rp.permission_code);
                  return (
                    <tr key={String(r.id)} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-2.5 font-semibold text-[#0F172A]">{String(r.name)}</td>
                      <td className="px-4 py-2.5">{String(r.department_name)}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#64748B]">{granted.join(', ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Timestamp</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Module / Action</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Ref</th>
                  <th className="px-4 py-2.5 text-start font-semibold">User</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {auditLogs.map((l) => (
                  <tr key={String(l.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2 tabular-nums text-[#64748B]">{String(l.timestamp)}</td>
                    <td className="px-4 py-2 font-mono">{String(l.module)} · {String(l.action)}</td>
                    <td className="px-4 py-2 font-mono text-[#2563EB]">{String(l.entity_ref)}</td>
                    <td className="px-4 py-2">{String(l.user_name)} ({String(l.department)})</td>
                    <td className="px-4 py-2 text-[#64748B]">{String(l.details)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={auditPage} pageSize={15} total={auditTotal} onPageChange={setAuditPage} lang={lang} />
        </div>
      )}

      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'إنشاء حساب موظف' : 'Create User Account'}</h3>
              <button type="button" onClick={() => setCreateOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreateUser} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Name (EN)</label>
                  <input required value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Name (AR)</label>
                  <input required value={newUser.nameAr} onChange={(e) => setNewUser({ ...newUser, nameAr: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Corporate Email</label>
                <input type="email" required value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Role</label>
                  <select value={newUser.roleId} onChange={(e) => setNewUser({ ...newUser, roleId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                    {rolesData.roles.map((r) => (
                      <option key={String(r.id)} value={String(r.id)}>{String(r.name)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Default Warehouse</label>
                  <select value={newUser.defaultWarehouseId} onChange={(e) => setNewUser({ ...newUser, defaultWarehouseId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                    {whWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Initial Password (min 8 chars)</label>
                <input type="password" required minLength={8} value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{t.create}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {pwdTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-sm bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">Set Password — {String(pwdTarget.email)}</h3>
              <button type="button" onClick={() => setPwdTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleSetPassword} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">New Password (min 8 chars)</label>
                <input type="password" required minLength={8} value={pwdVal} onChange={(e) => setPwdVal(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPwdTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{t.save}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
