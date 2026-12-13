import React, { useEffect, useRef, useState } from 'react';
import { History, Printer, X } from 'lucide-react';
import { apiRequest, formatMoney } from '../../services/api';
import { DOCUMENT_TEMPLATES, getDocumentTemplate, normalizeDocumentType } from '../../services/documentTemplates';
import { AuthUser, Language } from '../../types';
import { ButtonSpinner, CenteredSpinner } from '../ui/LoadingSpinner';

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

export const ContextualPrintModal: React.FC<ContextualPrintModalProps> = ({
  target,
  user,
  lang,
  onClose,
  onPrinted,
}) => {
  const [docType, setDocType] = useState(normalizeDocumentType(target?.docType || 'sales_order'));
  const [documents, setDocuments] = useState<Array<Record<string, any>>>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Array<{ refId: string; reason: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState('');
  const [printSuccessMsg, setPrintSuccessMsg] = useState('');
  const printLockRef = useRef(false);

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') ||
      user.departmentCode === 'Sales' ||
      user.departmentCode === 'Administration' ||
      user.departmentCode === 'Management');

  const currentTemplate = getDocumentTemplate(docType);
  const entityFilteredTemplates = DOCUMENT_TEMPLATES.filter((d) => {
    if (d.financeOnly && !canViewFinance) return false;
    return d.entityType === currentTemplate.entityType;
  });

  const loadDocuments = async (dtRaw: string, refs: string[]) => {
    if (!refs || refs.length === 0) return;
    const dt = normalizeDocumentType(dtRaw);
    setLoading(true);
    setError('');
    setPrintSuccessMsg('');
    setSkipped([]);
    setBatchId(null);
    try {
      if (refs.length === 1) {
        const doc = await apiRequest<Record<string, any>>(`/print/document/${dt}/${encodeURIComponent(refs[0])}`);
        setDocuments([doc]);
      } else {
        const res = await apiRequest<{
          batchId?: string;
          documents: Array<Record<string, any>>;
          skipped: Array<{ refId: string; reason: string }>;
        }>('/print/documents/batch', {
          method: 'POST',
          body: { docType: dt, refIds: refs },
        });
        setBatchId(res.batchId || null);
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
    const normalized = normalizeDocumentType(target.docType);
    const safeDoc =
      !canViewFinance && ['proforma_invoice', 'customer_invoice'].includes(normalized)
        ? 'sales_order'
        : normalized;
    setDocType(safeDoc);
    setShowHistory(false);
    loadDocuments(safeDoc, target.refs);
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [target]);

  if (!target) return null;

  const isBatch = target.refs.length > 1;
  const combinedHistory: Array<Record<string, any>> = documents.flatMap((d) =>
    Array.isArray(d.printHistory) ? d.printHistory : []
  );

  const handlePrintNow = async () => {
    if (documents.length === 0 || printLockRef.current) return;
    printLockRef.current = true;
    setPrinting(true);
    setError('');
    setPrintSuccessMsg('');
    const idempotencyKey = `PRT-${docType}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      if (documents.length > 1) {
        const items = documents.map((d) => ({
          orderNumber: String(d.order?.order_number || d.purchaseOrder?.po_number || d.transfer?.transfer_number || d.referenceNumber),
          referenceNumber: String(d.referenceNumber || d.order?.order_number || ''),
        }));
        await apiRequest('/print/log/batch', {
          method: 'POST',
          idempotencyKey,
          body: {
            documentType: docType,
            batchId: batchId || undefined,
            idempotencyKey,
            items,
            copies: 1,
            printerName: 'Browser Print',
          },
        });
        setPrintSuccessMsg(
          lang === 'ar'
            ? `تم تسجيل دفعة طباعة لعدد ${documents.length} مستند.`
            : `Batch print job recorded for ${documents.length} documents.`
        );
      } else {
        const docData = documents[0];
        const orderNum = String(
          docData.order?.order_number || docData.purchaseOrder?.po_number || docData.transfer?.transfer_number || docData.referenceNumber
        );
        await apiRequest('/print/log', {
          method: 'POST',
          idempotencyKey,
          body: {
            documentType: docType,
            orderNumber: orderNum,
            referenceNumber: String(docData.referenceNumber || orderNum),
            copies: 1,
            printerName: 'Browser Print',
            idempotencyKey,
          },
        });
      }
      onPrinted?.();
    } catch {
      // Allow browser print even if temporary network issue prevents audit write
    } finally {
      window.print();
      setTimeout(() => {
        printLockRef.current = false;
        setPrinting(false);
      }, 400);
    }
  };

  return (
    <div
      className="print-modal-root fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="print-modal-panel bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Contextual Print Toolbar (Never printed) */}
        <div className="no-print px-5 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 bg-[#FFFFFF]">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={docType}
              onChange={(e) => {
                const next = normalizeDocumentType(e.target.value);
                setDocType(next);
                loadDocuments(next, target.refs);
              }}
              className="h-8 px-2.5 text-xs border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] text-[#0F172A] font-medium"
            >
              {entityFilteredTemplates.map((d) => (
                <option key={d.id} value={d.id}>
                  {lang === 'ar' ? d.ar : d.en}
                </option>
              ))}
            </select>

            <span className="text-xs text-[#475569] font-mono bg-[#F1F5F9] border border-[#E2E8F0] px-2 py-1 rounded">
              {isBatch
                ? lang === 'ar'
                  ? `الدفعة: ${documents.length} جاهز من ${target.refs.length}`
                  : `Batch: ${documents.length} ready / ${target.refs.length} selected`
                : target.titleHint || target.refs[0]}
            </span>

            {combinedHistory.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className={`inline-flex items-center gap-1 h-8 px-2.5 text-xs rounded-lg border font-medium transition-colors ${
                  showHistory
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'سجل الطباعة' : 'History'} ({combinedHistory.length})</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={documents.length === 0 || loading || printing}
              onClick={handlePrintNow}
              className="inline-flex items-center gap-1.5 h-8 px-4 text-xs rounded-lg bg-[#0F172A] text-white font-semibold hover:bg-[#334155] disabled:opacity-40"
            >
              {printing ? <ButtonSpinner light /> : <Printer className="w-3.5 h-3.5" />}
              <span>
                {isBatch
                  ? lang === 'ar'
                    ? `طباعة (${documents.length})`
                    : `Print (${documents.length})`
                  : lang === 'ar'
                  ? 'طباعة'
                  : 'Print'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Status / Partial Failure Alerts (Never printed) */}
        {(error || skipped.length > 0 || printSuccessMsg) && (
          <div className="no-print px-5 space-y-2 pt-2.5">
            {error && (
              <div className="p-2.5 rounded-lg border border-[#FECACA] bg-[#FEE2E2] text-xs text-[#991B1B] font-medium">
                {error}
              </div>
            )}
            {printSuccessMsg && (
              <div className="p-2.5 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-xs text-[#166534] font-medium">
                {printSuccessMsg}
              </div>
            )}
            {skipped.length > 0 && (
              <div className="p-2.5 rounded-lg border border-[#FDE68A] bg-[#FEF3C7] text-xs text-[#92400E]">
                <div className="font-semibold mb-1">
                  {lang === 'ar'
                    ? `تم تخطي ${skipped.length} مستند بسبب الصلاحيات أو حالة سير العمل:`
                    : `${skipped.length} document(s) skipped due to permissions or workflow status:`}
                </div>
                <div className="space-y-0.5">
                  {skipped.map((s) => (
                    <div key={s.refId} className="font-mono text-[11px]">
                      {s.refId}: {s.reason}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Document Preview & Print Canvas */}
        <div className="flex-1 overflow-y-auto p-5 bg-[#F8FAFC] space-y-6">
          {showHistory && (
            <div className="no-print bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#E2E8F0] font-semibold text-xs text-[#0F172A]">
                {lang === 'ar' ? 'سجل الطباعة وإعادة الطباعة' : 'Document Print & Reprint History'}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-3 py-2 text-start">Printed At</th>
                      <th className="px-3 py-2 text-start">Document</th>
                      <th className="px-3 py-2 text-start">Ref #</th>
                      <th className="px-3 py-2 text-start">Batch</th>
                      <th className="px-3 py-2 text-start">Printed By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {combinedHistory.map((h) => (
                      <tr key={String(h.id)}>
                        <td className="px-3 py-2 tabular-nums text-[#64748B]">{String(h.printed_at)}</td>
                        <td className="px-3 py-2 font-medium">{String(h.document_type)}</td>
                        <td className="px-3 py-2 font-mono">{String(h.reference_number)}</td>
                        <td className="px-3 py-2 font-mono text-[#64748B]">{String(h.batch_id || '—')}</td>
                        <td className="px-3 py-2">{String(h.printed_by_name)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {loading ? (
            <CenteredSpinner className="py-16" />
          ) : documents.length === 0 && !error ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              {lang === 'ar' ? 'لا توجد مستندات جاهزة للطباعة.' : 'No eligible documents ready to print.'}
            </div>
          ) : (
            documents.map((docData, idx) => {
              const order = docData.order || null;
              const lines = (docData.lines as Array<Record<string, any>>) || [];
              const cartons = (docData.cartons as Array<Record<string, any>>) || [];
              const shipping = docData.shipping || null;
              const pod = docData.pod || null;
              const invoice = docData.invoice || null;
              const rma = docData.rma || null;
              const transfer = docData.transfer || null;
              const purchaseOrder = docData.purchaseOrder || null;
              const picking = docData.picking || null;
              const isLast = idx === documents.length - 1;
              const showFinancialCols =
                (docType === 'customer_invoice' || docType === 'proforma_invoice' || docType === 'sales_order') &&
                canViewFinance &&
                !currentTemplate.hideFinancials;

              return (
                <div
                  key={`${String(docData.referenceNumber)}-${idx}`}
                  className={`print-container mx-auto max-w-[210mm] bg-[#FFFFFF] border border-[#E2E8F0] p-6 text-black text-xs ${
                    !isLast ? 'page-break' : ''
                  }`}
                >
                  {/* Clean Professional Document Header (Zero version stamps or paper-size artifacts) */}
                  <div className="border-b-2 border-slate-900 pb-3 mb-4 flex items-start justify-between gap-4">
                    <div>
                      <div className="font-bold text-base uppercase tracking-wide text-slate-900">
                        APT Commercial Trading
                      </div>
                      <div className="text-xs font-semibold text-slate-700 mt-0.5">
                        {lang === 'ar' ? currentTemplate.ar : currentTemplate.en}
                      </div>
                    </div>
                    <div className="text-end font-mono text-[11px] text-slate-800 space-y-0.5">
                      <div className="font-bold text-xs">{String(docData.referenceNumber)}</div>
                      <div>{String(invoice?.issue_date || order?.order_date || purchaseOrder?.order_date || new Date().toISOString().slice(0, 10)).slice(0, 10)}</div>
                    </div>
                  </div>

                  {/* 1. Warehouse Transfer Document */}
                  {docType === 'stock_transfer' && transfer ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2 border border-slate-300 p-3">
                        <div>
                          Source Warehouse:{' '}
                          <strong>{String(transfer.from_warehouse_name || transfer.from_warehouse_id)}</strong>
                        </div>
                        <div>
                          Destination Warehouse:{' '}
                          <strong>{String(transfer.to_warehouse_name || transfer.to_warehouse_id)}</strong>
                        </div>
                        <div>Status: <strong>{String(transfer.status)}</strong></div>
                        <div>Requested By: {String(transfer.requested_by)}</div>
                      </div>
                      <table className="w-full border-collapse border border-slate-300">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">SKU</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">Item Description</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-end">Transfer Qty</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lines.map((l) => (
                            <tr key={String(l.id)}>
                              <td className="border border-slate-300 px-2.5 py-1.5 font-mono">{String(l.item_code)}</td>
                              <td className="border border-slate-300 px-2.5 py-1.5">{String(l.item_name)}</td>
                              <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{String(l.quantity)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : /* 2. Container Receiving Report (Inbound PO / GRN) */ docType === 'container_receiving_report' && purchaseOrder ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2 border border-slate-300 p-3">
                        <div>Supplier: <strong>{String(purchaseOrder.supplier_name)}</strong></div>
                        <div>PO Reference: <strong className="font-mono">{String(purchaseOrder.po_number)}</strong></div>
                        <div>Receiving Warehouse: <strong>{String(purchaseOrder.warehouse_name || purchaseOrder.warehouse_id)}</strong></div>
                        <div>Status: <strong>{String(purchaseOrder.status)}</strong></div>
                        <div>Order Date: <span className="tabular-nums">{String(purchaseOrder.order_date)}</span></div>
                        <div>Received By: {String(purchaseOrder.received_by || 'Pending Receipt')}</div>
                      </div>
                      <table className="w-full border-collapse border border-slate-300">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">SKU</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">Item Description</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-end">Expected Qty</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-end">Received Qty</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-end">Variance</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lines.map((l) => {
                            const variance = Number(l.received_qty || 0) - Number(l.ordered_qty || 0);
                            return (
                              <tr key={String(l.id)}>
                                <td className="border border-slate-300 px-2.5 py-1.5 font-mono">{String(l.item_code)}</td>
                                <td className="border border-slate-300 px-2.5 py-1.5">{String(l.item_name)}</td>
                                <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{String(l.ordered_qty)}</td>
                                <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums font-semibold">{String(l.received_qty)}</td>
                                <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{variance}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : /* 3. Return Receipt (RMA) */ docType === 'return_receipt' && rma ? (
                    <div className="space-y-3">
                      <div className="border border-slate-300 p-3 space-y-1">
                        <div>Customer: <strong>{String(rma.customer_name)}</strong></div>
                        <div>Sales Order: <span className="font-mono">{String(rma.sales_order_number)}</span> · Reason: {String(rma.reason_category)}</div>
                        <div>Disposition: <strong>{String(rma.disposition || 'Quarantine')}</strong></div>
                      </div>
                      <table className="w-full border-collapse border border-slate-300">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">SKU</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">Item</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-end">Returned Qty</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lines.map((l) => (
                            <tr key={String(l.id)}>
                              <td className="border border-slate-300 px-2.5 py-1.5 font-mono">{String(l.item_code)}</td>
                              <td className="border border-slate-300 px-2.5 py-1.5">{String(l.item_name)}</td>
                              <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{String(l.returned_qty)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : /* 4. Carton Shipping Labels */ docType === 'carton_labels' ? (
                    <div className="space-y-2.5">
                      {cartons.length === 0 ? (
                        <div className="p-3 border border-dashed border-slate-400 text-center">
                          No sealed cartons yet for {String(order?.order_number)}.
                        </div>
                      ) : (
                        cartons.map((c, cIdx) => (
                          <div key={String(c.id)} className="border-2 border-black p-3 space-y-1">
                            <div className="flex justify-between font-mono font-bold text-xs">
                              <span>{String(c.carton_number)}</span>
                              <span>BOX {cIdx + 1} / {cartons.length}</span>
                            </div>
                            <div>SO: {String(order?.order_number)} · {String(order?.customer_name)}</div>
                            <div>Destination: {String(order?.customer_city)} — {String(order?.customer_address)}</div>
                            <div className="font-mono">
                              Weight: {String(c.weight_kg)} kg | {String(c.length_cm)}x{String(c.width_cm)}x{String(c.height_cm)} cm
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  ) : /* 5. Proof of Delivery (POD) — Post-Delivery Confirmed Only */ docType === 'pod' && pod && order ? (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-2.5 border border-slate-300 p-3">
                        <div>Customer: <strong>{String(order.customer_name)}</strong></div>
                        <div>Sales Order #: <strong className="font-mono">{String(order.order_number)}</strong></div>
                        <div>Delivery Address: {String(order.customer_address || '')}, {String(order.customer_city || '')}</div>
                        <div>BOL / Shipment #: <strong className="font-mono">{String(shipping?.bol_number || shipping?.shipment_number || '—')}</strong></div>
                        <div>Recipient Name: <strong>{String(pod.received_by)}</strong></div>
                        <div>Delivery Outcome: <strong>{String(pod.outcome)}</strong></div>
                        <div>Delivery Date: <strong className="tabular-nums">{String(pod.delivery_date)}</strong></div>
                        <div>Delivery Representative: {String(pod.delivery_rep || shipping?.driver_name || '—')}</div>
                        <div>Delivered Qty: <strong className="tabular-nums">{String(pod.delivered_qty)}</strong></div>
                        <div>Exceptions: Missing <strong className="tabular-nums">{String(pod.missing_qty || 0)}</strong> · Damaged <strong className="tabular-nums">{String(pod.damaged_qty || 0)}</strong></div>
                        {pod.notes && <div className="col-span-2">Delivery Remarks: {String(pod.notes)}</div>}
                      </div>

                      <table className="w-full border-collapse border border-slate-300">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">SKU</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">Item Description</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-end">Shipped Qty</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-end">Delivered Qty</th>
                          </tr>
                        </thead>
                        <tbody>
                          {lines.map((l) => (
                            <tr key={String(l.id)}>
                              <td className="border border-slate-300 px-2.5 py-1.5 font-mono">{String(l.item_code)}</td>
                              <td className="border border-slate-300 px-2.5 py-1.5">{String(l.search_name)}</td>
                              <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{String(l.shipped_qty || l.ordered_qty)}</td>
                              <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums font-semibold">{String(l.delivered_qty || l.shipped_qty || l.ordered_qty)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    /* 6. Customer Invoice, Pro Forma, Sales Order, Picking List, Packing List, Delivery Permission, BOL */
                    <div className="space-y-4">
                      {order && (
                        <div className="grid grid-cols-2 gap-2 border border-slate-300 p-3">
                          <div>Customer: <strong>{String(order.customer_name)}</strong></div>
                          <div>Order #: <strong className="font-mono">{String(order.order_number)}</strong></div>
                          <div>Address: {String(order.customer_address || '')}, {String(order.customer_city || '')}</div>
                          <div>Warehouse: <strong>{String(order.warehouse_name || order.warehouse_id)}</strong> · {String(order.delivery_method)}</div>

                          {docType === 'delivery_permission' && (
                            <>
                              <div>Customer Weekly Holiday: <strong>{String(order.customer_weekly_holiday || 'Friday')}</strong></div>
                              <div>Release Authorization: <strong>Gate Outbound Approved</strong></div>
                              {order.customer_delivery_restrictions && (
                                <div className="col-span-2">Delivery Instructions: {String(order.customer_delivery_restrictions)}</div>
                              )}
                            </>
                          )}

                          {picking && (docType === 'picking_list' || docType === 'packing_list') && (
                            <>
                              <div>Pick List #: <strong className="font-mono">{String(picking.picking_number)}</strong></div>
                              <div>Assigned Picker: {String(picking.assigned_picker_name || picking.picker_name || 'Unassigned')}</div>
                            </>
                          )}

                          {shipping && (docType === 'bill_of_lading' || docType === 'delivery_permission' || docType === 'packing_list') && (
                            <>
                              <div>BOL #: <strong className="font-mono">{String(shipping.bol_number)}</strong></div>
                              <div>Carrier / Driver: {String(shipping.shipping_company)} ({String(shipping.total_cartons)} ctns)</div>
                            </>
                          )}

                          {invoice && (docType === 'customer_invoice' || docType === 'proforma_invoice') && (
                            <>
                              <div>Invoice #: <strong className="font-mono">{String(invoice.invoice_number)}</strong></div>
                              <div>Tax Reg #: {String(order.customer_tax || 'N/A')}</div>
                            </>
                          )}

                          {docType === 'proforma_invoice' && invoice?.new_location && (
                            <div className="col-span-2">Destination Reference: <strong>{String(invoice.new_location)}</strong></div>
                          )}
                        </div>
                      )}

                      <table className="w-full border-collapse border border-slate-300">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">SKU</th>
                            <th className="border border-slate-300 px-2.5 py-1.5 text-start">Description</th>
                            {!showFinancialCols && <th className="border border-slate-300 px-2.5 py-1.5 text-start">Bin / Barcode</th>}
                            <th className="border border-slate-300 px-2.5 py-1.5 text-end">Qty</th>
                            {docType === 'picking_list' && <th className="border border-slate-300 px-2.5 py-1.5 text-end">Picked</th>}
                            {docType === 'packing_list' && <th className="border border-slate-300 px-2.5 py-1.5 text-end">Packed</th>}
                            {showFinancialCols && (
                              <>
                                <th className="border border-slate-300 px-2.5 py-1.5 text-end">Unit Price</th>
                                <th className="border border-slate-300 px-2.5 py-1.5 text-end">Line Total</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {lines.map((l) => (
                            <tr key={String(l.id)}>
                              <td className="border border-slate-300 px-2.5 py-1.5 font-mono">{String(l.item_code)}</td>
                              <td className="border border-slate-300 px-2.5 py-1.5">{String(l.search_name)}</td>
                              {!showFinancialCols && (
                                <td className="border border-slate-300 px-2.5 py-1.5 font-mono">{String(l.requested_location || l.barcode)}</td>
                              )}
                              <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{String(l.ordered_qty)}</td>
                              {docType === 'picking_list' && (
                                <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{String(l.picked_qty || 0)}</td>
                              )}
                              {docType === 'packing_list' && (
                                <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{String(l.packed_qty || 0)}</td>
                              )}
                              {showFinancialCols && (
                                <>
                                  <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{formatMoney(l.unit_price)}</td>
                                  <td className="border border-slate-300 px-2.5 py-1.5 text-end tabular-nums">{formatMoney(l.line_total)}</td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      {showFinancialCols && order && (
                        <div className="flex justify-end">
                          <div className="w-64 border border-slate-300 p-3 space-y-1.5 text-xs">
                            <div className="flex justify-between">
                              <span className="text-slate-600">Subtotal:</span>
                              <span className="tabular-nums font-medium">{formatMoney(order.subtotal)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">VAT (14%):</span>
                              <span className="tabular-nums font-medium">{formatMoney(order.tax_amount)}</span>
                            </div>
                            <div className="flex justify-between font-bold text-slate-900 border-t border-slate-300 pt-1.5">
                              <span>Total Due:</span>
                              <span className="tabular-nums">{formatMoney(order.total_amount)}</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Signature Footer */}
                  <div className="mt-6 pt-3 border-t border-slate-300 grid grid-cols-3 gap-4 text-[11px] text-slate-700">
                    <div>Prepared By: {user.name}</div>
                    <div>Warehouse / Operations: ________________</div>
                    <div>
                      {docType === 'pod' && pod?.received_by
                        ? `Signed By: ${String(pod.received_by)}`
                        : 'Authorized Receiver: ________________'}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
