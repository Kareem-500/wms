import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Lock, Plus, Printer, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { CenteredSpinner } from '../ui/LoadingSpinner';
import { PaginationBar } from '../ui/PaginationBar';
import { StatusIndicator } from '../ui/StatusIndicator';

interface InventoryLedgerViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
  onOpenPrint?: (refs: string | string[], docType: string, titleHint?: string) => void;
}

interface LedgerDrawerData {
  product: Record<string, unknown>;
  ledger: Array<Record<string, unknown>>;
  journalEntries: Array<Record<string, unknown>>;
  batches: Array<Record<string, unknown>>;
  locationHistory?: Array<Record<string, unknown>>;
}

export const InventoryLedgerView: React.FC<InventoryLedgerViewProps> = ({ user, lang, activeWarehouseId, onOpenPrint }) => {
  const t = useTranslation(lang);
  const [tab, setTab] = useState<'balances' | 'ledger'>('balances');
  const [inventory, setInventory] = useState<Array<Record<string, unknown>>>([]);
  const [transactions, setTransactions] = useState<Array<Record<string, unknown>>>([]);
  const [txTotal, setTxTotal] = useState(0);
  const [txPage, setTxPage] = useState(1);
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(true);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Slide-over Ledger & GL Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerData, setDrawerData] = useState<LedgerDrawerData | null>(null);

  // Adjust / Block Modal
  const [modalMode, setModalMode] = useState<'adjust' | 'block' | null>(null);
  const [selectedRow, setSelectedRow] = useState<Record<string, unknown> | null>(null);
  const [qtyInput, setQtyInput] = useState(5);
  const [reasonInput, setReasonInput] = useState('');

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') || user.departmentCode === 'Sales' || user.departmentCode === 'Administration' || user.departmentCode === 'Management');

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (activeWarehouseId) qs.set('warehouseId', activeWarehouseId);
      if (search.trim()) qs.set('search', search.trim());
      const [invRes, txRes] = await Promise.all([
        apiRequest<{ inventory: Array<Record<string, unknown>> }>(`/inventory?${qs.toString()}`),
        apiRequest<{ transactions: Array<Record<string, unknown>>; total: number }>(`/inventory/transactions?page=${txPage}&pageSize=15`),
      ]);
      setInventory(invRes.inventory || []);
      setTransactions(txRes.transactions || []);
      setTxTotal(txRes.total || 0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeWarehouseId, search, txPage]);

  const openLedgerDrawer = async (productId: string) => {
    setDrawerOpen(true);
    setDrawerLoading(true);
    setDrawerData(null);
    try {
      const qs = activeWarehouseId ? `?warehouseId=${encodeURIComponent(activeWarehouseId)}` : '';
      const res = await apiRequest<LedgerDrawerData>(`/inventory/${encodeURIComponent(productId)}/ledger${qs}`);
      setDrawerData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load product ledger');
    } finally {
      setDrawerLoading(false);
    }
  };

  const kpis = useMemo(() => {
    const onHand = inventory.reduce((s, r) => s + Number(r.on_hand_qty ?? r.physical_qty ?? 0), 0);
    const allocated = inventory.reduce((s, r) => s + Number(r.allocated_qty ?? r.reserved_qty ?? 0), 0);
    const quarantine = inventory.reduce((s, r) => s + Number(r.quarantine_qty ?? r.blocked_qty ?? 0), 0);
    const atp = inventory.reduce((s, r) => s + Number(r.atp_qty ?? r.available_qty ?? 0), 0);
    return {
      bins: inventory.length,
      onHand,
      allocated,
      quarantine,
      atp,
    };
  }, [inventory]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const submitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRow || !reasonInput.trim()) return;
    setError('');
    try {
      if (modalMode === 'adjust') {
        await apiRequest('/inventory/adjust', {
          method: 'POST',
          body: {
            productId: selectedRow.product_id,
            warehouseId: selectedRow.warehouse_id,
            locationId: selectedRow.location_id,
            quantityDelta: qtyInput,
            reason: reasonInput.trim(),
            idempotencyKey: `ADJ-${selectedRow.id}-${Date.now()}`,
          },
        });
      } else if (modalMode === 'block') {
        await apiRequest('/inventory/block', {
          method: 'POST',
          body: {
            productId: selectedRow.product_id,
            warehouseId: selectedRow.warehouse_id,
            locationId: selectedRow.location_id,
            quantity: qtyInput,
            reason: reasonInput.trim(),
          },
        });
      }
      setModalMode(null);
      setReasonInput('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    }
  };

  return (
    <div className="space-y-4 w-full">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navInventory}</h1>
          <div className="inline-flex border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] p-0.5">
            <button
              type="button"
              onClick={() => setTab('balances')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'balances' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {lang === 'ar' ? 'أرصدة المواقع والـ ATP' : 'Stock Balances & ATP'}
            </button>
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === 'ledger' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {lang === 'ar' ? 'دفتر حركات المخزون غير القابل للتعديل' : 'Immutable Ledger'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#475569]" />
            <span>{t.filterBy}</span>
          </button>

          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#475569] ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>

          {onOpenPrint && user.permissions.includes('print.execute') && (
            <button
              type="button"
              onClick={() => onOpenPrint(activeWarehouseId || 'ALL', 'stock_transaction_report', activeWarehouseId || 'All Warehouses')}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <Printer className="w-3.5 h-3.5 text-[#475569]" />
              <span>{lang === 'ar' ? 'تقرير الحركات' : 'Stock Report'}</span>
            </button>
          )}

          {user.permissions.includes('warehouse.write') && inventory[0] && (
            <button
              type="button"
              onClick={() => {
                setSelectedRow(inventory[0]);
                setModalMode('adjust');
                setQtyInput(5);
                setReasonInput('');
              }}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'تسوية مخزنية' : 'Adjust Inventory'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 5-Column Divided KPI Strip */}
      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x rtl:divide-x-reverse divide-[#E2E8F0]">
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'خطوط التخزين' : 'Total Bin Lines'}</div>
          <div className="text-xl font-bold text-[#0F172A] mt-1 tabular-nums">{kpis.bins}</div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'الرصيد الفعلي' : 'On-Hand Qty'}</div>
          <div className="text-xl font-bold text-[#0F172A] mt-1 tabular-nums">{kpis.onHand.toLocaleString('en-US')}</div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'المحجوز للطلبات' : 'Allocated Qty'}</div>
          <div className="text-xl font-bold text-[#334155] mt-1 tabular-nums">{kpis.allocated.toLocaleString('en-US')}</div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'حجر / تالف' : 'Quarantine Qty'}</div>
          <div className="text-xl font-bold text-[#92400E] mt-1 tabular-nums">{kpis.quarantine.toLocaleString('en-US')}</div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">{lang === 'ar' ? 'المتاح للتعهد (ATP)' : 'Available-to-Promise (ATP)'}</div>
          <div className="text-xl font-bold text-[#166534] mt-1 tabular-nums">{kpis.atp.toLocaleString('en-US')}</div>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg border border-[#FECACA] bg-[#FEE2E2] text-xs text-[#991B1B]">{error}</div>}

      {showFilters && (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute start-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={lang === 'ar' ? 'بحث بكود الصنف، الباركود، أو موقع التخزين...' : 'Search SKU, item name, barcode, or bin...'}
              className="w-full h-9 ps-9 pe-3 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:bg-[#FFFFFF] focus:border-[#94A3B8]"
            />
          </div>
          <span className="text-xs text-[#64748B] tabular-nums">
            {lang === 'ar' ? `${inventory.length} سجل مخزني · اضغط على أي صف لعرض دفتر القيود` : `${inventory.length} location balances · Click Ledger to inspect paired GL entries`}
          </span>
        </div>
      )}

      {tab === 'balances' ? (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden w-full">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs text-start">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.itemCode}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.itemName}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Warehouse / Bin</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">FEFO Batch / Exp</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">On-Hand</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Allocated</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Quarantine</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">ATP</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Valuation</th>
                  <th className="px-4 py-3 text-end font-semibold text-[11px]">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {inventory.map((row) => {
                  const rowId = String(row.id);
                  const expanded = expandedIds.includes(rowId);
                  const atp = Number(row.atp_qty ?? row.available_qty ?? 0);
                  const frozen = Number(row.is_frozen) === 1 || Number(row.location_blocked) === 1;
                  const quar = Number(row.quarantine_qty ?? row.blocked_qty ?? 0);

                  return (
                    <React.Fragment key={rowId}>
                      <tr className={`hover:bg-[#F8FAFC] transition-colors ${expanded ? 'bg-[#F8FAFC]' : ''}`}>
                        <td className="px-4 py-3 font-mono font-semibold text-[#0F172A]">{String(row.item_code)}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#0F172A]">{lang === 'ar' ? String(row.name_ar) : String(row.search_name)}</div>
                          <div className="text-[11px] text-[#64748B] font-mono">
                            {String(row.tracking_mode || 'FEFO')} · GL {String(row.inventory_account_code || '1300')}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[#334155]">
                          <div>{String(row.warehouse_id)} · {String(row.location_code)}</div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F1F5F9] border border-[#E2E8F0] text-[#475569]">
                              {String(row.location_type || 'PICKING')}
                            </span>
                            {frozen && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FEE2E2] border border-[#FECACA] text-[#991B1B] font-semibold">
                                FROZEN
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-[#334155]">
                          <div>{row.batch_code ? String(row.batch_code) : '—'}</div>
                          <div className="text-[#64748B] tabular-nums">{row.expiry_date ? String(row.expiry_date) : 'No Expiry'}</div>
                        </td>
                        <td className="px-4 py-3 tabular-nums font-semibold text-[#0F172A]">{String(row.on_hand_qty ?? row.physical_qty)}</td>
                        <td className="px-4 py-3 tabular-nums font-medium text-[#334155]">{String(row.allocated_qty ?? row.reserved_qty)}</td>
                        <td className="px-4 py-3 tabular-nums font-medium text-[#92400E]">{quar}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-bold tabular-nums ${
                              atp <= 0
                                ? 'bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]'
                                : frozen
                                ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]'
                                : 'bg-[#DCFCE7] border-[#BBF7D0] text-[#166534]'
                            }`}
                          >
                            {atp}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <FinancialCell value={row.stock_valuation} canView={canViewFinance} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openLedgerDrawer(String(row.product_id))}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E2E8F0] rounded-md bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#0F172A] font-medium"
                              title={lang === 'ar' ? 'دفتر القيود' : 'Open Ledger Drawer'}
                            >
                              <BookOpen className="w-3 h-3 text-[#475569]" />
                              <span>{lang === 'ar' ? 'الدفتر' : 'Ledger'}</span>
                            </button>
                            {user.permissions.includes('warehouse.write') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedRow(row);
                                    setModalMode('adjust');
                                    setQtyInput(5);
                                    setReasonInput('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 border border-[#E2E8F0] rounded-md bg-[#FFFFFF] hover:bg-[#F8FAFC]"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>{lang === 'ar' ? 'تسوية' : 'Adjust'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedRow(row);
                                    setModalMode('block');
                                    setQtyInput(1);
                                    setReasonInput('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 border border-[#FDE68A] rounded-md bg-[#FEF3C7] text-[#92400E]"
                                >
                                  <Lock className="w-3 h-3" />
                                  <span>{lang === 'ar' ? 'حجر' : 'Quarantine'}</span>
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleExpand(rowId)}
                              className="p-1.5 rounded-md hover:bg-[#E2E8F0]/60 text-[#64748B] hover:text-[#0F172A]"
                            >
                              {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {expanded && (
                        <tr className="bg-[#F8FAFC]">
                          <td colSpan={10} className="px-6 py-4 border-b border-[#E2E8F0]">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-3.5 space-y-1.5">
                                <div className="text-[11px] font-semibold text-[#64748B]">
                                  {lang === 'ar' ? 'معلومات الصنف والـ FEFO' : 'SKU & FEFO Batch Policy'}
                                </div>
                                <div className="text-xs font-semibold text-[#0F172A]">
                                  {lang === 'ar' ? String(row.name_ar) : String(row.search_name)}
                                </div>
                                <div className="text-[11px] font-mono text-[#64748B]">
                                  Code: {String(row.item_code)} · Batch: {String(row.batch_code || 'N/A')}
                                </div>
                              </div>

                              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-3.5 space-y-1.5">
                                <div className="text-[11px] font-semibold text-[#64748B]">
                                  {lang === 'ar' ? 'المستودع والخانة التخزينية' : 'Warehouse & Bin Metadata'}
                                </div>
                                <div className="text-xs font-mono font-semibold text-[#0F172A]">{String(row.warehouse_id)} · {String(row.location_code)}</div>
                                <div className="text-[11px] font-mono text-[#64748B]">
                                  Type: {String(row.location_type || 'PICKING')} · Velocity: {String(row.velocity_class || 'B')}
                                </div>
                              </div>

                              <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-3.5 space-y-2">
                                <div className="text-[11px] font-semibold text-[#64748B]">
                                  {lang === 'ar' ? 'معادلة المتاح للتعهد (ATP)' : 'Stock Separation Formula (ATP = On-Hand − Alloc − Quar)'}
                                </div>
                                <div className="grid grid-cols-4 gap-2 text-xs tabular-nums">
                                  <div>
                                    <div className="text-[10px] text-[#64748B]">On-Hand</div>
                                    <div className="font-bold text-[#0F172A]">{String(row.on_hand_qty ?? row.physical_qty)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#64748B]">Alloc</div>
                                    <div className="font-bold text-[#334155]">{String(row.allocated_qty ?? row.reserved_qty)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#64748B]">Quar</div>
                                    <div className="font-bold text-[#92400E]">{quar}</div>
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-[#64748B]">ATP</div>
                                    <div className="font-bold text-[#166534]">{atp}</div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden w-full">
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs text-start">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">TX #</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.date}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.itemCode}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Dir</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Type</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.qty}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Reference</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">User</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {transactions.map((tx) => {
                  const qtyNum = Number(tx.quantity);
                  const dir = String(tx.direction || (qtyNum < 0 ? 'OUT' : 'IN'));
                  return (
                    <tr key={String(tx.id)} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-3 font-mono font-medium text-[#0F172A]">{String(tx.tx_number)}</td>
                      <td className="px-4 py-3 tabular-nums text-[#64748B]">{String(tx.timestamp)}</td>
                      <td className="px-4 py-3 font-mono">{String(tx.product_code)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                            dir === 'IN'
                              ? 'bg-[#DCFCE7] border-[#BBF7D0] text-[#166534]'
                              : dir === 'OUT' || dir === 'FREEZE'
                              ? 'bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]'
                              : 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]'
                          }`}
                        >
                          {dir}
                        </span>
                      </td>
                      <td className="px-4 py-3">{String(tx.warehouse_id)}</td>
                      <td className="px-4 py-3 font-mono text-[11px]">{String(tx.tx_type)}</td>
                      <td className={`px-4 py-3 tabular-nums font-bold ${qtyNum < 0 ? 'text-[#991B1B]' : 'text-[#166534]'}`}>
                        {qtyNum > 0 ? `+${qtyNum}` : String(qtyNum)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#64748B]">{String(tx.ref_doc_number)}</td>
                      <td className="px-4 py-3 text-[#64748B]">{String(tx.user_name)}</td>
                      <td className="px-4 py-3 text-[#64748B]">
                        <div className="flex items-center justify-between gap-2">
                          <span>{String(tx.reason)}</span>
                          {String(tx.tx_type) === 'ADJUSTMENT' && onOpenPrint && user.permissions.includes('print.execute') && (
                            <button
                              type="button"
                              onClick={() => onOpenPrint(String(tx.tx_number), 'inventory_adjustment', String(tx.ref_doc_number || tx.tx_number))}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-[#0F172A] text-[11px] font-medium shrink-0"
                            >
                              <Printer className="w-3 h-3" />
                              <span>{t.print}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar page={txPage} pageSize={15} total={txTotal} onPageChange={setTxPage} lang={lang} />
        </div>
      )}

      {/* Right Slide-Over Ledger & GL Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35">
          <div className="flex-1" onClick={() => setDrawerOpen(false)} />
          <div className="w-full max-w-2xl bg-[#FFFFFF] border-s border-[#E2E8F0] h-full flex flex-col shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] bg-[#F1F5F9] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A]">
                  {lang === 'ar' ? 'سجل الصنف المزدوج ودفتر الأستاذ' : 'Immutable Inventory & GL Ledger Drawer'}
                </h2>
                {drawerData?.product && (
                  <p className="text-xs text-[#64748B] mt-0.5 font-mono">
                    {String(drawerData.product.code)} — {String(drawerData.product.search_name)}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setDrawerOpen(false)} className="p-1.5 rounded-lg hover:bg-[#E2E8F0] text-[#475569]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {drawerLoading ? (
                <CenteredSpinner size="md" />
              ) : drawerData ? (
                <>
                  {/* FEFO Batches */}
                  <div>
                    <h3 className="font-semibold text-[#0F172A] mb-2">
                      {lang === 'ar' ? 'الدفعات ومعدلات الصلاحية (FEFO)' : 'Active FEFO Batches & ATP Breakdown'}
                    </h3>
                    <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                          <tr>
                            <th className="px-3 py-2 text-start">Batch</th>
                            <th className="px-3 py-2 text-start">Expiry (FEFO)</th>
                            <th className="px-3 py-2 text-start">Bin</th>
                            <th className="px-3 py-2 text-end">On-Hand</th>
                            <th className="px-3 py-2 text-end">Alloc</th>
                            <th className="px-3 py-2 text-end">ATP</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {drawerData.batches.map((b, idx) => (
                            <tr key={`${String(b.id)}-${idx}`}>
                              <td className="px-3 py-2 font-mono font-semibold">{String(b.batch_code)}</td>
                              <td className="px-3 py-2 tabular-nums">{String(b.expiry_date || '—')}</td>
                              <td className="px-3 py-2 font-mono">{String(b.location_code || 'Unassigned')}</td>
                              <td className="px-3 py-2 text-end tabular-nums">{String(b.on_hand_qty ?? 0)}</td>
                              <td className="px-3 py-2 text-end tabular-nums">{String(b.allocated_qty ?? 0)}</td>
                              <td className="px-3 py-2 text-end tabular-nums font-bold text-[#166534]">{String(b.atp_qty ?? 0)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Paired Inventory Ledger */}
                  <div>
                    <h3 className="font-semibold text-[#0F172A] mb-2">
                      {lang === 'ar' ? 'قيود الحركات المخزنية (Append-Only)' : 'Append-Only Inventory Ledger Entries'}
                    </h3>
                    <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                          <tr>
                            <th className="px-3 py-2 text-start">TX #</th>
                            <th className="px-3 py-2 text-start">Dir</th>
                            <th className="px-3 py-2 text-start">Type</th>
                            <th className="px-3 py-2 text-end">Qty</th>
                            <th className="px-3 py-2 text-start">Bin / Ref</th>
                            <th className="px-3 py-2 text-start">Timestamp</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {drawerData.ledger.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-4 text-center text-[#64748B]">No movement history recorded yet.</td>
                            </tr>
                          ) : (
                            drawerData.ledger.map((tx) => (
                              <tr key={String(tx.id)}>
                                <td className="px-3 py-2 font-mono">{String(tx.tx_number)}</td>
                                <td className="px-3 py-2 font-semibold">{String(tx.direction || (Number(tx.quantity) < 0 ? 'OUT' : 'IN'))}</td>
                                <td className="px-3 py-2 font-mono text-[11px]">{String(tx.tx_type)}</td>
                                <td className={`px-3 py-2 text-end tabular-nums font-bold ${Number(tx.quantity) < 0 ? 'text-[#991B1B]' : 'text-[#166534]'}`}>
                                  {Number(tx.quantity) > 0 ? `+${String(tx.quantity)}` : String(tx.quantity)}
                                </td>
                                <td className="px-3 py-2 font-mono text-[#475569]">
                                  {String(tx.dest_bin_code || tx.source_bin_code || tx.ref_doc_number)}
                                </td>
                                <td className="px-3 py-2 tabular-nums text-[#64748B]">{String(tx.timestamp)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Complete Location Traceability History */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="font-semibold text-[#0F172A]">
                        {lang === 'ar' ? 'سجل تتبع المواقع الكامل (غير قابل للتعديل)' : 'Complete Location Traceability History (Immutable)'}
                      </h3>
                      {onOpenPrint && Boolean(drawerData.product?.code) && user.permissions.includes('print.execute') && (
                        <button
                          type="button"
                          onClick={() => onOpenPrint(String(drawerData.product.code), 'stock_transaction_report', String(drawerData.product.code))}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-[11px] font-medium text-[#0F172A]"
                        >
                          <Printer className="w-3 h-3" />
                          <span>{lang === 'ar' ? 'طباعة السجل' : 'Print Item History'}</span>
                        </button>
                      )}
                    </div>
                    <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                      <table className="w-full text-[11px]">
                        <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                          <tr>
                            <th className="px-2.5 py-2 text-start">Date / Time</th>
                            <th className="px-2.5 py-2 text-start">Type</th>
                            <th className="px-2.5 py-2 text-start">Source → Dest</th>
                            <th className="px-2.5 py-2 text-end">Qty</th>
                            <th className="px-2.5 py-2 text-start">Ref / Employee</th>
                            <th className="px-2.5 py-2 text-start">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {!drawerData.locationHistory || drawerData.locationHistory.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-4 text-center text-[#64748B]">No location movements recorded for this item yet.</td>
                            </tr>
                          ) : (
                            drawerData.locationHistory.map((m) => (
                              <tr key={String(m.id)}>
                                <td className="px-2.5 py-1.5 tabular-nums text-[#64748B]">
                                  {String(m.movement_date)} {String(m.movement_time || '').slice(0, 5)}
                                </td>
                                <td className="px-2.5 py-1.5 font-mono font-semibold text-[#0F172A]">{String(m.movement_type)}</td>
                                <td className="px-2.5 py-1.5 font-mono">
                                  {String(m.source_warehouse_id || 'EXT')}/{String(m.source_location_code || '—')} → {String(m.dest_warehouse_id || 'EXT')}/{String(m.dest_location_code || '—')}
                                </td>
                                <td className="px-2.5 py-1.5 text-end tabular-nums font-bold">{String(m.quantity)}</td>
                                <td className="px-2.5 py-1.5 text-[#475569]">
                                  <div className="font-mono">{String(m.reference_number || m.movement_number)}</div>
                                  <div className="text-[10px] text-[#64748B]">{String(m.employee_name)}</div>
                                </td>
                                <td className="px-2.5 py-1.5"><StatusIndicator status={String(m.movement_status)} /></td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Paired Double-Entry GL Journal Entries */}
                  <div>
                    <h3 className="font-semibold text-[#0F172A] mb-2">
                      {lang === 'ar' ? 'القيود المحاسبية المرتبطة (DR / CR)' : 'Linked Double-Entry GL Postings (DR / CR)'}
                    </h3>
                    {!canViewFinance ? (
                      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#64748B]">
                        {lang === 'ar'
                          ? 'القيم المالية مخفية حسب صلاحيات قسم المستودعات.'
                          : 'Financial GL amounts are restricted for Warehouse/Floor roles by RBAC.'}
                      </div>
                    ) : drawerData.journalEntries.length === 0 ? (
                      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#64748B]">
                        No GL entries linked to recent movements for this SKU yet.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {drawerData.journalEntries.map((je) => (
                          <div key={String(je.id)} className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                            <div className="px-3 py-2 bg-[#F1F5F9] border-b border-[#E2E8F0] flex items-center justify-between">
                              <span className="font-mono font-semibold text-[#0F172A]">
                                {String(je.entry_number)} · {String(je.ref_number)}
                              </span>
                              <span className="text-[#64748B]">{String(je.description)}</span>
                            </div>
                            <table className="w-full text-xs">
                              <tbody className="divide-y divide-[#E2E8F0]">
                                {((je.lines as Array<Record<string, unknown>>) || []).map((jl) => (
                                  <tr key={String(jl.id)}>
                                    <td className="px-3 py-1.5 font-mono w-20">{String(jl.account_code)}</td>
                                    <td className="px-3 py-1.5">{String(jl.account_name)}</td>
                                    <td className="px-3 py-1.5 text-end w-28">
                                      {Number(jl.debit) > 0 ? <FinancialCell value={jl.debit} canView={canViewFinance} /> : '—'}
                                    </td>
                                    <td className="px-3 py-1.5 text-end w-28">
                                      {Number(jl.credit) > 0 ? <FinancialCell value={jl.credit} canView={canViewFinance} /> : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {modalMode && selectedRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                {modalMode === 'adjust' ? (lang === 'ar' ? 'تسوية كمية المخزون' : 'Stock Adjustment') : lang === 'ar' ? 'حجر كمية مخزنية' : 'Quarantine Stock Quantity'}
              </h3>
              <button type="button" onClick={() => setModalMode(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitModal} className="p-5 space-y-3 text-xs">
              <div className="p-2.5 bg-[#F8FAFC] rounded-lg border border-[#E2E8F0]">
                <div className="font-mono font-semibold text-[#0F172A]">{String(selectedRow.item_code)} · {String(selectedRow.location_code)}</div>
                <div className="text-[#64748B] mt-0.5">{String(selectedRow.search_name)}</div>
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">
                  {modalMode === 'adjust' ? (lang === 'ar' ? 'التغير في الكمية (+/-)' : 'Quantity Delta (+/-)') : lang === 'ar' ? 'الكمية المراد حجرها' : 'Quantity to Quarantine'}
                </label>
                <input
                  type="number"
                  required
                  value={qtyInput}
                  onChange={(e) => setQtyInput(Number(e.target.value))}
                  className="w-full px-3 py-1.5 border border-[#E2E8F0] rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-[#0F172A] mb-1">{lang === 'ar' ? 'السبب الإلزامي' : 'Mandatory Reason'}</label>
                <input
                  type="text"
                  required
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  className="w-full px-3 py-1.5 border border-[#E2E8F0] rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalMode(null)} className="px-3 py-1.5 border border-[#E2E8F0] rounded-lg">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#0F172A] text-white rounded-lg font-medium hover:bg-[#1E293B]">{t.submit}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
