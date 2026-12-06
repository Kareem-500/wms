import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  History,
  Printer,
  RefreshCw,
  RotateCcw,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface PickingViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
  onPrintPicking: (orderNumber: string) => void;
}

export const PickingView: React.FC<PickingViewProps> = ({ user, lang, activeWarehouseId, onPrintPicking }) => {
  const t = useTranslation(lang);
  const [pickingOrders, setPickingOrders] = useState<Array<Record<string, any>>>([]);
  const [eligiblePickers, setEligiblePickers] = useState<Array<{ id: string; name: string; warehouse_id: string }>>([]);
  const [allocatedOrders, setAllocatedOrders] = useState<Array<Record<string, any>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  // Cumulative Pick Confirm Modal
  const [confirmTarget, setConfirmTarget] = useState<Record<string, any> | null>(null);
  const [pickDeltaQtys, setPickDeltaQtys] = useState<Record<string, number>>({});
  const [lineReasons, setLineReasons] = useState<Record<string, string>>({});
  const [allowPartial, setAllowPartial] = useState(false);

  // Supervisor Reassign & Reverse Modals
  const [reassignTarget, setReassignTarget] = useState<Record<string, any> | null>(null);
  const [reassignUserId, setReassignUserId] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  const [reverseTarget, setReverseTarget] = useState<Record<string, any> | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  // Audit / Transactions Modal
  const [auditTarget, setAuditTarget] = useState<Record<string, any> | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const wh = activeWarehouseId ? `?warehouseId=${activeWarehouseId}` : '';
      const [pkRes, ordRes] = await Promise.all([
        apiRequest<{
          pickingOrders: Array<Record<string, any>>;
          eligiblePickers: Array<{ id: string; name: string; warehouse_id: string }>;
        }>(`/picking${wh}`),
        apiRequest<{ orders: Array<Record<string, any>> }>(
          `/orders?status=Allocated&pageSize=50${activeWarehouseId ? `&warehouseId=${activeWarehouseId}` : ''}`
        ),
      ]);
      setPickingOrders(pkRes.pickingOrders || []);
      setEligiblePickers(pkRes.eligiblePickers || []);
      setAllocatedOrders(ordRes.orders || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load picking tasks');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeWarehouseId]);

  const handleCreatePickList = async (order: Record<string, any>, whId: string) => {
    setError('');
    setMsg('');
    try {
      const idempotencyKey = `CREATE-PK-${order.id}-${whId}-${Date.now()}`;
      const res = await apiRequest<{ pickingNumber: string; sessionNumber?: string }>('/picking/create', {
        method: 'POST',
        body: { orderId: order.id, warehouseId: whId, idempotencyKey },
      });
      setMsg(
        `Created single-warehouse paper pick list ${res.pickingNumber} (${whId}) attributed to ${user.name}. Status: NOT YET PICKED.`
      );
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create pick list');
    }
  };

  const handleClaim = async (pk: Record<string, any>) => {
    setError('');
    setMsg('');
    try {
      const res = await apiRequest<{ assignedPickerName: string }>(`/picking/${pk.id}/claim`, { method: 'POST' });
      setMsg(`Picking list ${pk.picking_number} claimed by authenticated operator ${res.assignedPickerName}.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Claim failed');
    }
  };

  const handleStartOrPrint = async (pk: Record<string, any>, markPrinted: boolean) => {
    setError('');
    try {
      await apiRequest(`/picking/${pk.id}/start`, {
        method: 'POST',
        body: { markPrinted },
      });
      if (markPrinted) {
        onPrintPicking(String(pk.sales_order_number));
      }
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Start picking failed');
    }
  };

  const openConfirmModal = (pk: Record<string, any>) => {
    const lines = (pk.lines as Array<Record<string, any>>) || [];
    const initQ: Record<string, number> = {};
    for (const l of lines) {
      const remaining = Math.max(0, Number(l.requested_qty) - Number(l.picked_qty || 0));
      initQ[String(l.id)] = remaining;
    }
    setPickDeltaQtys(initQ);
    setLineReasons({});
    setAllowPartial(false);
    setConfirmTarget(pk);
  };

  const submitConfirmPick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmTarget) return;
    setError('');
    try {
      const idempotencyKey = `PKCONF-${confirmTarget.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const res = await apiRequest<{ status: string; confirmedQty: number; remainingQty: number; attributedUser: string }>(
        `/picking/${confirmTarget.id}/confirm`,
        {
          method: 'POST',
          body: {
            pickDeltaQuantities: pickDeltaQtys,
            exceptionReasons: lineReasons,
            allowPartial,
            idempotencyKey,
          },
        }
      );
      setConfirmTarget(null);
      setMsg(
        `Confirmed +${res.confirmedQty} units by ${res.attributedUser} (${res.status}). Remaining: ${res.remainingQty}.`
      );
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirmation failed');
    }
  };

  const submitReassign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reassignTarget || !reassignUserId || !reassignReason.trim()) return;
    setError('');
    try {
      const res = await apiRequest<{ assignedPickerName: string }>(`/picking/${reassignTarget.id}/reassign`, {
        method: 'POST',
        body: { toUserId: reassignUserId, reason: reassignReason.trim() },
      });
      setReassignTarget(null);
      setReassignReason('');
      setMsg(`Reassigned ${reassignTarget.picking_number} to ${res.assignedPickerName}.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reassignment failed');
    }
  };

  const submitReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget || !reverseReason.trim()) return;
    setError('');
    try {
      const res = await apiRequest<{ reversedTotal: number; status: string }>(`/picking/${reverseTarget.id}/reverse`, {
        method: 'POST',
        body: { reason: reverseReason.trim() },
      });
      setReverseTarget(null);
      setReverseReason('');
      setMsg(`Reversed ${res.reversedTotal} picked units (${res.status}). Audit log recorded.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reversal failed');
    }
  };

  const canSupervise = user.permissions.includes('picking.supervise');

  return (
    <div className="space-y-5 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navPicking}</h1>
          <p className="text-xs text-[#64748B]">
            {t.rulePickNotice} · {lang === 'ar' ? 'المستخدم الموثق تلقائياً:' : 'Authenticated Picker:'}{' '}
            <strong className="text-[#0F172A]">{user.name}</strong> ({user.id})
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626] font-medium">{error}</div>}
      {msg && <div className="p-3 rounded-lg border border-green-200 bg-green-50 text-xs text-[#16A34A] font-medium">{msg}</div>}

      {/* Allocated Orders needing Single-Warehouse Picking Lists */}
      {allocatedOrders.length > 0 && (
        <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
          <div className="px-4 py-3 border-b border-[#E5E7EB] bg-[#F8FAFC]">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              {lang === 'ar'
                ? 'طلبات مخصصة جاهزة لإصدار إذن تجهيز مستقل لكل مستودع'
                : 'Allocated Orders Ready for Single-Warehouse Picking List Generation'}
            </h2>
          </div>
          <div className="divide-y divide-[#E5E7EB]">
            {allocatedOrders.map((o) => {
              const lines = (o.lines as Array<Record<string, any>>) || [];
              const whIds = Array.from(new Set(lines.map((l) => String(l.warehouse_id))));
              return (
                <div key={String(o.id)} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="font-mono font-bold text-[#0F172A]">{String(o.order_number)}</span>
                    <span className="mx-2 text-[#64748B]">·</span>
                    <span>{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</span>
                    {whIds.length > 1 && (
                      <span className="ms-2 text-[11px] font-semibold text-[#2563EB]">
                        ({lang === 'ar' ? 'مقسم على:' : 'Split Warehouses:'} {whIds.join(' + ')})
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {user.permissions.includes('picking.execute') &&
                      whIds.map((wh) => (
                        <button
                          key={wh}
                          type="button"
                          onClick={() => handleCreatePickList(o, wh)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#1E293B]"
                        >
                          <ClipboardList className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? `إنشاء إذن (${wh})` : `Create Pick List (${wh})`}</span>
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Active Picking Lists */}
      <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="px-4 py-3 border-b border-[#E5E7EB]">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {lang === 'ar'
              ? 'قائمة أذون التجهيز والتأكيد التراكمي (منع التكرار)'
              : 'Paper Picking Lists & Cumulative Duplicate-Proof Confirmation'}
          </h2>
        </div>
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Pick #</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.orderNo}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Authenticated Picker</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Ordered / Picked / Rem</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Printed</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {pickingOrders.map((pk) => {
                const lines = (pk.lines as Array<Record<string, any>>) || [];
                const totalReq = lines.reduce((s, l) => s + Number(l.requested_qty), 0);
                const totalPicked = lines.reduce((s, l) => s + Number(l.picked_qty || 0), 0);
                const totalRem = Math.max(0, totalReq - totalPicked);
                const isDone = totalRem === 0 && totalReq > 0;
                const whPickers = eligiblePickers.filter((ep) => ep.warehouse_id === pk.warehouse_id);

                return (
                  <tr key={String(pk.id)} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#172033]">{String(pk.picking_number)}</td>
                    <td className="px-4 py-2.5 font-mono text-[#2563EB]">{String(pk.sales_order_number)}</td>
                    <td className="px-4 py-2.5 font-medium">{String(pk.warehouse_name || pk.warehouse_id)}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#172033]">{String(pk.assigned_picker_name || pk.picker_name)}</div>
                      {pk.assigned_picker_id && (
                        <div className="font-mono text-[10px] text-[#64748B]">{String(pk.assigned_picker_id)}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      <span className="font-semibold">{totalReq}</span>
                      {' / '}
                      <span className="font-semibold text-[#16A34A]">{totalPicked}</span>
                      {' / '}
                      <span className={`font-semibold ${totalRem > 0 ? 'text-[#D97706]' : 'text-[#64748B]'}`}>{totalRem}</span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{String(pk.printed_count)}x</td>
                    <td className="px-4 py-2.5">
                      <StatusIndicator status={String(pk.status)} />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {user.permissions.includes('picking.execute') && (
                          <button
                            type="button"
                            onClick={() => handleStartOrPrint(pk, true)}
                            className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                          >
                            <Printer className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'طباعة' : 'Print List'}</span>
                          </button>
                        )}
                        {user.permissions.includes('picking.execute') && !isDone && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleClaim(pk)}
                              className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded bg-[#F7F8FA] hover:bg-[#E5E7EB]"
                            >
                              <UserCheck className="w-3 h-3 text-[#2563EB]" />
                              <span>{lang === 'ar' ? 'استلام' : 'Claim'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openConfirmModal(pk)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#16A34A] text-white font-medium hover:bg-green-700"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{totalPicked > 0 ? (lang === 'ar' ? 'تجهيز المتبقي' : 'Pick Remaining') : (lang === 'ar' ? 'تأكيد التجهيز' : 'Confirm Pick')}</span>
                            </button>
                          </>
                        )}
                        {canSupervise && !isDone && whPickers.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setReassignTarget(pk);
                              setReassignUserId(whPickers[0]?.id || '');
                              setReassignReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                          >
                            <Users className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'تحويل' : 'Reassign'}</span>
                          </button>
                        )}
                        {canSupervise && totalPicked > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setReverseTarget(pk);
                              setReverseReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded text-[#DC2626] hover:bg-red-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'عكس' : 'Reverse'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setAuditTarget(pk)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                          title="Picking Transactions & Reassignment History"
                        >
                          <History className="w-3 h-3 text-[#64748B]" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cumulative Physical Pick Confirmation Modal */}
      {confirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-3xl bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">
                  {lang === 'ar' ? 'تأكيد الكميات المجهزة تراكميًا' : 'Cumulative Floor Pick Confirmation'} — {String(confirmTarget.picking_number)}
                </h3>
                <div className="text-[11px] text-[#64748B]">
                  {lang === 'ar' ? 'المشغل الموثق:' : 'Authenticated Operator:'}{' '}
                  <strong className="text-[#172033]">{user.name}</strong> ({user.id}) · {String(confirmTarget.warehouse_id)}
                </div>
              </div>
              <button type="button" onClick={() => setConfirmTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitConfirmPick} className="p-5 space-y-4 text-xs">
              <table className="w-full border border-[#E5E7EB]">
                <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-3 py-2 text-start">Item / Bin</th>
                    <th className="px-3 py-2 text-start">Ordered</th>
                    <th className="px-3 py-2 text-start">Prev Picked</th>
                    <th className="px-3 py-2 text-start">Remaining</th>
                    <th className="px-3 py-2 text-start w-28">Pick Now</th>
                    <th className="px-3 py-2 text-start">Shortage / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {((confirmTarget.lines as Array<Record<string, any>>) || []).map((l) => {
                    const lid = String(l.id);
                    const ordered = Number(l.requested_qty);
                    const prevPicked = Number(l.picked_qty || 0);
                    const remaining = Math.max(0, ordered - prevPicked);
                    const pickNow = pickDeltaQtys[lid] ?? remaining;
                    const isShort = pickNow > 0 && pickNow < remaining;
                    return (
                      <tr key={lid}>
                        <td className="px-3 py-2">
                          <div className="font-mono font-semibold">{String(l.item_code)} · {String(l.location_code)}</div>
                          <div className="text-[11px] text-[#64748B]">{String(l.search_name)}</div>
                          {l.picked_by_name && (
                            <div className="text-[10px] text-[#64748B]">Last pick: {String(l.picked_by_name)}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 tabular-nums font-semibold">{ordered}</td>
                        <td className="px-3 py-2 tabular-nums font-semibold text-[#16A34A]">{prevPicked}</td>
                        <td className="px-3 py-2 tabular-nums font-bold text-[#D97706]">{remaining}</td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min={0}
                            max={remaining}
                            disabled={remaining === 0}
                            value={pickNow}
                            onChange={(e) =>
                              setPickDeltaQtys({
                                ...pickDeltaQtys,
                                [lid]: Math.min(remaining, Math.max(0, Number(e.target.value))),
                              })
                            }
                            className="w-full px-2 py-1 border border-[#E5E7EB] rounded tabular-nums disabled:bg-[#F7F8FA]"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            required={isShort && allowPartial}
                            value={lineReasons[lid] || ''}
                            onChange={(e) => setLineReasons({ ...lineReasons, [lid]: e.target.value })}
                            placeholder={isShort ? 'Required shortage reason...' : 'Optional'}
                            className="w-full px-2 py-1 border border-[#E5E7EB] rounded"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <label className="inline-flex items-center gap-2 text-xs text-[#172033]">
                <input type="checkbox" checked={allowPartial} onChange={(e) => setAllowPartial(e.target.checked)} />
                <span>
                  {lang === 'ar'
                    ? 'اعتماد كـ تجهيز جزئي (Partially Picked) مع بقاء الرصيد المتبقي مفتوحاً للتجهيز اللاحق'
                    : 'Authorize Partial Pick completion (keeps remaining unpicked units open for subsequent pickers)'}
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E5E7EB]">
                <button type="button" onClick={() => setConfirmTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#16A34A] text-white rounded font-medium">
                  {lang === 'ar' ? 'تأكيد واعتماد التجهيز' : 'Confirm Physical Pick'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supervisor Reassign Modal */}
      {reassignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">Reassign Picker — {String(reassignTarget.picking_number)}</h3>
              <button type="button" onClick={() => setReassignTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitReassign} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Authorized Picker in {String(reassignTarget.warehouse_id)}</label>
                <select
                  required
                  value={reassignUserId}
                  onChange={(e) => setReassignUserId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded"
                >
                  {eligiblePickers
                    .filter((ep) => ep.warehouse_id === reassignTarget.warehouse_id)
                    .map((ep) => (
                      <option key={ep.id} value={ep.id}>{ep.name}</option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Mandatory Reassignment Reason</label>
                <input
                  required
                  value={reassignReason}
                  onChange={(e) => setReassignReason(e.target.value)}
                  placeholder="Shift handover / floor reassignment..."
                  className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setReassignTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">Reassign</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supervisor Pick Reversal Modal */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#DC2626]">
                Reverse Picked Quantities — {String(reverseTarget.picking_number)}
              </h3>
              <button type="button" onClick={() => setReverseTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitReverse} className="p-5 space-y-3 text-xs">
              <p className="text-[#64748B]">
                Only un-packed units can be reversed by an authorized Warehouse Supervisor. A permanent negative transaction will be written to the Picking Ledger.
              </p>
              <div>
                <label className="block font-medium mb-1">Mandatory Reversal Reason</label>
                <input
                  required
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="Damaged pallet discovered before packing..."
                  className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setReverseTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#DC2626] text-white rounded font-medium">Confirm Pick Reversal</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transactions & Assignment History Modal */}
      {auditTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-3xl bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg max-h-[85vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                Picking Audit Trail — {String(auditTarget.picking_number)} ({String(auditTarget.sales_order_number)})
              </h3>
              <button type="button" onClick={() => setAuditTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <h4 className="font-semibold text-[#172033] mb-2">Pick Transactions Ledger</h4>
                <div className="border border-[#E5E7EB] rounded overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-3 py-2 text-start">Tx #</th>
                        <th className="px-3 py-2 text-start">Item</th>
                        <th className="px-3 py-2 text-start">Delta</th>
                        <th className="px-3 py-2 text-start">Cumulative</th>
                        <th className="px-3 py-2 text-start">User</th>
                        <th className="px-3 py-2 text-start">Reason</th>
                        <th className="px-3 py-2 text-start">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {((auditTarget.transactions as Array<Record<string, any>>) || []).length === 0 ? (
                        <tr><td colSpan={7} className="px-3 py-4 text-center text-[#64748B]">No floor pick transactions yet.</td></tr>
                      ) : (
                        ((auditTarget.transactions as Array<Record<string, any>>) || []).map((tx) => (
                          <tr key={String(tx.id)}>
                            <td className="px-3 py-2 font-mono">{String(tx.tx_number)}</td>
                            <td className="px-3 py-2 font-mono">{String(tx.item_code)}</td>
                            <td className={`px-3 py-2 tabular-nums font-bold ${Number(tx.qty_delta) < 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'}`}>
                              {Number(tx.qty_delta) > 0 ? `+${tx.qty_delta}` : tx.qty_delta}
                            </td>
                            <td className="px-3 py-2 tabular-nums">{String(tx.prev_picked_qty)} → {String(tx.new_picked_qty)} (Rem: {String(tx.remaining_after_qty)})</td>
                            <td className="px-3 py-2">{String(tx.user_name)}</td>
                            <td className="px-3 py-2 text-[#64748B]">{String(tx.reason || '')}</td>
                            <td className="px-3 py-2 tabular-nums text-[#64748B]">{String(tx.created_at)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h4 className="font-semibold text-[#172033] mb-2">Picker Assignment History</h4>
                <div className="border border-[#E5E7EB] rounded divide-y divide-[#E5E7EB]">
                  {((auditTarget.assignmentHistory as Array<Record<string, any>>) || []).length === 0 ? (
                    <div className="px-3 py-3 text-center text-[#64748B]">No reassignments recorded.</div>
                  ) : (
                    ((auditTarget.assignmentHistory as Array<Record<string, any>>) || []).map((ah) => (
                      <div key={String(ah.id)} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <strong>{String(ah.from_user_name || 'Unassigned')}</strong> → <strong>{String(ah.to_user_name)}</strong>
                          <span className="text-[#64748B] ms-2">({String(ah.reason)})</span>
                        </div>
                        <div className="text-[#64748B] tabular-nums">{String(ah.reassigned_by_name)} · {String(ah.reassigned_at)}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
