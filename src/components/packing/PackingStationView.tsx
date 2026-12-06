import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, PackageCheck, Printer, RefreshCw, ScanBarcode, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { scannerSound } from '../../services/sound';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface PackingStationViewProps {
  user: AuthUser;
  lang: Language;
  onPrintPacking: (orderNumber: string, docType: string) => void;
}

export const PackingStationView: React.FC<PackingStationViewProps> = ({ user, lang, onPrintPacking }) => {
  const t = useTranslation(lang);
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [recentScans, setRecentScans] = useState<Array<Record<string, unknown>>>([]);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [pendingCounts, setPendingCounts] = useState<Record<string, number>>({});
  const [scanFeedback, setScanFeedback] = useState<{ ok: boolean; result: string; message: string } | null>(null);
  const [weightKg, setWeightKg] = useState(12.5);
  const [dims, setDims] = useState({ l: 45, w: 35, h: 30 });
  const [overrideReason, setOverrideReason] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ orders: Array<Record<string, unknown>>; recentScans: Array<Record<string, unknown>> }>('/packing');
      const list = res.orders || [];
      setOrders(list);
      setRecentScans(res.recentScans || []);
      if (list.length > 0 && (!selectedOrderId || !list.some((o) => o.id === selectedOrderId))) {
        setSelectedOrderId(String(list[0].id));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const selectedOrder = orders.find((o) => String(o.id) === selectedOrderId) || null;

  const handleScan = async (rawCode?: string) => {
    const code = (rawCode ?? barcodeInput).trim();
    if (!code || !selectedOrder) return;
    setError('');

    const idempotencyKey = `${selectedOrder.id}-${code}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const res = await apiRequest<{
        success: boolean;
        result: string;
        message: string;
        item?: Record<string, unknown>;
      }>('/packing/scan', {
        method: 'POST',
        body: {
          orderId: selectedOrder.id,
          barcode: code,
          stationId: 'PACK-STN-01',
          idempotencyKey,
          pendingCounts,
        },
      });

      setScanFeedback({ ok: res.success, result: res.result, message: res.message });
      if (res.success && res.item) {
        scannerSound.playSuccessBeep();
        const pid = String(res.item.id);
        setPendingCounts((prev) => ({ ...prev, [pid]: (prev[pid] || 0) + 1 }));
      } else if (res.result === 'DUPLICATE') {
        scannerSound.playDuplicateWarning();
      } else {
        scannerSound.playErrorBuzz();
      }
      setBarcodeInput('');
      load();
      inputRef.current?.focus();
    } catch (err) {
      scannerSound.playErrorBuzz();
      setError(err instanceof Error ? err.message : 'Scan failed');
    }
  };

  const handleCreateCarton = async () => {
    if (!selectedOrder) return;
    setError('');
    const items = Object.entries(pendingCounts)
      .filter(([, q]) => q > 0)
      .map(([productId, quantity]) => ({ productId, quantity }));
    if (items.length === 0) {
      setError(lang === 'ar' ? 'قم بمسح قطعة واحدة على الأقل قبل إغلاق الطرد.' : 'Scan at least one valid item before sealing a carton.');
      return;
    }

    try {
      await apiRequest('/packing/cartons', {
        method: 'POST',
        body: {
          orderId: selectedOrder.id,
          items,
          weightKg,
          dimensionsCm: dims,
          stationId: 'PACK-STN-01',
        },
      });
      setPendingCounts({});
      setScanFeedback({ ok: true, result: 'CARTON_SEALED', message: 'Carton sealed and recorded in database.' });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Carton creation failed');
    }
  };

  const handleCompletePacking = async () => {
    if (!selectedOrder) return;
    setError('');
    try {
      await apiRequest(`/packing/${selectedOrder.id}/complete`, {
        method: 'POST',
        body: { overrideReason: overrideReason.trim() || undefined },
      });
      setOverrideReason('');
      setScanFeedback({ ok: true, result: 'COMPLETED', message: `Order ${String(selectedOrder.order_number)} Packed & Ready to Ship.` });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Packing completion blocked');
    }
  };

  const lines = (selectedOrder?.lines as Array<Record<string, unknown>>) || [];
  const cartons = (selectedOrder?.cartons as Array<Record<string, unknown>>) || [];

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navPacking}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'محطة المسح الضوئي وتغليف الطرود مع منع التكرار والأصناف الخاطئة والكميات الزائدة'
              : 'Industrial USB barcode scanning, 800ms duplicate guard, carton weighing, and mismatch blocking'}
          </p>
        </div>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626] font-medium">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {/* Left: Batch Order Queue */}
        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E7EB]">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              {lang === 'ar' ? 'الطلبات الجاهزة للتعبئة' : 'Picked Orders Queue'} ({orders.length})
            </h2>
          </div>
          <div className="divide-y divide-[#E5E7EB] max-h-[540px] overflow-y-auto">
            {orders.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#64748B]">{t.noRecords}</div>
            ) : (
              orders.map((o) => (
                <button
                  key={String(o.id)}
                  type="button"
                  onClick={() => {
                    setSelectedOrderId(String(o.id));
                    setPendingCounts({});
                    setScanFeedback(null);
                  }}
                  className={`w-full text-start px-4 py-3 hover:bg-[#F7F8FA] transition-colors ${
                    String(o.id) === selectedOrderId ? 'bg-[#F7F8FA]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-[#2563EB]">{String(o.order_number)}</span>
                    <StatusIndicator status={String(o.status)} />
                  </div>
                  <div className="text-xs text-[#172033] mt-1">{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right: Active Scanning & Carton Workbench */}
        <div className="lg:col-span-3 space-y-4">
          {selectedOrder ? (
            <>
              {/* Scanner Input Card */}
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 space-y-3 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ScanBarcode className="w-4 h-4 text-[#2563EB]" />
                    <span className="text-sm font-semibold text-[#0F172A]">
                      {String(selectedOrder.order_number)} — {lang === 'ar' ? 'مسح الباركود' : 'Barcode Scanner Wedge'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusIndicator status={String(selectedOrder.status)} />
                    {user.permissions.includes('print.execute') && (
                      <>
                        <button
                          type="button"
                          onClick={() => onPrintPacking(String(selectedOrder.order_number), 'packing_list')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded-lg hover:bg-[#F8FAFC]"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'بيان التعبئة' : 'Packing List'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onPrintPacking(String(selectedOrder.order_number), 'carton_labels')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded-lg hover:bg-[#F8FAFC]"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'ملصقات الطرود' : 'Carton Labels'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleScan();
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    ref={inputRef}
                    type="text"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder={lang === 'ar' ? 'امسح الباركود أو اكتب كود الصنف...' : 'Scan EAN-13 barcode or Item code (Enter)...'}
                    className="flex-1 min-w-48 px-3 py-2 text-sm font-mono border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                  <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F172A] text-white rounded-lg hover:bg-[#1E293B]">
                    {lang === 'ar' ? 'تسجيل مسح' : 'Verify Scan'}
                  </button>
                </form>

                {scanFeedback && (
                  <div
                    className={`p-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
                      scanFeedback.ok
                        ? 'bg-green-50 border-green-200 text-[#16A34A]'
                        : 'bg-red-50 border-red-200 text-[#DC2626]'
                    }`}
                  >
                    {scanFeedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                    <span>{scanFeedback.message}</span>
                  </div>
                )}

                {/* Order Lines & Scan Counts */}
                <div className="overflow-x-auto border border-[#E5E7EB] rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-3 py-2.5 text-start font-semibold">{t.itemCode}</th>
                        <th className="px-3 py-2.5 text-start font-semibold">{t.barcode}</th>
                        <th className="px-3 py-2.5 text-start font-semibold">Ordered</th>
                        <th className="px-3 py-2.5 text-start font-semibold">Picked</th>
                        <th className="px-3 py-2.5 text-start font-semibold">Packed</th>
                        <th className="px-3 py-2.5 text-start font-semibold">In Draft Carton</th>
                        <th className="px-3 py-2.5 text-start font-semibold">Quick Scan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {lines.map((l) => {
                        const pid = String(l.product_id);
                        const draft = pendingCounts[pid] || 0;
                        return (
                          <tr key={String(l.id)}>
                            <td className="px-3 py-2">
                              <div className="font-mono font-semibold">{String(l.item_code)}</div>
                              <div className="text-[11px] text-[#64748B]">{String(l.search_name)}</div>
                            </td>
                            <td className="px-3 py-2 font-mono">{String(l.barcode)}</td>
                            <td className="px-3 py-2 tabular-nums">{String(l.ordered_qty)}</td>
                            <td className="px-3 py-2 tabular-nums font-medium">{String(l.picked_qty)}</td>
                            <td className="px-3 py-2 tabular-nums font-bold text-[#16A34A]">{String(l.packed_qty)}</td>
                            <td className="px-3 py-2 tabular-nums font-bold text-[#2563EB]">+{draft}</td>
                            <td className="px-3 py-2">
                              <button
                                type="button"
                                onClick={() => handleScan(String(l.barcode))}
                                className="px-2 py-1 border border-[#E5E7EB] rounded hover:bg-[#F7F8FA]"
                              >
                                +1 Scan
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Carton Sealing Controls */}
                <div className="pt-2 border-t border-[#E5E7EB] flex flex-wrap items-end justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <div>
                      <label className="block text-[11px] text-[#64748B] mb-1">Weight (kg)</label>
                      <input type="number" step="0.1" value={weightKg} onChange={(e) => setWeightKg(Number(e.target.value))} className="w-20 px-2 py-1 border border-[#E5E7EB] rounded tabular-nums" />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#64748B] mb-1">L × W × H (cm)</label>
                      <div className="flex items-center gap-1">
                        <input type="number" value={dims.l} onChange={(e) => setDims({ ...dims, l: Number(e.target.value) })} className="w-12 px-1.5 py-1 border border-[#E5E7EB] rounded tabular-nums" />
                        <input type="number" value={dims.w} onChange={(e) => setDims({ ...dims, w: Number(e.target.value) })} className="w-12 px-1.5 py-1 border border-[#E5E7EB] rounded tabular-nums" />
                        <input type="number" value={dims.h} onChange={(e) => setDims({ ...dims, h: Number(e.target.value) })} className="w-12 px-1.5 py-1 border border-[#E5E7EB] rounded tabular-nums" />
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCreateCarton}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
                  >
                    <PackageCheck className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'إغلاق الطرد الحالي' : 'Seal Draft Carton'}</span>
                  </button>
                </div>
              </div>

              {/* Sealed Cartons & Complete Packing */}
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 space-y-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    {lang === 'ar' ? 'الطرود المغلقة' : 'Sealed Cartons'} ({cartons.length})
                  </h3>
                </div>
                {cartons.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {cartons.map((c) => (
                      <div key={String(c.id)} className="p-2.5 border border-[#E5E7EB] rounded-lg bg-[#F8FAFC] text-xs">
                        <div className="font-mono font-semibold text-[#0F172A]">{String(c.carton_number)}</div>
                        <div className="text-[#64748B] mt-0.5 tabular-nums">
                          {String(c.weight_kg)} kg · {String(c.length_cm)}×{String(c.width_cm)}×{String(c.height_cm)} cm
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {selectedOrder.status !== 'Packed' && selectedOrder.status !== 'Ready to Ship' && (
                  <div className="pt-3 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2">
                    {user.permissions.includes('packing.override') && (
                      <div className="flex items-center gap-2 flex-1 min-w-56">
                        <ShieldAlert className="w-4 h-4 text-[#D97706] shrink-0" />
                        <input
                          type="text"
                          value={overrideReason}
                          onChange={(e) => setOverrideReason(e.target.value)}
                          placeholder={lang === 'ar' ? 'سبب استثناء المشرف (عند وجود فرق كميات فقط)...' : 'Supervisor override reason (only if mismatch)...'}
                          className="w-full px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded-lg"
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleCompletePacking}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#16A34A] text-white hover:bg-green-700"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{lang === 'ar' ? 'اعتماد التعبئة وتحويل للشحن' : 'Complete Packing & Stage for Ship'}</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-8 text-center text-xs text-[#64748B] shadow-xs">
              {lang === 'ar' ? 'اختر طلبًا مجهزًا من القائمة للبدء في المسح والتغليف.' : 'Select a picked order from the queue to start scanning & packing.'}
            </div>
          )}

          {/* Recent Scan Events Log */}
          <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
            <div className="px-4 py-2.5 border-b border-[#E5E7EB] bg-[#F1F5F9]">
              <h3 className="text-xs font-semibold text-[#0F172A]">{lang === 'ar' ? 'سجل محطة الباركود الأخير' : 'Recent Scan Event Log'}</h3>
            </div>
            <div className="max-h-48 overflow-y-auto divide-y divide-[#E5E7EB]">
              {recentScans.slice(0, 12).map((ev) => (
                <div key={String(ev.id)} className="px-4 py-2 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-medium">{String(ev.barcode)}</span>
                    <span className="mx-2 text-[#64748B]">·</span>
                    <span className="text-[#64748B] truncate">{String(ev.message)}</span>
                  </div>
                  <StatusIndicator status={String(ev.result)} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
