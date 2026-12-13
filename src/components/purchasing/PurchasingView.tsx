import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck2, PackagePlus, Plus, Printer, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { StatusIndicator } from '../ui/StatusIndicator';

interface PurchasingViewProps {
  user: AuthUser;
  lang: Language;
  onPrintReceivingReport?: (poNumber: string, docType?: 'warehouse_receiving_report' | 'container_receiving_inspection') => void;
}

function getMatchBadgeClasses(status: string): string {
  switch (status) {
    case 'MATCHED':
      return 'bg-[#DCFCE7] border-[#BBF7D0] text-[#166534]';
    case 'WITHIN_TOLERANCE':
      return 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]';
    case 'VARIANCE_HOLD':
      return 'bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]';
    default:
      return 'bg-[#F1F5F9] border-[#CBD5E1] text-[#334155]';
  }
}

export const PurchasingView: React.FC<PurchasingViewProps> = ({ user, lang, onPrintReceivingReport }) => {
  const t = useTranslation(lang);
  const [activeTab, setActiveTab] = useState<'pos' | 'threeWay'>('pos');
  const [pos, setPos] = useState<Array<Record<string, unknown>>>([]);
  const [suppliers, setSuppliers] = useState<Array<Record<string, unknown>>>([]);
  const [products, setProducts] = useState<Array<Record<string, unknown>>>([]);
  const [warehouses, setWarehouses] = useState<Array<Record<string, unknown>>>([]);
  const [matches, setMatches] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  // Create PO Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ supplierId: 'SUP-001', warehouseId: 'WH-ANS1', productId: 'ITEM-001', quantity: 25 });

  // 3-Way Match Modal
  const [matchModalOpen, setMatchModalOpen] = useState(false);
  const [matchForm, setMatchForm] = useState({
    purchaseOrderId: '',
    invoiceNumber: '',
    invoiceAmount: '',
    approveWithinTolerance: true,
  });

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') || user.departmentCode === 'Sales' || user.departmentCode === 'Administration' || user.departmentCode === 'Management');

  const canMatch = user.permissions.includes('purchasing.execute') || user.permissions.includes('finance.write');
  const canApproveVariance = user.permissions.includes('finance.write');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [poRes, pRes, wRes, twRes] = await Promise.all([
        apiRequest<{ purchaseOrders: Array<Record<string, unknown>>; suppliers: Array<Record<string, unknown>> }>('/purchasing'),
        apiRequest<{ products: Array<Record<string, unknown>> }>('/products'),
        apiRequest<{ warehouses: Array<Record<string, unknown>> }>('/warehouses'),
        apiRequest<{ matches: Array<Record<string, unknown>> }>('/purchasing/three-way-match'),
      ]);
      const loadedPos = poRes.purchaseOrders || [];
      setPos(loadedPos);
      setSuppliers(poRes.suppliers || []);
      setProducts(pRes.products || []);
      setWarehouses(wRes.warehouses || []);
      setMatches(twRes.matches || []);
      if (loadedPos.length > 0 && !matchForm.purchaseOrderId) {
        setMatchForm((prev) => ({ ...prev, purchaseOrderId: String(loadedPos[0].id) }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load purchasing data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      const res = await apiRequest<{ poNumber: string }>('/purchasing', {
        method: 'POST',
        body: { supplierId: form.supplierId, warehouseId: form.warehouseId, lines: [{ productId: form.productId, quantity: form.quantity }] },
      });
      setModalOpen(false);
      setMsg(`Created Purchase Order ${res.poNumber}.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create PO');
    }
  };

  const handleReceive = async (poId: string) => {
    setError('');
    setMsg('');
    try {
      const res = await apiRequest<{ grnRef: string }>(`/purchasing/${poId}/receive`, { method: 'POST' });
      setMsg(`Goods Receipt ${res.grnRef} posted to Receiving Bin, Inventory Asset Ledger (1300), and AP Clearing (2010).`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Receiving failed');
    }
  };

  const handleCreateThreeWayMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      const res = await apiRequest<{ invoiceNumber: string; matchStatus: string }>('/purchasing/three-way-match', {
        method: 'POST',
        body: {
          purchaseOrderId: matchForm.purchaseOrderId,
          invoiceNumber: matchForm.invoiceNumber.trim() || undefined,
          invoiceAmount: Number(matchForm.invoiceAmount),
          approveWithinTolerance: matchForm.approveWithinTolerance,
        },
      });
      setMatchModalOpen(false);
      setMatchForm((prev) => ({ ...prev, invoiceNumber: '', invoiceAmount: '' }));
      setMsg(`3-Way Match recorded for ${res.invoiceNumber}: Status ${res.matchStatus}.`);
      setActiveTab('threeWay');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '3-Way Match submission failed');
    }
  };

  const handleApproveVariance = async (id: string, invNo: string) => {
    setError('');
    setMsg('');
    try {
      await apiRequest(`/purchasing/three-way-match/${id}/approve`, { method: 'POST' });
      setMsg(`Variance override approved for vendor invoice ${invNo}.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval override failed');
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navPurchasing}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'أوامر الشراء واستلام البضائع بالمستودعات والمطابقة الثلاثية مع دفتر الحسابات'
              : 'Purchase Orders, Warehouse GRN Putaway & PO / GRN / Vendor Invoice 3-Way Match'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canMatch && (
            <button
              type="button"
              onClick={() => {
                if (!matchForm.purchaseOrderId && pos.length > 0) {
                  setMatchForm((prev) => ({ ...prev, purchaseOrderId: String(pos[0].id) }));
                }
                setMatchModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'مطابقة فاتورة مورد' : '+ Match Vendor Invoice'}</span>
            </button>
          )}
          {user.permissions.includes('purchasing.execute') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium rounded-lg bg-[#0F172A] text-white hover:bg-[#334155] shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'أمر شراء جديد' : 'Create Purchase Order'}</span>
            </button>
          )}
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] text-[#334155] hover:bg-[#F8FAFC]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg border border-[#FECACA] bg-[#FEE2E2] text-xs text-[#991B1B] font-medium">{error}</div>}
      {msg && <div className="p-3 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-xs text-[#166534] font-medium">{msg}</div>}

      {/* Enterprise 2-Tab Switcher */}
      <div className="inline-flex items-center p-1 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('pos')}
          className={`px-3.5 py-1.5 rounded-md font-semibold transition-colors ${
            activeTab === 'pos' ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs' : 'text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          {lang === 'ar' ? 'أوامر الشراء والاستلام' : 'Purchase Orders & GRN'} ({pos.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('threeWay')}
          className={`px-3.5 py-1.5 rounded-md font-semibold transition-colors ${
            activeTab === 'threeWay' ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs' : 'text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          {lang === 'ar' ? 'المطابقة الثلاثية (PO / GRN / Invoice)' : '3-Way Match (PO / GRN / Invoice)'} ({matches.length})
        </button>
      </div>

      {activeTab === 'pos' ? (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">PO #</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'المورد' : 'Supplier'}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.warehouse}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.date}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.amount}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {pos.map((po) => (
                  <tr key={String(po.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(po.po_number)}</td>
                    <td className="px-4 py-2.5 text-[#0F172A]">{lang === 'ar' ? String(po.supplier_name_ar) : String(po.supplier_name)}</td>
                    <td className="px-4 py-2.5 text-[#334155] font-medium">{String(po.warehouse_id)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-[#64748B]">{String(po.order_date)}</td>
                    <td className="px-4 py-2.5"><FinancialCell value={po.total_amount} canView={canViewFinance} /></td>
                    <td className="px-4 py-2.5"><StatusIndicator status={String(po.status)} /></td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!['Received', 'Fully Received'].includes(String(po.status)) && user.permissions.includes('purchasing.execute') && (
                          <button
                            type="button"
                            onClick={() => handleReceive(String(po.id))}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#334155]"
                          >
                            <PackagePlus className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'استلام بالمستودع (GRN)' : 'Receive Goods'}</span>
                          </button>
                        )}
                        {['Received', 'Fully Received', 'Partially Received'].includes(String(po.status)) &&
                          onPrintReceivingReport &&
                          user.permissions.includes('print.execute') && (
                            <>
                              <button
                                type="button"
                                onClick={() => onPrintReceivingReport(String(po.po_number), 'warehouse_receiving_report')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[#334155] font-medium hover:bg-[#F8FAFC]"
                              >
                                <Printer className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'تقرير الاستلام' : 'Receiving Report'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onPrintReceivingReport(String(po.po_number), 'container_receiving_inspection')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] font-medium hover:bg-[#F1F5F9]"
                              >
                                <Printer className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'فحص الحاوية' : 'Inspection'}</span>
                              </button>
                            </>
                          )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#0F172A]" />
              <span className="text-xs font-semibold text-[#0F172A]">
                Automated 3-Way Verification Ledger (PO Amount vs GRN Valuation vs Vendor Invoice)
              </span>
            </div>
            <span className="text-[11px] text-[#64748B]">Tolerance Threshold: max(50 EGP, 2% PO)</span>
          </div>
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">Vendor Invoice #</th>
                  <th className="px-4 py-2.5 text-start font-semibold">PO #</th>
                  <th className="px-4 py-2.5 text-start font-semibold">GRN Ref</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Supplier</th>
                  <th className="px-4 py-2.5 text-start font-semibold">PO Amount</th>
                  <th className="px-4 py-2.5 text-start font-semibold">GRN Amount</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Invoice Amount</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Variance</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Match Status</th>
                  <th className="px-4 py-2.5 text-start font-semibold">Approved By</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {matches.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-6 text-center text-[#64748B]">
                      No 3-Way Match records yet.
                    </td>
                  </tr>
                ) : (
                  matches.map((m) => {
                    const status = String(m.match_status || 'VARIANCE_HOLD');
                    const needsOverride = status === 'VARIANCE_HOLD' || status === 'WITHIN_TOLERANCE';
                    return (
                      <tr key={String(m.id)} className="hover:bg-[#F8FAFC]">
                        <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(m.invoice_number)}</td>
                        <td className="px-4 py-2.5 font-mono text-[#334155]">{String(m.po_number)}</td>
                        <td className="px-4 py-2.5 font-mono text-[#64748B]">{String(m.grn_ref || 'GRN-PENDING')}</td>
                        <td className="px-4 py-2.5 text-[#0F172A]">{lang === 'ar' ? String(m.supplier_name_ar) : String(m.supplier_name)}</td>
                        <td className="px-4 py-2.5"><FinancialCell value={m.po_amount} canView={canViewFinance} /></td>
                        <td className="px-4 py-2.5"><FinancialCell value={m.grn_amount} canView={canViewFinance} /></td>
                        <td className="px-4 py-2.5"><FinancialCell value={m.invoice_amount} canView={canViewFinance} /></td>
                        <td className="px-4 py-2.5"><FinancialCell value={m.variance_amount} canView={canViewFinance} /></td>
                        <td className="px-4 py-2.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getMatchBadgeClasses(status)}`}>
                            {status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-[#64748B]">{m.approved_by ? String(m.approved_by) : '—'}</td>
                        <td className="px-4 py-2.5">
                          {needsOverride && canApproveVariance && (
                            <button
                              type="button"
                              onClick={() => handleApproveVariance(String(m.id), String(m.invoice_number))}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#334155]"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Approve Variance</span>
                            </button>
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
      )}

      {/* Create PO Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">{lang === 'ar' ? 'إنشاء أمر شراء' : 'Create Purchase Order'}</h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreatePO} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Supplier</label>
                <select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded">
                  {suppliers.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Receiving Warehouse</label>
                <select value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded">
                  {warehouses.map((w) => <option key={String(w.id)} value={String(w.id)}>{String(w.code)}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Product</label>
                <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded">
                  {products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)} — {String(p.search_name)}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Order Qty</label>
                <input type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded tabular-nums" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 border border-[#E2E8F0] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#0F172A] text-white rounded font-medium">{t.create}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3-Way Match Vendor Invoice Modal */}
      {matchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">Match Vendor Invoice (3-Way Check)</h3>
              <button type="button" onClick={() => setMatchModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreateThreeWayMatch} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1 text-[#334155]">Purchase Order</label>
                <select
                  required
                  value={matchForm.purchaseOrderId}
                  onChange={(e) => setMatchForm({ ...matchForm, purchaseOrderId: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded bg-[#F8FAFC]"
                >
                  {pos.map((po) => (
                    <option key={String(po.id)} value={String(po.id)}>
                      {String(po.po_number)} · {String(po.supplier_name)} ({String(po.status)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1 text-[#334155]">Vendor Invoice Number (Optional auto-seq)</label>
                <input
                  type="text"
                  value={matchForm.invoiceNumber}
                  onChange={(e) => setMatchForm({ ...matchForm, invoiceNumber: e.target.value })}
                  placeholder="VINV-2026-0009"
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1 text-[#334155]">Vendor Invoice Amount (EGP)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0.01}
                  required
                  value={matchForm.invoiceAmount}
                  onChange={(e) => setMatchForm({ ...matchForm, invoiceAmount: e.target.value })}
                  placeholder="e.g. 25000.00"
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded tabular-nums"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-[#334155]">
                <input
                  type="checkbox"
                  checked={matchForm.approveWithinTolerance}
                  onChange={(e) => setMatchForm({ ...matchForm, approveWithinTolerance: e.target.checked })}
                />
                <span>Auto-post GL tolerance adjustment if within tolerance</span>
              </label>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
                <button type="button" onClick={() => setMatchModalOpen(false)} className="px-3 py-1.5 border border-[#E2E8F0] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#0F172A] text-white rounded font-medium">Run 3-Way Match</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
