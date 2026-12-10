import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  ClipboardList,
  CloudOff,
  History,
  Printer,
  RefreshCw,
  RotateCcw,
  Send,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import {
  executeWithOfflineQueue,
  flushOfflineQueue,
  subscribeOfflineQueue,
} from '../../services/offlineQueue';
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

  // Offline Queue State
  const [offlineState, setOfflineState] = useState<{ count: number; online: boolean }>({ count: 0, online: true });
  const [syncingQueue, setSyncingQueue] = useState(false);

  // 4-Step Floor Execution Bar (Scan Bin -> Scan SKU -> Confirm Qty -> Post to GL)
  const binInputRef = useRef<HTMLInputElement>(null);
  const skuInputRef = useRef<HTMLInputElement>(null);
  const [floorBin, setFloorBin] = useState('');
  const [floorSku, setFloorSku] = useState('');
  const [floorQty, setFloorQty] = useState(1);
  const [floorTxType, setFloorTxType] = useState<'PICK_ISSUE' | 'PUTAWAY'>('PICK_ISSUE');
  const [floorOrderNo, setFloorOrderNo] = useState('');
  const [floorReason, setFloorReason] = useState('');
  const [floorPosting, setFloorPosting] = useState(false);

  // Cumulative Pick Confirm Modal
  const [confirmTarget, setConfirmTarget] = useState<Record<string, any> | null>(null);
  const [pickDeltaQtys, setPickDeltaQtys] = useState<Record<string, number>>({});
  const [lineReasons, setLineReasons] = useState<Record<string, string>>({});
  const [allowPartial, setAllowPartial] = useState(false);

  // Short-Pick Exception Modal (Freeze Bin -> Release Allocation -> Trigger Cycle Count -> Reroute)
  const [shortPickTarget, setShortPickTarget] = useState<Record<string, any> | null>(null);
  const [shortPickLineId, setShortPickLineId] = useState('');
  const [shortPickReason, setShortPickReason] = useState('');
  const [shortPicking, setShortPicking] = useState(false);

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

  useEffect(() => {
    const unsub = subscribeOfflineQueue((state) => {
      setOfflineState({ count: state.count, online: state.online });
    });
    return unsub;
  }, []);

  // F2 keyboard-first floor barcode focus shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        if (floorBin.trim() && skuInputRef.current) {
          skuInputRef.current.focus();
          skuInputRef.current.select();
        } else if (binInputRef.current) {
          binInputRef.current.focus();
          binInputRef.current.select();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [floorBin]);

  const handleSyncOfflineQueue = async () => {
    setSyncingQueue(true);
    setError('');
    try {
      const res = await flushOfflineQueue();
      setMsg(`Synced ${res.synced} queued floor operations. Remaining in queue: ${res.remaining}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Offline queue sync failed');
    } finally {
      setSyncingQueue(false);
    }
  };

  const handleFloorPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!floorBin.trim() || !floorSku.trim() || floorQty <= 0) return;
    setFloorPosting(true);
    setError('');
    setMsg('');
    try {
      const result = await executeWithOfflineQueue<{
        txNumber?: string;
        glEntryNumber?: string | null;
        binCode?: string;
        itemCode?: string;
        qty?: number;
        idempotentReplay?: boolean;
      }>('/wms/floor-post', {
        method: 'POST',
        label: `Floor ${floorTxType} ${floorQty}x ${floorSku.trim()} @ ${floorBin.trim()}`,
        body: {
          binCode: floorBin.trim(),
          skuOrBarcode: floorSku.trim(),
          qty: floorQty,
          txType: floorTxType,
          warehouseId: activeWarehouseId || undefined,
          orderNumber: floorOrderNo.trim() || undefined,
          reason: floorReason.trim() || undefined,
        },
      });

      if (result.queuedOffline) {
        setMsg(
          `OFFLINE MODE: Floor execution queued in IndexedDB (${result.idempotencyKey}). It will auto-sync in FIFO order once online.`
        );
      } else {
        setMsg(
          `Floor Execution Posted: ${result.txNumber} (${result.qty}x ${result.itemCode} @ ${result.binCode})${
            result.glEntryNumber ? ` · GL Entry ${result.glEntryNumber}` : ''
          }${result.idempotentReplay ? ' [Idempotent Replay]' : ''}`
        );
        await load();
      }
      setFloorSku('');
      setFloorQty(1);
      setFloorReason('');
      skuInputRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Floor execution post failed');
    } finally {
      setFloorPosting(false);
    }
  };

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

  const openShortPickModal = (pk: Record<string, any>, preferredLineId?: string) => {
    const lines = (pk.lines as Array<Record<string, any>>) || [];
    const openLines = lines.filter((l) => Number(l.requested_qty) - Number(l.picked_qty || 0) > 0);
    const chosenId = preferredLineId || (openLines[0]?.id ? String(openLines[0].id) : lines[0]?.id ? String(lines[0].id) : '');
    setShortPickLineId(chosenId);
    setShortPickReason('');
    setShortPickTarget(pk);
  };

  const submitShortPick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shortPickTarget || !shortPickLineId || !shortPickReason.trim()) return;
    setShortPicking(true);
    setError('');
    setMsg('');
    try {
      const res = await apiRequest<{
        frozenLocationCode: string;
        cycleCountTaskNumber: string | null;
        reroutedToBin: string | null;
        reroutedBatchCode: string | null;
        remainingQty: number;
      }>(`/picking/${shortPickTarget.id}/short-pick`, {
        method: 'POST',
        body: { pickingLineId: shortPickLineId, reason: shortPickReason.trim() },
      });
      setShortPickTarget(null);
      setConfirmTarget(null);
      setMsg(
        `Short-Pick Executed: Bin ${res.frozenLocationCode} FROZEN · Blind Cycle Count ${res.cycleCountTaskNumber || 'Created'} opened · ${
          res.reroutedToBin
            ? `Rerouted ${res.remainingQty} units to alternate FEFO bin ${res.reroutedToBin}${
                res.reroutedBatchCode ? ` (Batch ${res.reroutedBatchCode})` : ''
              }`
            : 'No alternate bin with full ATP available; line flagged for backorder'
        }.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Short-pick exception failed');
    } finally {
      setShortPicking(false);
    }
  };

  const submitConfirmPick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmTarget) return;
    setError('');
    try {
      const idempotencyKey = `PKCONF-${confirmTarget.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const res = await executeWithOfflineQueue<{
        status: string;
        confirmedQty: number;
        remainingQty: number;
        attributedUser: string;
      }>(`/picking/${confirmTarget.id}/confirm`, {
        method: 'POST',
        label: `Confirm Pick ${confirmTarget.picking_number}`,
        idempotencyKey,
        body: {
          pickDeltaQuantities: pickDeltaQtys,
          exceptionReasons: lineReasons,
          allowPartial,
          idempotencyKey,
        },
      });
      setConfirmTarget(null);
      if (res.queuedOffline) {
        setMsg(`OFFLINE MODE: Pick confirmation for ${confirmTarget.picking_number} queued in IndexedDB (${res.idempotencyKey}).`);
      } else {
        setMsg(
          `Confirmed +${res.confirmedQty} units by ${res.attributedUser} (${res.status}). Remaining: ${res.remainingQty}.`
        );
        load();
      }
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
  const canExecute = user.permissions.includes('picking.execute');

  const activeStep = !floorBin.trim() ? 1 : !floorSku.trim() ? 2 : floorQty <= 0 ? 3 : 4;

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
        <div className="flex items-center gap-2">
          {(!offlineState.online || offlineState.count > 0) && (
            <button
              type="button"
              onClick={handleSyncOfflineQueue}
              disabled={!offlineState.online || syncingQueue || offlineState.count === 0}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold rounded-lg bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] hover:bg-amber-100 disabled:opacity-60"
            >
              <CloudOff className="w-3.5 h-3.5" />
              <span>
                {!offlineState.online ? 'Offline' : 'Queued'}: {offlineState.count}
                {offlineState.online && offlineState.count > 0 ? (syncingQueue ? ' · Syncing...' : ' · Sync Now') : ''}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] text-[#334155] hover:bg-[#F8FAFC]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-[#FECACA] bg-[#FEE2E2] text-xs text-[#991B1B] font-medium">
          {error}
        </div>
      )}
      {msg && (
        <div className="p-3 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-xs text-[#166534] font-medium">
          {msg}
        </div>
      )}

      {/* 4-Step Keyboard-First Floor Execution Bar (Scan Bin -> Scan SKU -> Qty -> Post to GL) */}
      {canExecute && (
        <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-4 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center text-[#0F172A]">
                <Barcode className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  {lang === 'ar' ? 'تنفيذ المسح الأرضي الموحد (4 خطوات)' : '4-Step Floor Execution & Real-Time GL Posting'}
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  {lang === 'ar'
                    ? 'اختصار لوحة المفاتيح: اضغط F2 للتركيز على الماسح الضوئي. يعمل بدون إنترنت عبر IndexedDB.'
                    : 'Press F2 to jump straight to scanner input. Supports idempotent offline queuing.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
              {[
                { step: 1, label: '1. Scan Bin' },
                { step: 2, label: '2. Scan SKU / Barcode' },
                { step: 3, label: '3. Confirm Qty' },
                { step: 4, label: '4. Post to GL' },
              ].map((s) => {
                const done = activeStep > s.step;
                const current = activeStep === s.step;
                return (
                  <span
                    key={s.step}
                    className={`px-2.5 py-1 rounded-md border ${
                      done
                        ? 'bg-[#DCFCE7] border-[#BBF7D0] text-[#166534]'
                        : current
                          ? 'bg-[#0F172A] border-[#0F172A] text-white'
                          : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#64748B]'
                    }`}
                  >
                    {s.label}
                  </span>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleFloorPost} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end text-xs">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                1. Bin Code <span className="font-mono text-[10px] text-[#64748B]">(F2)</span>
              </label>
              <input
                ref={binInputRef}
                type="text"
                required
                value={floorBin}
                onChange={(e) => setFloorBin(e.target.value)}
                placeholder="e.g. ANS1-Z1-A01-R01-S1-B01"
                className="w-full h-9 px-2.5 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] font-mono text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#334155]"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">2. SKU or Barcode</label>
              <input
                ref={skuInputRef}
                type="text"
                required
                value={floorSku}
                onChange={(e) => setFloorSku(e.target.value)}
                placeholder="e.g. Item00001 or 6221001001001"
                className="w-full h-9 px-2.5 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] font-mono text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#334155]"
              />
            </div>

            <div className="md:col-span-1">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">3. Qty</label>
              <input
                type="number"
                min={1}
                required
                value={floorQty}
                onChange={(e) => setFloorQty(Math.max(1, Number(e.target.value)))}
                className="w-full h-9 px-2.5 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] tabular-nums font-semibold text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#334155]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">Movement Type</label>
              <select
                value={floorTxType}
                onChange={(e) => setFloorTxType(e.target.value as 'PICK_ISSUE' | 'PUTAWAY')}
                className="w-full h-9 px-2.5 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#334155]"
              >
                <option value="PICK_ISSUE">PICK_ISSUE (DR 5010 / CR 1300)</option>
                <option value="PUTAWAY">PUTAWAY (DR 1300 / CR 2010)</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">Order / Ref (Opt.)</label>
              <input
                type="text"
                value={floorOrderNo}
                onChange={(e) => setFloorOrderNo(e.target.value)}
                placeholder="SO-2026-0001"
                className="w-full h-9 px-2.5 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] font-mono text-[#0F172A] focus:bg-white focus:outline-none focus:border-[#334155]"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={floorPosting || !floorBin.trim() || !floorSku.trim()}
                className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-[#0F172A] text-white font-semibold hover:bg-[#334155] disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{floorPosting ? 'Posting...' : '4. Post Floor & GL'}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Allocated Orders needing Single-Warehouse Picking Lists */}
      {allocatedOrders.length > 0 && (
        <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden w-full">
          <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC]">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              {lang === 'ar'
                ? 'طلبات مخصصة جاهزة لإصدار إذن تجهيز مستقل لكل مستودع'
                : 'Allocated Orders Ready for Single-Warehouse Picking List Generation'}
            </h2>
          </div>
          <div className="divide-y divide-[#E2E8F0]">
            {allocatedOrders.map((o) => {
              const lines = (o.lines as Array<Record<string, any>>) || [];
              const whIds = Array.from(new Set(lines.map((l) => String(l.warehouse_id))));
              return (
                <div key={String(o.id)} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="font-mono font-bold text-[#0F172A]">{String(o.order_number)}</span>
                    <span className="mx-2 text-[#64748B]">·</span>
                    <span className="text-[#0F172A]">{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</span>
                    {whIds.length > 1 && (
                      <span className="ms-2 text-[11px] font-semibold text-[#334155]">
                        ({lang === 'ar' ? 'مقسم على:' : 'Split Warehouses:'} {whIds.join(' + ')})
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canExecute &&
                      whIds.map((wh) => (
                        <button
                          key={wh}
                          type="button"
                          onClick={() => handleCreatePickList(o, wh)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#334155]"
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
      <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden w-full">
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {lang === 'ar'
              ? 'قائمة أذون التجهيز والتأكيد التراكمي (منع التكرار)'
              : 'Paper Picking Lists & Cumulative Duplicate-Proof Confirmation'}
          </h2>
          <span className="text-[11px] text-[#64748B] tabular-nums">{pickingOrders.length} active lists</span>
        </div>
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Pick #</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.orderNo}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Target Bins / SKUs</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Authenticated Picker</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Ordered / Picked / Rem</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Printed</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {pickingOrders.map((pk) => {
                const lines = (pk.lines as Array<Record<string, any>>) || [];
                const totalReq = lines.reduce((s, l) => s + Number(l.requested_qty), 0);
                const totalPicked = lines.reduce((s, l) => s + Number(l.picked_qty || 0), 0);
                const totalRem = Math.max(0, totalReq - totalPicked);
                const isDone = totalRem === 0 && totalReq > 0;
                const whPickers = eligiblePickers.filter((ep) => ep.warehouse_id === pk.warehouse_id);

                return (
                  <tr key={String(pk.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(pk.picking_number)}</td>
                    <td className="px-4 py-2.5 font-mono text-[#334155] font-medium">{String(pk.sales_order_number)}</td>
                    <td className="px-4 py-2.5 font-medium text-[#0F172A]">{String(pk.warehouse_name || pk.warehouse_id)}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1 max-w-[230px]">
                        {lines.map((l) => (
                          <button
                            key={String(l.id)}
                            type="button"
                            onClick={() => {
                              setFloorBin(String(l.location_code || ''));
                              setFloorSku(String(l.item_code || ''));
                              setFloorQty(Math.max(1, Number(l.requested_qty) - Number(l.picked_qty || 0)));
                              setFloorOrderNo(String(pk.sales_order_number || ''));
                            }}
                            title="Load bin & SKU into 4-Step Floor Execution Bar"
                            className="px-1.5 py-0.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] font-mono text-[10px] text-[#334155]"
                          >
                            {String(l.item_code)}@{String(l.location_code)}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#0F172A]">{String(pk.assigned_picker_name || pk.picker_name)}</div>
                      {pk.assigned_picker_id && (
                        <div className="font-mono text-[10px] text-[#64748B]">{String(pk.assigned_picker_id)}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      <span className="font-semibold text-[#0F172A]">{totalReq}</span>
                      {' / '}
                      <span className="font-semibold text-[#166534]">{totalPicked}</span>
                      {' / '}
                      <span className={`font-semibold ${totalRem > 0 ? 'text-[#92400E]' : 'text-[#64748B]'}`}>{totalRem}</span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-[#64748B]">{String(pk.printed_count)}x</td>
                    <td className="px-4 py-2.5">
                      <StatusIndicator status={String(pk.status)} />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canExecute && (
                          <button
                            type="button"
                            onClick={() => handleStartOrPrint(pk, true)}
                            className="inline-flex items-center gap-1 px-2 py-1 border border-[#E2E8F0] rounded bg-[#FFFFFF] text-[#334155] hover:bg-[#F1F5F9]"
                          >
                            <Printer className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'طباعة' : 'Print List'}</span>
                          </button>
                        )}
                        {canExecute && !isDone && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleClaim(pk)}
                              className="inline-flex items-center gap-1 px-2 py-1 border border-[#E2E8F0] rounded bg-[#F8FAFC] text-[#334155] hover:bg-[#F1F5F9]"
                            >
                              <UserCheck className="w-3 h-3 text-[#334155]" />
                              <span>{lang === 'ar' ? 'استلام' : 'Claim'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openConfirmModal(pk)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0F172A] text-white font-medium hover:bg-[#334155]"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{totalPicked > 0 ? (lang === 'ar' ? 'تجهيز المتبقي' : 'Pick Remaining') : (lang === 'ar' ? 'تأكيد التجهيز' : 'Confirm Pick')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openShortPickModal(pk)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#FECACA] bg-[#FEE2E2] text-[#991B1B] font-medium hover:bg-red-100"
                              title="Short-Pick Exception: Freeze bin, open blind cycle count & reroute"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'عجز موقع' : 'Short-Pick'}</span>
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
                            className="inline-flex items-center gap-1 px-2 py-1 border border-[#E2E8F0] rounded bg-[#FFFFFF] text-[#334155] hover:bg-[#F1F5F9]"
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
                            className="inline-flex items-center gap-1 px-2 py-1 border border-[#FECACA] rounded bg-[#FFFFFF] text-[#991B1B] hover:bg-[#FEE2E2]"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'عكس' : 'Reverse'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setAuditTarget(pk)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-[#E2E8F0] rounded bg-[#FFFFFF] hover:bg-[#F1F5F9]"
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
          <div className="w-full max-w-3xl bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  {lang === 'ar' ? 'تأكيد الكميات المجهزة تراكميًا' : 'Cumulative Floor Pick Confirmation'} — {String(confirmTarget.picking_number)}
                </h3>
                <div className="text-[11px] text-[#64748B]">
                  {lang === 'ar' ? 'المشغل الموثق:' : 'Authenticated Operator:'}{' '}
                  <strong className="text-[#0F172A]">{user.name}</strong> ({user.id}) · {String(confirmTarget.warehouse_id)}
                </div>
              </div>
              <button type="button" onClick={() => setConfirmTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitConfirmPick} className="p-5 space-y-4 text-xs">
              <table className="w-full border border-[#E2E8F0]">
                <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-2 text-start">Item / Bin</th>
                    <th className="px-3 py-2 text-start">Ordered</th>
                    <th className="px-3 py-2 text-start">Prev Picked</th>
                    <th className="px-3 py-2 text-start">Remaining</th>
                    <th className="px-3 py-2 text-start w-28">Pick Now</th>
                    <th className="px-3 py-2 text-start">Shortage / Exception</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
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
                          <div className="font-mono font-semibold text-[#0F172A]">{String(l.item_code)} · {String(l.location_code)}</div>
                          <div className="text-[11px] text-[#64748B]">{String(l.search_name)}</div>
                          {l.picked_by_name && (
                            <div className="text-[10px] text-[#64748B]">Last pick: {String(l.picked_by_name)}</div>
                          )}
                        </td>
                        <td className="px-3 py-2 tabular-nums font-semibold">{ordered}</td>
                        <td className="px-3 py-2 tabular-nums font-semibold text-[#166534]">{prevPicked}</td>
                        <td className="px-3 py-2 tabular-nums font-bold text-[#92400E]">{remaining}</td>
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
                            className="w-full px-2 py-1 border border-[#E2E8F0] rounded tabular-nums disabled:bg-[#F8FAFC]"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              required={isShort && allowPartial}
                              value={lineReasons[lid] || ''}
                              onChange={(e) => setLineReasons({ ...lineReasons, [lid]: e.target.value })}
                              placeholder={isShort ? 'Required shortage reason...' : 'Optional'}
                              className="w-full px-2 py-1 border border-[#E2E8F0] rounded"
                            />
                            {remaining > 0 && (
                              <button
                                type="button"
                                onClick={() => openShortPickModal(confirmTarget, lid)}
                                className="shrink-0 px-2 py-1 rounded border border-[#FECACA] bg-[#FEE2E2] text-[#991B1B] font-medium hover:bg-red-100"
                                title="Freeze bin & reroute"
                              >
                                Freeze/Reroute
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <label className="inline-flex items-center gap-2 text-xs text-[#0F172A]">
                <input type="checkbox" checked={allowPartial} onChange={(e) => setAllowPartial(e.target.checked)} />
                <span>
                  {lang === 'ar'
                    ? 'اعتماد كـ تجهيز جزئي (Partially Picked) مع بقاء الرصيد المتبقي مفتوحاً للتجهيز اللاحق'
                    : 'Authorize Partial Pick completion (keeps remaining unpicked units open for subsequent pickers)'}
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
                <button type="button" onClick={() => setConfirmTarget(null)} className="px-3 py-1.5 border border-[#E2E8F0] rounded text-[#334155]">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#0F172A] text-white rounded font-medium hover:bg-[#334155]">
                  {lang === 'ar' ? 'تأكيد واعتماد التجهيز' : 'Confirm Physical Pick'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Short-Pick Exception Handling Modal (Freeze Bin + Release Allocation + Trigger Blind Cycle Count + Reroute) */}
      {shortPickTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-lg bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC] rounded-t-xl">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#991B1B]" />
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Short-Pick Bin Freeze & Reroute — {String(shortPickTarget.picking_number)}
                </h3>
              </div>
              <button type="button" onClick={() => setShortPickTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitShortPick} className="p-5 space-y-3 text-xs">
              <div className="p-3 rounded-lg border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E] leading-relaxed">
                This action atomically: (1) freezes the target bin (<span className="font-mono">is_frozen = TRUE</span>), (2) releases stale reservation, (3) opens an <span className="font-semibold">OPEN Blind Cycle Count</span> task, and (4) reroutes remaining units to an alternate valid FEFO bin.
              </div>
              <div>
                <label className="block font-semibold text-[#334155] mb-1">Affected Picking Line</label>
                <select
                  required
                  value={shortPickLineId}
                  onChange={(e) => setShortPickLineId(e.target.value)}
                  className="w-full px-2.5 py-2 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] font-mono"
                >
                  {((shortPickTarget.lines as Array<Record<string, any>>) || []).map((l) => {
                    const rem = Math.max(0, Number(l.requested_qty) - Number(l.picked_qty || 0));
                    return (
                      <option key={String(l.id)} value={String(l.id)}>
                        {String(l.item_code)} · Bin {String(l.location_code)} · Rem {rem} units
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#334155] mb-1">Mandatory Short-Pick Reason</label>
                <input
                  required
                  value={shortPickReason}
                  onChange={(e) => setShortPickReason(e.target.value)}
                  placeholder="Bin physically empty / damaged cartons / miscount..."
                  className="w-full px-2.5 py-2 border border-[#E2E8F0] rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
                <button type="button" onClick={() => setShortPickTarget(null)} className="px-3 py-1.5 border border-[#E2E8F0] rounded-lg text-[#334155]">{t.cancel}</button>
                <button
                  type="submit"
                  disabled={shortPicking || !shortPickLineId || !shortPickReason.trim()}
                  className="px-4 py-1.5 bg-[#991B1B] text-white rounded-lg font-medium hover:bg-red-800 disabled:opacity-50"
                >
                  {shortPicking ? 'Freezing & Rerouting...' : 'Freeze Bin & Reroute'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supervisor Reassign Modal */}
      {reassignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">Reassign Picker — {String(reassignTarget.picking_number)}</h3>
              <button type="button" onClick={() => setReassignTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitReassign} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Authorized Picker in {String(reassignTarget.warehouse_id)}</label>
                <select
                  required
                  value={reassignUserId}
                  onChange={(e) => setReassignUserId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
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
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setReassignTarget(null)} className="px-3 py-1.5 border border-[#E2E8F0] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#0F172A] text-white rounded font-medium">Reassign</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supervisor Pick Reversal Modal */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#991B1B]">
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
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setReverseTarget(null)} className="px-3 py-1.5 border border-[#E2E8F0] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#991B1B] text-white rounded font-medium">Confirm Pick Reversal</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transactions & Assignment History Modal */}
      {auditTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-3xl bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg max-h-[85vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Picking Audit Trail — {String(auditTarget.picking_number)} ({String(auditTarget.sales_order_number)})
              </h3>
              <button type="button" onClick={() => setAuditTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <h4 className="font-semibold text-[#0F172A] mb-2">Pick Transactions Ledger</h4>
                <div className="border border-[#E2E8F0] rounded overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E2E8F0]">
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
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {((auditTarget.transactions as Array<Record<string, any>>) || []).length === 0 ? (
                        <tr><td colSpan={7} className="px-3 py-4 text-center text-[#64748B]">No floor pick transactions yet.</td></tr>
                      ) : (
                        ((auditTarget.transactions as Array<Record<string, any>>) || []).map((tx) => (
                          <tr key={String(tx.id)}>
                            <td className="px-3 py-2 font-mono">{String(tx.tx_number)}</td>
                            <td className="px-3 py-2 font-mono">{String(tx.item_code)}</td>
                            <td className={`px-3 py-2 tabular-nums font-bold ${Number(tx.qty_delta) < 0 ? 'text-[#991B1B]' : 'text-[#166534]'}`}>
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
                <h4 className="font-semibold text-[#0F172A] mb-2">Picker Assignment History</h4>
                <div className="border border-[#E2E8F0] rounded divide-y divide-[#E2E8F0]">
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
