/**
 * APT ERP + WMS — Isolated Document-Only Print Renderer
 *
 * Guarantees that ONLY clean enterprise operational documents are printed.
 * Never prints application chrome, global header, tabs, filters, or buttons.
 * Supports automatic A4 Portrait / Landscape named @page rules, repeating table headers,
 * Arabic RTL / English LTR layouts, zero trailing blank pages, and XSS-safe HTML escaping.
 */

import { formatMoney } from './api';
import { getDocumentTemplate, normalizeDocumentType, PaperOrientation } from './documentTemplates';
import { Language } from '../types';

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtNum(val: unknown): string {
  const n = Number(val ?? 0);
  if (Number.isNaN(n)) return '0';
  return n.toLocaleString('en-US');
}

function getBaseStyles(defaultOrientation: PaperOrientation, dir: 'ltr' | 'rtl'): string {
  return `
    @page {
      size: A4 ${defaultOrientation};
      margin: ${defaultOrientation === 'landscape' ? '10mm' : '12mm'};
    }
    @page portrait_a4 {
      size: A4 portrait;
      margin: 12mm;
    }
    @page landscape_a4 {
      size: A4 landscape;
      margin: 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: ${dir === 'rtl' ? "'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif" : "'Inter', 'Segoe UI', Arial, sans-serif"};
      font-size: 11px;
      line-height: 1.45;
      direction: ${dir};
    }
    .doc-stack {
      width: 100%;
      background: #ffffff;
    }
    .doc-sheet {
      background: #ffffff;
      color: #0f172a;
      width: 100%;
      margin: 0 auto;
      padding: 0;
    }
    .doc-sheet.portrait {
      page: portrait_a4;
      max-width: 190mm;
    }
    .doc-sheet.landscape {
      page: landscape_a4;
      max-width: 277mm;
    }
    .doc-sheet:not(:last-child) {
      break-after: page;
      page-break-after: always;
    }
    @media screen {
      body {
        background: #f1f5f9;
        padding: 16px;
      }
      .doc-sheet {
        background: #ffffff;
        border: 1px solid #cbd5e1;
        padding: 20px 24px;
        margin-bottom: 20px;
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.06);
      }
      .doc-sheet.portrait { max-width: 210mm; }
      .doc-sheet.landscape { max-width: 297mm; }
    }
    .doc-header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
    }
    .brand-title {
      font-size: 15px;
      font-weight: 800;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      color: #0f172a;
    }
    .doc-title {
      font-size: 12.5px;
      font-weight: 700;
      color: #334155;
      margin-top: 2px;
    }
    .doc-ref-box {
      text-align: ${dir === 'rtl' ? 'left' : 'right'};
      font-family: 'JetBrains Mono', 'Courier New', monospace;
      font-size: 11px;
    }
    .doc-ref-num {
      font-size: 13px;
      font-weight: 800;
      color: #0f172a;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 14px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      padding: 10px 12px;
      margin-bottom: 12px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .meta-grid.cols-3 {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .meta-grid .span-2 { grid-column: span 2; }
    .meta-grid .span-3 { grid-column: span 3; }
    .meta-label {
      color: #475569;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.02em;
    }
    .meta-value {
      color: #0f172a;
      font-weight: 600;
      font-size: 11px;
    }
    .loc-chip {
      display: inline-block;
      font-family: 'JetBrains Mono', 'Courier New', monospace;
      font-weight: 700;
      background: #f1f5f9;
      border: 1px solid #94a3b8;
      padding: 1px 5px;
      border-radius: 3px;
      font-size: 10.5px;
      color: #0f172a;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 10.5px;
    }
    thead {
      display: table-header-group;
    }
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th {
      background: #f1f5f9;
      color: #0f172a;
      font-weight: 700;
      border: 1px solid #94a3b8;
      padding: 5px 6px;
      text-align: ${dir === 'rtl' ? 'right' : 'left'};
      white-space: nowrap;
    }
    td {
      border: 1px solid #cbd5e1;
      padding: 5px 6px;
      vertical-align: top;
      color: #0f172a;
    }
    .num {
      text-align: ${dir === 'rtl' ? 'left' : 'right'};
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .mono {
      font-family: 'JetBrains Mono', 'Courier New', monospace;
    }
    .bold { font-weight: 700; }
    .totals-wrap {
      display: flex;
      justify-content: flex-end;
      margin-bottom: 12px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .totals-box {
      width: 240px;
      border: 1px solid #94a3b8;
      padding: 8px 10px;
      background: #f8fafc;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      padding: 2px 0;
    }
    .totals-row.grand {
      border-top: 1.5px solid #0f172a;
      margin-top: 4px;
      padding-top: 5px;
      font-weight: 800;
      font-size: 12px;
    }
    .carton-card {
      border: 2px solid #0f172a;
      padding: 10px 12px;
      margin-bottom: 10px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sig-block {
      margin-top: 16px;
      padding-top: 10px;
      border-top: 1px solid #94a3b8;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
      font-size: 10.5px;
      color: #334155;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sig-line {
      margin-top: 22px;
      border-top: 1px solid #64748b;
      padding-top: 3px;
      font-size: 9.5px;
      color: #475569;
    }
    .section-heading {
      font-size: 11px;
      font-weight: 700;
      color: #0f172a;
      margin: 10px 0 6px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .compact-table th, .compact-table td {
      padding: 3.5px 4.5px;
      font-size: 9.2px;
    }
  `;
}

function renderDocBody(docData: Record<string, any>, lang: Language, preparedBy: string, canViewFinance: boolean): string {
  const docType = normalizeDocumentType(String(docData.docType || 'sales_order'));
  const tpl = getDocumentTemplate(docType);
  const ar = lang === 'ar';

  const order = docData.order || null;
  const lines = (Array.isArray(docData.lines) ? docData.lines : []) as Array<Record<string, any>>;
  const picking = docData.picking || null;
  const packing = docData.packing || null;
  const cartons = (Array.isArray(docData.cartons) ? docData.cartons : []) as Array<Record<string, any>>;
  const shipping = docData.shipping || null;
  const pod = docData.pod || null;
  const invoice = docData.invoice || null;
  const transfer = docData.transfer || null;
  const po = docData.purchaseOrder || null;
  const rma = docData.rma || null;
  const movement = docData.movement || null;
  const adjustment = docData.adjustment || null;
  const movements = (Array.isArray(docData.movements) ? docData.movements : []) as Array<Record<string, any>>;

  const showFinancialCols =
    (docType === 'customer_invoice' || docType === 'proforma_invoice' || docType === 'sales_order') &&
    canViewFinance &&
    !tpl.hideFinancials;

  const docDate = String(
    invoice?.issue_date ||
      pod?.delivery_date ||
      shipping?.dispatch_date ||
      movement?.movement_date ||
      adjustment?.timestamp ||
      po?.received_at ||
      po?.order_date ||
      order?.order_date ||
      transfer?.created_at ||
      rma?.created_at ||
      docData.generatedAt ||
      new Date().toISOString().slice(0, 10)
  ).slice(0, 10);

  const headerHtml = `
    <div class="doc-header">
      <div>
        <div class="brand-title">APT Commercial Trading</div>
        <div class="doc-title">${escapeHtml(ar ? tpl.ar : tpl.en)}</div>
      </div>
      <div class="doc-ref-box">
        <div class="doc-ref-num">${escapeHtml(docData.referenceNumber || '')}</div>
        <div>${escapeHtml(docDate)}</div>
      </div>
    </div>
  `;

  let bodyHtml = '';

  // 1. STOCK TRANSFER & TRANSFER RECEIPT
  if ((docType === 'stock_transfer' || docType === 'transfer_receipt') && transfer) {
    bodyHtml = `
      <div class="meta-grid">
        <div><div class="meta-label">${ar ? 'المستودع المصدر' : 'Source Warehouse'}</div><div class="meta-value">${escapeHtml(ar ? transfer.from_warehouse_name_ar || transfer.from_warehouse_name : transfer.from_warehouse_name || transfer.from_warehouse_id)} (${escapeHtml(transfer.from_warehouse_id)})</div></div>
        <div><div class="meta-label">${ar ? 'المستودع الوجهة' : 'Destination Warehouse'}</div><div class="meta-value">${escapeHtml(ar ? transfer.to_warehouse_name_ar || transfer.to_warehouse_name : transfer.to_warehouse_name || transfer.to_warehouse_id)} (${escapeHtml(transfer.to_warehouse_id)})</div></div>
        <div><div class="meta-label">${ar ? 'حالة التحويل' : 'Transfer Status'}</div><div class="meta-value">${escapeHtml(transfer.status)}</div></div>
        <div><div class="meta-label">${ar ? 'المسؤول / المستلم' : 'Requested / Received By'}</div><div class="meta-value">${escapeHtml(transfer.requested_by || '—')}${transfer.received_by ? ` / ${escapeHtml(transfer.received_by)}` : ''}</div></div>
      </div>
      <table>
        <thead>
          <tr>
            <th>${ar ? 'كود الصنف' : 'Item #'}</th>
            <th>${ar ? 'وصف الصنف' : 'Item Description'}</th>
            <th>${ar ? 'الباركود' : 'Barcode'}</th>
            <th>${ar ? 'موقع المصدر' : 'Source Location'}</th>
            <th>${ar ? 'موقع الوجهة' : 'Destination Location'}</th>
            <th class="num">${ar ? 'الكمية' : 'Transfer Qty'}</th>
          </tr>
        </thead>
        <tbody>
          ${lines
            .map(
              (l) => `
            <tr>
              <td class="mono bold">${escapeHtml(l.item_code)}</td>
              <td>${escapeHtml(ar ? l.name_ar || l.item_name : l.item_name)}</td>
              <td class="mono">${escapeHtml(l.barcode || '—')}</td>
              <td><span class="loc-chip">${escapeHtml(l.source_location_code || '—')}</span></td>
              <td><span class="loc-chip">${escapeHtml(l.dest_location_code || '—')}</span></td>
              <td class="num bold">${fmtNum(l.quantity)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  }
  // 2. WAREHOUSE RECEIVING REPORT / CONTAINER RECEIVING / CONTAINER INSPECTION
  else if (
    (docType === 'warehouse_receiving_report' ||
      docType === 'container_receiving_report' ||
      docType === 'container_receiving_inspection') &&
    po
  ) {
    const isInspection = docType === 'container_receiving_inspection';
    bodyHtml = `
      <div class="meta-grid cols-3">
        <div><div class="meta-label">${ar ? 'المورد' : 'Supplier'}</div><div class="meta-value">${escapeHtml(ar ? po.supplier_name_ar || po.supplier_name : po.supplier_name)}</div></div>
        <div><div class="meta-label">${ar ? 'رقم أمر الشراء' : 'Purchase Order #'}</div><div class="meta-value mono">${escapeHtml(po.po_number)}</div></div>
        <div><div class="meta-label">${ar ? 'مستودع الاستلام' : 'Receiving Warehouse'}</div><div class="meta-value">${escapeHtml(ar ? po.warehouse_name_ar || po.warehouse_name : po.warehouse_name || po.warehouse_id)}</div></div>
        <div><div class="meta-label">${ar ? 'رقم الحاوية / الختم' : 'Container / Seal #'}</div><div class="meta-value mono">${escapeHtml(po.container_number || 'N/A')} / ${escapeHtml(po.seal_number || 'N/A')}</div></div>
        <div><div class="meta-label">${ar ? 'رصيف الاستلام' : 'Receiving Dock Zone'}</div><div class="meta-value"><span class="loc-chip">${escapeHtml(po.receiving_zone_code || 'RCV-DOCK')}</span></div></div>
        <div><div class="meta-label">${ar ? 'حالة الفحص / الاستلام' : 'Inspection / Receipt Status'}</div><div class="meta-value">${escapeHtml(po.inspection_status || po.status)} (${escapeHtml(po.received_by || po.inspected_by || '—')})</div></div>
      </div>
      <table>
        <thead>
          <tr>
            <th>${ar ? 'كود الصنف' : 'Item #'}</th>
            <th>${ar ? 'وصف الصنف' : 'Item Description'}</th>
            <th>${ar ? 'الباركود' : 'Barcode'}</th>
            <th>${ar ? 'موقع الاستلام' : 'Receiving Zone'}</th>
            <th>${ar ? 'موقع التخزين المخصص' : 'Assigned Storage Location'}</th>
            <th class="num">${ar ? 'المتوقع' : 'Expected Qty'}</th>
            <th class="num">${ar ? 'المستلم' : 'Received Qty'}</th>
            <th class="num">${ar ? 'الفرق' : 'Variance'}</th>
            ${isInspection ? `<th>${ar ? 'نتيجة الفحص' : 'QC Status'}</th><th>${ar ? 'ملاحظات الفحص' : 'Inspection Notes'}</th>` : ''}
          </tr>
        </thead>
        <tbody>
          ${lines
            .map((l) => {
              const variance = Number(l.received_qty || 0) - Number(l.ordered_qty || 0);
              return `
                <tr>
                  <td class="mono bold">${escapeHtml(l.item_code)}</td>
                  <td>${escapeHtml(ar ? l.name_ar || l.item_name : l.item_name)}</td>
                  <td class="mono">${escapeHtml(l.barcode || '—')}</td>
                  <td><span class="loc-chip">${escapeHtml(l.receiving_location_code || po.receiving_zone_code || 'RCV-DOCK')}</span></td>
                  <td><span class="loc-chip">${escapeHtml(l.dest_location_code || '—')}</span></td>
                  <td class="num">${fmtNum(l.ordered_qty)}</td>
                  <td class="num bold">${fmtNum(l.received_qty)}</td>
                  <td class="num">${variance}</td>
                  ${isInspection ? `<td class="bold">${escapeHtml(l.inspection_status || 'Passed')}</td><td>${escapeHtml(l.inspection_notes || '—')}</td>` : ''}
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  }
  // 3. LOCATION MOVEMENT VOUCHER (ALL 16 MANDATORY TRACEABILITY FIELDS)
  else if (docType === 'location_movement' && movement) {
    bodyHtml = `
      <div class="meta-grid">
        <div><div class="meta-label">${ar ? 'رقم الحركة' : 'Movement Reference'}</div><div class="meta-value mono">${escapeHtml(movement.movement_number)}</div></div>
        <div><div class="meta-label">${ar ? 'نوع الحركة' : 'Movement Type'}</div><div class="meta-value">${escapeHtml(movement.movement_type)}</div></div>
        <div><div class="meta-label">${ar ? 'تاريخ ووقت الحركة' : 'Movement Date & Time'}</div><div class="meta-value mono">${escapeHtml(movement.movement_date)} ${escapeHtml(movement.movement_time)}</div></div>
        <div><div class="meta-label">${ar ? 'الحالة' : 'Movement Status'}</div><div class="meta-value">${escapeHtml(movement.movement_status)}</div></div>
        <div><div class="meta-label">${ar ? 'المرجع التشغيلي' : 'Transaction Reference'}</div><div class="meta-value mono">${escapeHtml(movement.reference_number || movement.movement_number || '—')}</div></div>
        <div><div class="meta-label">${ar ? 'الموظف المسؤول' : 'Employee Responsible'}</div><div class="meta-value">${escapeHtml(movement.employee_name)}</div></div>
        <div><div class="meta-label">${ar ? 'اعتماد المشرف' : 'Supervisor Approval'}</div><div class="meta-value">${escapeHtml(movement.supervisor_name || movement.approval_status || '—')}</div></div>
        <div><div class="meta-label">${ar ? 'الملاحظات' : 'Comments'}</div><div class="meta-value">${escapeHtml(movement.comments || '—')}</div></div>
      </div>
      <table>
        <thead>
          <tr>
            <th>${ar ? 'كود الصنف' : 'Item Number'}</th>
            <th>${ar ? 'وصف الصنف' : 'Item Description'}</th>
            <th>${ar ? 'الباركود' : 'Barcode'}</th>
            <th>${ar ? 'المستودع والموقع المصدر' : 'Source Warehouse & Location'}</th>
            <th>${ar ? 'المستودع والموقع الوجهة' : 'Destination Warehouse & Location'}</th>
            <th class="num">${ar ? 'الكمية' : 'Quantity'}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="mono bold">${escapeHtml(movement.item_code)}</td>
            <td>${escapeHtml(movement.item_description)}</td>
            <td class="mono">${escapeHtml(movement.barcode || '—')}</td>
            <td>${escapeHtml(movement.source_warehouse_name || movement.source_warehouse_id || 'External')} — <span class="loc-chip">${escapeHtml(movement.source_location_code || '—')}</span></td>
            <td>${escapeHtml(movement.dest_warehouse_name || movement.dest_warehouse_id || 'External')} — <span class="loc-chip">${escapeHtml(movement.dest_location_code || '—')}</span></td>
            <td class="num bold">${fmtNum(movement.quantity)}</td>
          </tr>
        </tbody>
      </table>
    `;
  }
  // 4. INVENTORY ADJUSTMENT VOUCHER
  else if (docType === 'inventory_adjustment' && adjustment) {
    bodyHtml = `
      <div class="meta-grid">
        <div><div class="meta-label">${ar ? 'رقم التسوية' : 'Adjustment Reference'}</div><div class="meta-value mono">${escapeHtml(adjustment.ref_doc_number || adjustment.tx_number)}</div></div>
        <div><div class="meta-label">${ar ? 'تاريخ التسوية' : 'Adjustment Timestamp'}</div><div class="meta-value mono">${escapeHtml(adjustment.timestamp)}</div></div>
        <div><div class="meta-label">${ar ? 'المستودع' : 'Warehouse'}</div><div class="meta-value">${escapeHtml(ar ? adjustment.warehouse_name_ar || adjustment.warehouse_name : adjustment.warehouse_name || adjustment.warehouse_id)}</div></div>
        <div><div class="meta-label">${ar ? 'الموقع التخزيني المعدل' : 'Adjusted Bin Location'}</div><div class="meta-value"><span class="loc-chip">${escapeHtml(adjustment.location_code || '—')}</span> (${escapeHtml(adjustment.location_zone || '')})</div></div>
        <div><div class="meta-label">${ar ? 'الموظف المسؤول' : 'Responsible Employee'}</div><div class="meta-value">${escapeHtml(adjustment.user_name)}</div></div>
        <div><div class="meta-label">${ar ? 'سبب التسوية' : 'Adjustment Reason'}</div><div class="meta-value">${escapeHtml(adjustment.reason || '—')}</div></div>
      </div>
      <table>
        <thead>
          <tr>
            <th>${ar ? 'كود الصنف' : 'Item #'}</th>
            <th>${ar ? 'وصف الصنف' : 'Item Description'}</th>
            <th>${ar ? 'الباركود' : 'Barcode'}</th>
            <th>${ar ? 'الموقع التخزيني' : 'Bin Location'}</th>
            <th class="num">${ar ? 'التغير في الكمية' : 'Quantity Delta'}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="mono bold">${escapeHtml(adjustment.product_code)}</td>
            <td>${escapeHtml(ar ? adjustment.name_ar || adjustment.search_name : adjustment.search_name)}</td>
            <td class="mono">${escapeHtml(adjustment.barcode || '—')}</td>
            <td><span class="loc-chip">${escapeHtml(adjustment.location_code || '—')}</span></td>
            <td class="num bold">${Number(adjustment.quantity) > 0 ? `+${fmtNum(adjustment.quantity)}` : fmtNum(adjustment.quantity)}</td>
          </tr>
        </tbody>
      </table>
    `;
  }
  // 5. STOCK TRANSACTION & LOCATION HISTORY REPORT (LANDSCAPE, ALL 16 FIELDS)
  else if (docType === 'stock_transaction_report') {
    bodyHtml = `
      <div class="meta-grid">
        <div><div class="meta-label">${ar ? 'نطاق التقرير' : 'Report Scope'}</div><div class="meta-value">${escapeHtml(docData.scopeLabel || 'All Warehouses')}</div></div>
        <div><div class="meta-label">${ar ? 'عدد الحركات المسجلة' : 'Total Posted Movements'}</div><div class="meta-value">${movements.length}</div></div>
      </div>
      <table class="compact-table">
        <thead>
          <tr>
            <th>${ar ? 'التاريخ والوقت' : 'Date / Time'}</th>
            <th>${ar ? 'الصنف' : 'Item #'}</th>
            <th>${ar ? 'الوصف' : 'Description'}</th>
            <th>${ar ? 'الباركود' : 'Barcode'}</th>
            <th class="num">${ar ? 'الكمية' : 'Qty'}</th>
            <th>${ar ? 'المصدر' : 'Source WH / Bin'}</th>
            <th>${ar ? 'الوجهة' : 'Dest WH / Bin'}</th>
            <th>${ar ? 'النوع' : 'Type'}</th>
            <th>${ar ? 'المرجع' : 'Ref #'}</th>
            <th>${ar ? 'الموظف' : 'Employee'}</th>
            <th>${ar ? 'المشرف' : 'Supervisor'}</th>
            <th>${ar ? 'الحالة' : 'Status'}</th>
            <th>${ar ? 'ملاحظات' : 'Comments'}</th>
          </tr>
        </thead>
        <tbody>
          ${movements
            .map(
              (m) => `
            <tr>
              <td class="mono">${escapeHtml(m.movement_date)} ${escapeHtml(String(m.movement_time || '').slice(0, 5))}</td>
              <td class="mono bold">${escapeHtml(m.item_code)}</td>
              <td>${escapeHtml(m.item_description)}</td>
              <td class="mono">${escapeHtml(m.barcode || '—')}</td>
              <td class="num bold">${fmtNum(m.quantity)}</td>
              <td>${escapeHtml(m.source_warehouse_id || 'EXT')} / <span class="mono bold">${escapeHtml(m.source_location_code || '—')}</span></td>
              <td>${escapeHtml(m.dest_warehouse_id || 'EXT')} / <span class="mono bold">${escapeHtml(m.dest_location_code || '—')}</span></td>
              <td>${escapeHtml(m.movement_type)}</td>
              <td class="mono">${escapeHtml(m.reference_number || m.movement_number)}</td>
              <td>${escapeHtml(m.employee_name)}</td>
              <td>${escapeHtml(m.supervisor_name || m.approval_status || '—')}</td>
              <td>${escapeHtml(m.movement_status)}</td>
              <td>${escapeHtml(m.comments || '—')}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  }
  // 6. RETURN RECEIVING DOCUMENT (RMA)
  else if (docType === 'return_receipt' && rma) {
    bodyHtml = `
      <div class="meta-grid">
        <div><div class="meta-label">${ar ? 'العميل' : 'Customer'}</div><div class="meta-value">${escapeHtml(ar ? rma.customer_name_ar || rma.customer_name : rma.customer_name)}</div></div>
        <div><div class="meta-label">${ar ? 'أمر البيع المرتبط' : 'Sales Order #'}</div><div class="meta-value mono">${escapeHtml(rma.sales_order_number)}</div></div>
        <div><div class="meta-label">${ar ? 'مستودع الاستلام' : 'Receiving Warehouse'}</div><div class="meta-value">${escapeHtml(ar ? rma.warehouse_name_ar || rma.warehouse_name : rma.warehouse_name || rma.warehouse_id)}</div></div>
        <div><div class="meta-label">${ar ? 'موقع الحجر والفحص' : 'Quarantine / Return Location'}</div><div class="meta-value"><span class="loc-chip">${escapeHtml(rma.quarantine_location_code || 'C-05-Q')}</span></div></div>
        <div><div class="meta-label">${ar ? 'سبب الإرجاع' : 'Return Reason'}</div><div class="meta-value">${escapeHtml(rma.reason_category)}</div></div>
        <div><div class="meta-label">${ar ? 'قرار الفحص' : 'Inspection Disposition'}</div><div class="meta-value">${escapeHtml(rma.disposition || rma.status)}</div></div>
      </div>
      <table>
        <thead>
          <tr>
            <th>${ar ? 'كود الصنف' : 'Item #'}</th>
            <th>${ar ? 'وصف الصنف' : 'Item Description'}</th>
            <th>${ar ? 'الباركود' : 'Barcode'}</th>
            <th>${ar ? 'موقع الحجر' : 'Quarantine Bin'}</th>
            <th class="num">${ar ? 'الكمية المرتجعة' : 'Returned Qty'}</th>
          </tr>
        </thead>
        <tbody>
          ${lines
            .map(
              (l) => `
            <tr>
              <td class="mono bold">${escapeHtml(l.item_code)}</td>
              <td>${escapeHtml(ar ? l.name_ar || l.item_name : l.item_name)}</td>
              <td class="mono">${escapeHtml(l.barcode || '—')}</td>
              <td><span class="loc-chip">${escapeHtml(rma.quarantine_location_code || 'C-05-Q')}</span></td>
              <td class="num bold">${fmtNum(l.returned_qty)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  }
  // 7. CARTON SHIPPING LABELS
  else if (docType === 'carton_labels') {
    bodyHtml = cartons.length === 0
      ? `<div class="carton-card">${ar ? 'لا توجد كراتين مغلقة لهذا الأمر.' : 'No sealed cartons recorded for this order.'}</div>`
      : cartons
          .map(
            (c, idx) => `
        <div class="carton-card">
          <div style="display:flex;justify-content:space-between;font-weight:800;font-size:13px;margin-bottom:6px;">
            <span class="mono">${escapeHtml(c.carton_number)}</span>
            <span class="mono">BOX ${idx + 1} / ${cartons.length}</span>
          </div>
          <div><strong>${ar ? 'أمر البيع:' : 'Order:'}</strong> <span class="mono">${escapeHtml(order?.order_number)}</span> · ${escapeHtml(ar ? order?.customer_name_ar || order?.customer_name : order?.customer_name)}</div>
          <div><strong>${ar ? 'عنوان التسليم:' : 'Destination:'}</strong> ${escapeHtml(order?.customer_city || '')} — ${escapeHtml(order?.customer_address || '')}</div>
          <div class="mono" style="margin-top:4px;">Weight: ${escapeHtml(c.weight_kg)} kg | ${escapeHtml(c.length_cm)}x${escapeHtml(c.width_cm)}x${escapeHtml(c.height_cm)} cm | Staging: ${escapeHtml(order?.staging_location_code || 'STAGE-DOCK')}</div>
        </div>`
          )
          .join('');
  }
  // 8. PROOF OF DELIVERY (POD) — CUSTOMER DELIVERY DESTINATION ONLY (NO INTERNAL STOCK BIN!)
  else if (docType === 'pod' && pod && order) {
    bodyHtml = `
      <div class="meta-grid">
        <div><div class="meta-label">${ar ? 'العميل' : 'Customer'}</div><div class="meta-value">${escapeHtml(ar ? order.customer_name_ar || order.customer_name : order.customer_name)}</div></div>
        <div><div class="meta-label">${ar ? 'رقم أمر البيع' : 'Sales Order #'}</div><div class="meta-value mono">${escapeHtml(order.order_number)}</div></div>
        <div class="span-2"><div class="meta-label">${ar ? 'عنوان التسليم النهائي' : 'Customer Delivery Destination'}</div><div class="meta-value">${escapeHtml(order.customer_address || '')}, ${escapeHtml(order.customer_city || '')}</div></div>
        <div><div class="meta-label">${ar ? 'مرجع الشحن / البوليصة' : 'Delivery / BOL Reference'}</div><div class="meta-value mono">${escapeHtml(shipping?.bol_number || shipping?.shipment_number || '—')}</div></div>
        <div><div class="meta-label">${ar ? 'تاريخ التسليم' : 'Delivery Date'}</div><div class="meta-value mono">${escapeHtml(pod.delivery_date)}</div></div>
        <div><div class="meta-label">${ar ? 'اسم المستلم' : 'Received By'}</div><div class="meta-value">${escapeHtml(pod.received_by)}</div></div>
        <div><div class="meta-label">${ar ? 'نتيجة التسليم' : 'Delivery Outcome'}</div><div class="meta-value">${escapeHtml(pod.outcome)}</div></div>
        <div><div class="meta-label">${ar ? 'مندوب التسليم' : 'Delivery Representative'}</div><div class="meta-value">${escapeHtml(pod.delivery_rep || shipping?.driver_name || '—')}</div></div>
        <div><div class="meta-label">${ar ? 'المستلم / الفروق' : 'Delivered / Exceptions'}</div><div class="meta-value">${fmtNum(pod.delivered_qty)} (${ar ? 'نقص' : 'Missing'}: ${fmtNum(pod.missing_qty || 0)}, ${ar ? 'تالف' : 'Damaged'}: ${fmtNum(pod.damaged_qty || 0)})</div></div>
        ${pod.notes ? `<div class="span-2"><div class="meta-label">${ar ? 'ملاحظات التسليم' : 'Delivery Remarks'}</div><div class="meta-value">${escapeHtml(pod.notes)}</div></div>` : ''}
      </div>
      <table>
        <thead>
          <tr>
            <th>${ar ? 'كود الصنف' : 'Item #'}</th>
            <th>${ar ? 'وصف الصنف' : 'Item Description'}</th>
            <th class="num">${ar ? 'الكمية المشحونة' : 'Shipped Qty'}</th>
            <th class="num">${ar ? 'الكمية المسلمة' : 'Delivered Qty'}</th>
          </tr>
        </thead>
        <tbody>
          ${lines
            .map(
              (l) => `
            <tr>
              <td class="mono bold">${escapeHtml(l.item_code)}</td>
              <td>${escapeHtml(ar ? l.name_ar || l.search_name : l.search_name)}</td>
              <td class="num">${fmtNum(l.shipped_qty || l.ordered_qty)}</td>
              <td class="num bold">${fmtNum(l.delivered_qty || l.shipped_qty || l.ordered_qty)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  }
  // 9. ALL OTHER ORDER DOCUMENTS (Sales Order, Picking List, Picking Confirmation, Packing Document, Delivery Permission, Shipping/BOL, Pro Forma, Tax Invoice)
  else if (order) {
    const isPicking = docType === 'picking_list' || docType === 'picking_confirmation';
    const isPacking = docType === 'packing_list';
    const isShipping = docType === 'bill_of_lading' || docType === 'delivery_permission';
    const isInvoice = docType === 'customer_invoice' || docType === 'proforma_invoice';

    bodyHtml = `
      <div class="meta-grid">
        <div><div class="meta-label">${ar ? 'العميل' : 'Customer'}</div><div class="meta-value">${escapeHtml(ar ? order.customer_name_ar || order.customer_name : order.customer_name)}</div></div>
        <div><div class="meta-label">${ar ? 'رقم أمر البيع' : 'Sales Order #'}</div><div class="meta-value mono">${escapeHtml(order.order_number)}</div></div>
        <div><div class="meta-label">${ar ? 'عنوان العميل' : 'Delivery Address'}</div><div class="meta-value">${escapeHtml(order.customer_address || '')}, ${escapeHtml(order.customer_city || '')}</div></div>
        <div><div class="meta-label">${ar ? 'المستودع المصدر' : 'Source / Dispatch Warehouse'}</div><div class="meta-value">${escapeHtml(ar ? order.warehouse_name_ar || order.warehouse_name : order.warehouse_name || order.warehouse_id)}</div></div>
        ${
          isPicking && picking
            ? `
          <div><div class="meta-label">${ar ? 'رقم أمر الالتقاط' : 'Pick List #'}</div><div class="meta-value mono">${escapeHtml(picking.picking_number)}</div></div>
          <div><div class="meta-label">${ar ? 'موظف الالتقاط' : 'Assigned Picker'}</div><div class="meta-value">${escapeHtml(picking.assigned_picker_name || picking.picker_name || '—')}</div></div>
        `
            : ''
        }
        ${
          isPacking
            ? `
          <div><div class="meta-label">${ar ? 'موقع التعبئة والتغليف' : 'Packing / Staging Location'}</div><div class="meta-value"><span class="loc-chip">${escapeHtml(packing?.packing_location_code || order.packing_location_code || 'PACK-STN')}</span></div></div>
          <div><div class="meta-label">${ar ? 'إجمالي الكراتين' : 'Total Sealed Cartons'}</div><div class="meta-value">${cartons.length || fmtNum(order.carton_count || 0)}</div></div>
        `
            : ''
        }
        ${
          isShipping
            ? `
          <div><div class="meta-label">${ar ? 'موقع تجهيز الشحن' : 'Shipping Staging Location'}</div><div class="meta-value"><span class="loc-chip">${escapeHtml(shipping?.staging_location_code || order.staging_location_code || 'STAGE-DOCK')}</span></div></div>
          <div><div class="meta-label">${ar ? 'شركة الشحن / البوليصة' : 'Carrier / BOL #'}</div><div class="meta-value">${escapeHtml(shipping?.shipping_company || order.carrier_name || order.delivery_method)} ${shipping?.bol_number ? `(${escapeHtml(shipping.bol_number)})` : ''}</div></div>
          ${
            docType === 'delivery_permission'
              ? `<div><div class="meta-label">${ar ? 'إجازة العميل الأسبوعية' : 'Customer Weekly Holiday'}</div><div class="meta-value">${escapeHtml(order.customer_weekly_holiday || 'Friday')}</div></div>
                 <div><div class="meta-label">${ar ? 'تصريح الخروج' : 'Gate Release'}</div><div class="meta-value">${ar ? 'معتمد للخروج' : 'Outbound Gate Authorized'}</div></div>`
              : ''
          }
        `
            : ''
        }
        ${
          isInvoice && invoice
            ? `
          <div><div class="meta-label">${ar ? 'رقم الفاتورة' : 'Invoice #'}</div><div class="meta-value mono">${escapeHtml(invoice.invoice_number)}</div></div>
          <div><div class="meta-label">${ar ? 'الرقم الضريبي للعميل' : 'Customer Tax Reg #'}</div><div class="meta-value mono">${escapeHtml(order.customer_tax || 'N/A')}</div></div>
        `
            : ''
        }
      </div>

      <table>
        <thead>
          <tr>
            <th>${ar ? 'كود الصنف' : 'Item #'}</th>
            <th>${ar ? 'وصف الصنف' : 'Item Description'}</th>
            ${
              isPicking
                ? `<th>${ar ? 'موقع الالتقاط المصدر' : 'Source Picking Bin'}</th><th>${ar ? 'الباركود' : 'Barcode'}</th>`
                : isPacking
                ? `<th>${ar ? 'موقع الالتقاط' : 'Picking Source Bin'}</th><th>${ar ? 'موقع التعبئة' : 'Packing Location'}</th>`
                : !showFinancialCols
                ? `<th>${ar ? 'الموقع التخزيني' : 'Warehouse Location'}</th>`
                : `<th>${ar ? 'المستودع / الموقع' : 'Warehouse / Bin'}</th>`
            }
            <th class="num">${ar ? 'المطلوب' : 'Ordered Qty'}</th>
            ${isPicking ? `<th class="num">${ar ? 'الملتقط' : 'Picked Qty'}</th>` : ''}
            ${docType === 'picking_confirmation' ? `<th class="num">${ar ? 'الفرق' : 'Variance'}</th>` : ''}
            ${isPacking ? `<th class="num">${ar ? 'المعبأ' : 'Packed Qty'}</th>` : ''}
            ${showFinancialCols ? `<th class="num">${ar ? 'سعر الوحدة' : 'Unit Price'}</th><th class="num">${ar ? 'الإجمالي' : 'Line Total'}</th>` : ''}
          </tr>
        </thead>
        <tbody>
          ${lines
            .map((l) => {
              const pickVar = Number(l.picked_qty || 0) - Number(l.ordered_qty || 0);
              const srcBin = l.source_location_code || l.requested_location || 'A-01-01';
              return `
                <tr>
                  <td class="mono bold">${escapeHtml(l.item_code)}</td>
                  <td>${escapeHtml(ar ? l.name_ar || l.search_name : l.search_name)}</td>
                  ${
                    isPicking
                      ? `<td><span class="loc-chip">${escapeHtml(srcBin)}</span></td><td class="mono">${escapeHtml(l.barcode || '—')}</td>`
                      : isPacking
                      ? `<td><span class="loc-chip">${escapeHtml(srcBin)}</span></td><td><span class="loc-chip">${escapeHtml(l.packing_location_code || packing?.packing_location_code || 'PACK-STN')}</span></td>`
                      : !showFinancialCols
                      ? `<td><span class="loc-chip">${escapeHtml(isShipping ? l.staging_location_code || srcBin : srcBin)}</span></td>`
                      : `<td>${escapeHtml(order.warehouse_code || order.warehouse_id)} / <span class="mono">${escapeHtml(srcBin)}</span></td>`
                  }
                  <td class="num">${fmtNum(l.ordered_qty)}</td>
                  ${isPicking ? `<td class="num bold">${fmtNum(l.picked_qty || 0)}</td>` : ''}
                  ${docType === 'picking_confirmation' ? `<td class="num">${pickVar}</td>` : ''}
                  ${isPacking ? `<td class="num bold">${fmtNum(l.packed_qty || 0)}</td>` : ''}
                  ${showFinancialCols ? `<td class="num">${escapeHtml(formatMoney(l.unit_price))}</td><td class="num bold">${escapeHtml(formatMoney(l.line_total))}</td>` : ''}
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>

      ${
        isPacking && cartons.length > 0
          ? `
        <div class="section-heading">${ar ? 'تفاصيل الكراتين المغلقة' : 'Sealed Carton Manifest'}</div>
        <table>
          <thead>
            <tr>
              <th>${ar ? 'رقم الكرتونة' : 'Carton #'}</th>
              <th class="num">${ar ? 'الوزن (كجم)' : 'Weight (kg)'}</th>
              <th>${ar ? 'الأبعاد (سم)' : 'Dimensions (cm)'}</th>
              <th>${ar ? 'موظف التعبئة' : 'Packed By'}</th>
            </tr>
          </thead>
          <tbody>
            ${cartons
              .map(
                (c) => `
              <tr>
                <td class="mono bold">${escapeHtml(c.carton_number)}</td>
                <td class="num">${escapeHtml(c.weight_kg)}</td>
                <td class="mono">${escapeHtml(c.length_cm)} x ${escapeHtml(c.width_cm)} x ${escapeHtml(c.height_cm)}</td>
                <td>${escapeHtml(c.packed_by || '—')}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      `
          : ''
      }

      ${
        showFinancialCols
          ? `
        <div class="totals-wrap">
          <div class="totals-box">
            <div class="totals-row"><span>${ar ? 'الإجمالي الفرعي' : 'Subtotal'}</span><span class="num">${escapeHtml(formatMoney(order.subtotal))}</span></div>
            <div class="totals-row"><span>${ar ? 'ضريبة القيمة المضافة (14%)' : 'VAT (14%)'}</span><span class="num">${escapeHtml(formatMoney(order.tax_amount))}</span></div>
            <div class="totals-row grand"><span>${ar ? 'الإجمالي المستحق' : 'Total Due'}</span><span class="num">${escapeHtml(formatMoney(order.total_amount))}</span></div>
          </div>
        </div>
      `
          : ''
      }
    `;
  }

  const sigHtml = `
    <div class="sig-block">
      <div>
        <div>${ar ? 'أعد بواسطة' : 'Prepared By'}: <strong>${escapeHtml(preparedBy)}</strong></div>
        <div class="sig-line">${ar ? 'التوقيع' : 'Signature'}</div>
      </div>
      <div>
        <div>${ar ? 'إشراف المستودع والعمليات' : 'Warehouse / Operations Supervisor'}</div>
        <div class="sig-line">${ar ? 'الاسم والتوقيع' : 'Name & Signature'}</div>
      </div>
      <div>
        <div>${
          docType === 'pod' && pod?.received_by
            ? `${ar ? 'توقيع المستلم' : 'Signed By'}: <strong>${escapeHtml(pod.received_by)}</strong>`
            : ar
            ? 'المستلم المعتمد'
            : 'Authorized Receiver'
        }</div>
        <div class="sig-line">${ar ? 'الختم والتوقيع' : 'Stamp & Signature'}</div>
      </div>
    </div>
  `;

  return `
    <section class="doc-sheet ${tpl.orientation}">
      ${headerHtml}
      ${bodyHtml}
      ${sigHtml}
    </section>
  `;
}

export function buildStandaloneDocumentHtml(
  docs: Array<Record<string, any>>,
  lang: Language,
  preparedBy: string,
  canViewFinance: boolean
): string {
  const dir: 'ltr' | 'rtl' = lang === 'ar' ? 'rtl' : 'ltr';
  const firstTpl = docs.length > 0 ? getDocumentTemplate(String(docs[0].docType || 'sales_order')) : getDocumentTemplate('sales_order');
  const title = docs.length === 1 ? `${firstTpl.en} — ${String(docs[0].referenceNumber || '')}` : `APT ERP + WMS Documents (${docs.length})`;

  const sheets = docs.map((d) => renderDocBody(d, lang, preparedBy, canViewFinance)).join('\n');

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>${getBaseStyles(firstTpl.orientation, dir)}</style>
</head>
<body>
  <div class="doc-stack">
    ${sheets}
  </div>
</body>
</html>`;
}

export function buildStandaloneReportHtml(params: {
  title: string;
  subtitle?: string;
  columns: string[];
  rows: Array<Record<string, any>>;
  lang: Language;
  preparedBy: string;
  filtersSummary?: string;
}): string {
  const dir: 'ltr' | 'rtl' = params.lang === 'ar' ? 'rtl' : 'ltr';
  const ar = params.lang === 'ar';
  const today = new Date().toISOString().replace('T', ' ').substring(0, 16);

  const headCells = params.columns
    .map((c) => `<th>${escapeHtml(c.replace(/_/g, ' '))}</th>`)
    .join('');

  const bodyRows = params.rows
    .map(
      (r) =>
        `<tr>${params.columns
          .map((c) => {
            const val = r[c];
            const isNumeric = typeof val === 'number';
            return `<td class="${isNumeric ? 'num' : ''}">${escapeHtml(val === null || val === undefined ? '—' : isNumeric ? val.toLocaleString('en-US') : val)}</td>`;
          })
          .join('')}</tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="${params.lang}" dir="${dir}">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(params.title)}</title>
  <style>${getBaseStyles('landscape', dir)}</style>
</head>
<body>
  <div class="doc-stack">
    <section class="doc-sheet landscape">
      <div class="doc-header">
        <div>
          <div class="brand-title">APT Commercial Trading</div>
          <div class="doc-title">${escapeHtml(params.title)}</div>
          ${params.subtitle ? `<div style="font-size:10px;color:#475569;margin-top:2px;">${escapeHtml(params.subtitle)}</div>` : ''}
        </div>
        <div class="doc-ref-box">
          <div class="doc-ref-num">${escapeHtml(today)}</div>
          <div>${ar ? 'إجمالي السجلات' : 'Records'}: ${params.rows.length}</div>
        </div>
      </div>
      ${
        params.filtersSummary
          ? `<div class="meta-grid"><div class="span-2"><div class="meta-label">${ar ? 'معايير التصفية' : 'Applied Filters'}</div><div class="meta-value">${escapeHtml(params.filtersSummary)}</div></div></div>`
          : ''
      }
      <table class="compact-table">
        <thead><tr>${headCells}</tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
      <div class="sig-block">
        <div>${ar ? 'أعد بواسطة' : 'Generated By'}: <strong>${escapeHtml(params.preparedBy)}</strong></div>
        <div>${ar ? 'المراجعة المالية / التشغيلية' : 'Operational / Financial Review'}: ________________</div>
        <div>${ar ? 'التاريخ' : 'Date'}: <span class="mono">${escapeHtml(today.slice(0, 10))}</span></div>
      </div>
    </section>
  </div>
</body>
</html>`;
}

/**
 * Isolated hidden-iframe print execution.
 * Strictly prints ONLY the standalone document HTML — never touches or prints the parent React DOM.
 */
export function printIsolatedHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.visibility = 'hidden';
      document.body.appendChild(iframe);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 500);
        resolve();
      };

      const win = iframe.contentWindow;
      const doc = win?.document;
      if (!win || !doc) {
        cleanup();
        reject(new Error('Unable to initialize isolated print frame.'));
        return;
      }

      doc.open();
      doc.write(html);
      doc.close();

      win.addEventListener('afterprint', cleanup, { once: true });

      setTimeout(() => {
        try {
          win.focus();
          win.print();
        } catch (err) {
          cleanup();
          reject(err);
          return;
        }
        // Fallback cleanup if browser does not fire afterprint
        setTimeout(cleanup, 2500);
      }, 150);
    } catch (err) {
      reject(err);
    }
  });
}

export function exportPrintReadyHtml(html: string, filename: string): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'apt-document.html';
  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName.endsWith('.html') ? safeName : `${safeName}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
