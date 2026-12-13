import React, { useEffect, useState } from 'react';
import { apiRequest, formatMoney } from '../../services/api';
import { AuthUser, Language } from '../../types';

export interface ContextualPrintTarget {
  docType: string;
  refs: string[]; // 1 ref for single-doc, >1 refs for batch print
  titleHint?: string;
}

interface ContextualPrintModalProps {
  target: ContextualPrintTarget | null;
  user: AuthUser;
  lang: Language;
  onClose: () => void;
  onPrinted?: () => void;
}

const DOC_TYPES = [
  { id: 'sales_order', en: 'Sales Order Confirmation', ar: 'تأكيد أمر البيع', financeOnly: false },
  { id: 'proforma_invoice', en: 'Pro Forma Invoice', ar: 'فاتورة مبدئية (Pro Forma)', financeOnly: true },
  { id: 'picking_list', en: 'Warehouse Picking List', ar: 'إذن تجهيز المستودع', financeOnly: false },
  { id: 'packing_list', en: 'Packing List & Cartons', ar: 'بيان التعبئة والطرود', financeOnly: false },
  { id: 'carton_labels', en: 'Carton Shipping Labels', ar: 'ملصقات الطرود', financeOnly: false },
  { id: 'bill_of_lading', en: 'Bill of Lading (BOL)', ar: 'بوليصة الشحن (BOL)', financeOnly: false },
  { id: 'delivery_note', en: 'Delivery Note & POD', ar: 'إشعار التسليم والتوقيع', financeOnly: false },
  { id: 'customer_invoice', en: 'Official Customer Tax Invoice', ar: 'فاتورة العميل الضريبية', financeOnly: true },
  { id: 'return_receipt', en: 'Return Receipt (RMA)', ar: 'إيصال استلام مرتجع (RMA)', financeOnly: false },
  { id: 'stock_transfer', en: 'Stock Transfer Note', ar: 'إذن تحويل مخزني', financeOnly: false },
];

export const ContextualPrintModal: React.FC<ContextualPrintModalProps> = ({
  target,
  user,
  lang,
  onClose,
  onPrinted,
}) => {
  const [docType, setDocType] = useState(target?.docType || 'sales_order');
  const [documents, setDocuments] = useState<Array<Record<string, any>>>([]);
  const [skipped, setSkipped] = useState<Array<{ refId: string; reason: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') ||
      user.departmentCode === 'Sales' ||
      user.departmentCode === 'Administration' ||
      user.departmentCode === 'Management');

  const availableDocs = DOC_TYPES.filter((d) => !d.financeOnly || canViewFinance);

  const loadDocuments = async (dt: string, refs: string[]) => {
    if (!refs || refs.length === 0) return;
    setLoading(true);
    setError('');
    setSkipped([]);
    try {
      if (refs.length === 1) {
        const doc = await apiRequest<Record<string, any>>(`/print/document/${dt}/${encodeURIComponent(refs[0])}`);
        setDocuments([doc]);
      } else {
        const res = await apiRequest<{ documents: Array<Record<string, any>>; skipped: Array<{ refId: string; reason: string }> }>(
          '/print/documents/batch',
          { method: 'POST', body: { docType: dt, refIds: refs } }
        );
        setDocuments(res.documents || []);
        setSkipped(res.skipped || []);
      }
    } catch (err) {
      setDocuments([]);
      setError(err instanceof Error ? err.message : 'Unable to load printable document');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!target) return;
    const safeDoc = !canViewFinance && ['proforma_invoice', 'customer_invoice'].includes(target.docType) ? 'sales_order' : target.docType;
    setDocType(safeDoc);
    loadDocuments(safeDoc, target.refs);
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [target]);

  if (!target) return null;

  const handlePrintNow = async () => {
    if (documents.length === 0) return;
    setError('');
    try {
      for (const docData of documents) {
        const orderNum = docData.order?.order_number || docData.referenceNumber;
        await apiRequest<{ documentVersion: number; isReprint: boolean }>('/print/log', {
          method: 'POST',
          body: {
            documentType: docType,
            orderNumber: orderNum,
            referenceNumber: String(docData.referenceNumber || orderNum),
            paperSize: 'Browser Default',
            copies: 1,
            printerName: 'Browser Print',
          },
        });
      }
      onPrinted?.();
    } catch {
      // Allow browser print even if audit log fails offline
    }
    window.print();
  };

  const paperWidthClass = 'max-w-[210mm] text-xs';
  const showHistory = false;
  const combinedHistory: Array<Record<string, any>> = [];
  const paperSize = '';
  const newLocation = '';
  const supervisor1 = '';
  const supervisor2 = '';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean Zero-Settings Print Header — Direct Browser Print Only */}
        <div className="no-print px-5 py-3 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2 bg-[#FFFFFF]">
          <div className="flex items-center gap-3">
            <select
              value={docType}
              onChange={(e) => {
                setDocType(e.target.value);
                loadDocuments(e.target.value, target.refs);
              }}
              className="px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded bg-[#F9FAFB] text-[#111827] font-medium"
            >
              {availableDocs.map((d) => (
                <option key={d.id} value={d.id}>{lang === 'ar' ? d.ar : d.en}</option>
              ))}
            </select>
            <span className="text-xs text-[#6B7280] font-mono">
              {target.refs.length > 1 ? `${target.refs.length} docs` : target.titleHint || target.refs[0]}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={documents.length === 0 || loading}
              onClick={handlePrintNow}
              className="px-4 py-1.5 text-xs rounded bg-[#1F2937] text-white font-medium hover:bg-[#111827] disabled:opacity-40"
            >
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937] font-medium"
            >
              {lang === 'ar' ? 'إغلاق' : 'Close'}
            </button>
          </div>
        </div>

        {/* Alerts */}
        {(error || skipped.length > 0) && (
          <div className="no-print px-5 space-y-2 pt-2">
            {error && <div className="p-2.5 rounded border border-[#FCA5A5] bg-[#FEF2F2] text-xs text-[#B91C1C]">{error}</div>}
            {skipped.length > 0 && (
              <div className="p-2.5 rounded border border-[#FDE68A] bg-[#FFFBEB] text-xs text-[#92400E]">
                {skipped.map((s) => `${s.refId}: ${s.reason}`).join(' | ')}
              </div>
            )}
          </div>
        )}

        {/* Main Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 bg-[#F7F8FA] space-y-6">
          {showHistory && (
            <div className="no-print bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#E5E7EB] font-semibold text-xs text-[#172033]">
                {lang === 'ar' ? 'سجل طباعة المستندات للطلب' : 'Order Contextual Print & Reprint History'}
              </div>
              <table className="w-full text-xs">
                <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-3 py-2 text-start">Printed At</th>
                    <th className="px-3 py-2 text-start">Doc Type</th>
                    <th className="px-3 py-2 text-start">Ref #</th>
                    <th className="px-3 py-2 text-start">Version</th>
                    <th className="px-3 py-2 text-start">Format</th>
                    <th className="px-3 py-2 text-start">Printed By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {combinedHistory.length === 0 ? (
                    <tr><td colSpan={6} className="px-3 py-4 text-center text-[#64748B]">No print records yet for this selection.</td></tr>
                  ) : (
                    combinedHistory.map((h) => (
                      <tr key={String(h.id)}>
                        <td className="px-3 py-2 tabular-nums text-[#64748B]">{String(h.printed_at)}</td>
                        <td className="px-3 py-2 font-medium">{String(h.document_type)}</td>
                        <td className="px-3 py-2 font-mono">{String(h.reference_number)}</td>
                        <td className="px-3 py-2 font-mono">
                          v{String(h.document_version || 1)} {Number(h.is_reprint) === 1 ? '(REPRINT)' : '(ORIGINAL)'}
                        </td>
                        <td className="px-3 py-2">{String(h.paper_size)} × {String(h.copies)}</td>
                        <td className="px-3 py-2">{String(h.printed_by_name)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {documents.map((docData, idx) => {
            const order = docData.order || null;
            const lines = (docData.lines as Array<Record<string, any>>) || [];
            const cartons = (docData.cartons as Array<Record<string, any>>) || [];
            const shipping = docData.shipping || null;
            const invoice = docData.invoice || null;
            const rma = docData.rma || null;
            const transfer = docData.transfer || null;
            const picking = docData.picking || null;
            const historyCount = Array.isArray(docData.printHistory)
              ? docData.printHistory.filter((p: any) => p.document_type === docType && p.reference_number === docData.referenceNumber).length
              : 0;
            const isReprintNext = historyCount > 0;

            return (
              <div
                key={`${String(docData.referenceNumber)}-${idx}`}
                className={`print-container mx-auto bg-[#FFFFFF] border border-[#E5E7EB] p-6 text-black ${paperWidthClass}`}
              >
                {/* Compact Black-and-White Ink-Saving Header (No Large Logo) */}
                <div className="border-b border-black pb-2.5 mb-3 flex items-start justify-between gap-4">
                  <div>
                    <div className="font-bold text-sm uppercase tracking-wide">APT Commercial Trading</div>
                    <div className="text-[11px] text-slate-700">
                      {DOC_TYPES.find((d) => d.id === docType)?.[lang === 'ar' ? 'ar' : 'en']}
                      {isReprintNext ? ` · [REPRINT COPY v${historyCount + 1}]` : ' · [ORIGINAL v1]'}
                    </div>
                  </div>
                  <div className="text-end font-mono text-[11px]">
                    <div className="font-bold">REF: {String(docData.referenceNumber)}</div>
                    <div>{new Date().toISOString().slice(0, 16).replace('T', ' ')}</div>
                    <div>{paperSize}</div>
                  </div>
                </div>

                {docType === 'stock_transfer' && transfer ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2 border border-slate-400 p-2">
                      <div>From: <strong>{String(transfer.from_warehouse_id)}</strong></div>
                      <div>To: <strong>{String(transfer.to_warehouse_id)}</strong></div>
                      <div>Status: {String(transfer.status)}</div>
                      <div>Requested By: {String(transfer.requested_by)}</div>
                    </div>
                    <table className="w-full border-collapse border border-slate-400">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="border border-slate-400 px-2 py-1 text-start">SKU</th>
                          <th className="border border-slate-400 px-2 py-1 text-start">Item</th>
                          <th className="border border-slate-400 px-2 py-1 text-end">Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l) => (
                          <tr key={String(l.id)}>
                            <td className="border border-slate-400 px-2 py-1 font-mono">{String(l.item_code)}</td>
                            <td className="border border-slate-400 px-2 py-1">{String(l.item_name)}</td>
                            <td className="border border-slate-400 px-2 py-1 text-end tabular-nums">{String(l.quantity)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : docType === 'return_receipt' && rma ? (
                  <div className="space-y-3">
                    <div className="border border-slate-400 p-2 space-y-1">
                      <div>Customer: <strong>{String(rma.customer_name)}</strong></div>
                      <div>Sales Order: {String(rma.sales_order_number)} · Reason: {String(rma.reason_category)}</div>
                      <div>Disposition: {String(rma.disposition || 'Quarantine')}</div>
                    </div>
                    <table className="w-full border-collapse border border-slate-400">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="border border-slate-400 px-2 py-1 text-start">SKU</th>
                          <th className="border border-slate-400 px-2 py-1 text-start">Item</th>
                          <th className="border border-slate-400 px-2 py-1 text-end">Returned Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l) => (
                          <tr key={String(l.id)}>
                            <td className="border border-slate-400 px-2 py-1 font-mono">{String(l.item_code)}</td>
                            <td className="border border-slate-400 px-2 py-1">{String(l.item_name)}</td>
                            <td className="border border-slate-400 px-2 py-1 text-end tabular-nums">{String(l.returned_qty)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : docType === 'carton_labels' ? (
                  <div className="space-y-2.5">
                    {cartons.length === 0 ? (
                      <div className="p-3 border border-dashed border-slate-400 text-center">No sealed cartons yet for {String(order?.order_number)}.</div>
                    ) : (
                      cartons.map((c, cIdx) => (
                        <div key={String(c.id)} className="border-2 border-black p-2.5 space-y-1">
                          <div className="flex justify-between font-mono font-bold text-xs">
                            <span>{String(c.carton_number)}</span>
                            <span>BOX {cIdx + 1} / {cartons.length}</span>
                          </div>
                          <div>SO: {String(order?.order_number)} · {String(order?.customer_name)}</div>
                          <div>Dest: {String(order?.customer_city)} — {String(order?.customer_address)}</div>
                          <div className="font-mono">Weight: {String(c.weight_kg)} kg | {String(c.length_cm)}x{String(c.width_cm)}x{String(c.height_cm)} cm</div>
                        </div>
                      ))
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {order && (
                      <div className="grid grid-cols-2 gap-2 border border-slate-400 p-2">
                        <div>Customer: <strong>{String(order.customer_name)}</strong></div>
                        <div>Order #: <strong className="font-mono">{String(order.order_number)}</strong></div>
                        <div>Address: {String(order.customer_address || '')}, {String(order.customer_city || '')}</div>
                        <div>Warehouse: <strong>{String(order.warehouse_name || order.warehouse_id)}</strong> · {String(order.delivery_method)}</div>
                        {picking && (
                          <>
                            <div>Pick List #: <strong className="font-mono">{String(picking.picking_number)}</strong></div>
                            <div>Assigned Picker: {String(picking.assigned_picker_name || picking.picker_name || 'Unassigned')}</div>
                          </>
                        )}
                        {shipping && (
                          <>
                            <div>BOL: <strong className="font-mono">{String(shipping.bol_number)}</strong></div>
                            <div>Carrier: {String(shipping.shipping_company)} ({String(shipping.total_cartons)} ctns)</div>
                          </>
                        )}
                        {invoice && (
                          <>
                            <div>Invoice #: <strong className="font-mono">{String(invoice.invoice_number)}</strong></div>
                            <div>Tax Reg: {String(order.customer_tax || 'N/A')}</div>
                          </>
                        )}
                        {docType === 'proforma_invoice' && (newLocation || invoice?.new_location) && (
                          <div className="col-span-2">Location / Destination Note: <strong>{newLocation || invoice?.new_location}</strong></div>
                        )}
                      </div>
                    )}

                    <table className="w-full border-collapse border border-slate-400">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="border border-slate-400 px-2 py-1 text-start">SKU</th>
                          <th className="border border-slate-400 px-2 py-1 text-start">Description</th>
                          <th className="border border-slate-400 px-2 py-1 text-start">Bin / Barcode</th>
                          <th className="border border-slate-400 px-2 py-1 text-end">Ordered</th>
                          {docType === 'picking_list' && <th className="border border-slate-400 px-2 py-1 text-end">Picked</th>}
                          {(docType === 'customer_invoice' || docType === 'proforma_invoice' || docType === 'sales_order') && canViewFinance && (
                            <>
                              <th className="border border-slate-400 px-2 py-1 text-end">Unit Price</th>
                              <th className="border border-slate-400 px-2 py-1 text-end">Line Total</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l) => (
                          <tr key={String(l.id)}>
                            <td className="border border-slate-400 px-2 py-1 font-mono">{String(l.item_code)}</td>
                            <td className="border border-slate-400 px-2 py-1">{String(l.search_name)}</td>
                            <td className="border border-slate-400 px-2 py-1 font-mono">{String(l.requested_location || l.barcode)}</td>
                            <td className="border border-slate-400 px-2 py-1 text-end tabular-nums">{String(l.ordered_qty)}</td>
                            {docType === 'picking_list' && (
                              <td className="border border-slate-400 px-2 py-1 text-end tabular-nums">{String(l.picked_qty || 0)}</td>
                            )}
                            {(docType === 'customer_invoice' || docType === 'proforma_invoice' || docType === 'sales_order') && canViewFinance && (
                              <>
                                <td className="border border-slate-400 px-2 py-1 text-end tabular-nums">{formatMoney(l.unit_price)}</td>
                                <td className="border border-slate-400 px-2 py-1 text-end tabular-nums">{formatMoney(l.line_total)}</td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {(docType === 'customer_invoice' || docType === 'proforma_invoice' || docType === 'sales_order') && order && canViewFinance && (
                      <div className="flex justify-end">
                        <div className="w-60 border border-slate-400 p-2 space-y-1 text-xs">
                          <div className="flex justify-between"><span>Subtotal:</span><span className="tabular-nums">{formatMoney(order.subtotal)}</span></div>
                          <div className="flex justify-between"><span>VAT (14%):</span><span className="tabular-nums">{formatMoney(order.tax_amount)}</span></div>
                          <div className="flex justify-between font-bold border-t border-slate-300 pt-1"><span>Grand Total:</span><span className="tabular-nums">{formatMoney(order.total_amount)}</span></div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-5 pt-2.5 border-t border-slate-400 grid grid-cols-3 gap-4 text-[11px]">
                  <div>Printed By: {user.name}</div>
                  <div>{supervisor1 ? `Supervisor 1: ${supervisor1}` : 'Supervisor: ________________'}</div>
                  <div>{supervisor2 ? `Supervisor 2: ${supervisor2}` : 'Receiver: ________________'}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
