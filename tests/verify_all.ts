/**
 * APT ERP + WMS — Comprehensive 20-Suite Automated Integration & Business Logic Verification
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';

async function runTests() {
  const originalCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apt-erp-test-'));
  process.chdir(tmpDir);

  const { createApp } = await import(path.join(originalCwd, 'server.ts'));
  const app = createApp();

  const server = await new Promise<http.Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

  async function api(
    route: string,
    options: { method?: string; token?: string; cookie?: string; extraHeaders?: Record<string, string>; body?: unknown } = {}
  ) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(options.extraHeaders || {}) };
    if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
    if (options.cookie) headers['Cookie'] = options.cookie;
    const res = await fetch(`${baseUrl}${route}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, headers: res.headers };
  }

  try {
    console.log('--- APT ERP + WMS: Running 25 Mandatory Automated Test Suites ---');

    // TEST 0: Auth status + First-run Admin Bootstrap
    const st = await api('/auth/status');
    assert.equal(st.status, 200);
    assert.equal(st.data.requiresAdminSetup, true);

    const boot = await api('/auth/bootstrap-admin', {
      method: 'POST',
      body: { password: 'AdminStrongPassword!2026' },
    });
    assert.equal(boot.status, 200);
    const adminToken = boot.data.token as string;
    assert.ok(adminToken);

    // Configure passwords for warehouse/dept operators needed across tests
    for (const uid of ['USR-05', 'USR-06', 'USR-07', 'USR-WH1', 'USR-WH2', 'USR-WH3', 'USR-WH4']) {
      const sp = await api(`/admin/users/${uid}/password`, {
        method: 'PATCH',
        token: adminToken,
        body: { password: 'DeptPassword!2026' },
      });
      assert.equal(sp.status, 200);
    }

    const wh1Login = await api('/auth/login', {
      method: 'POST',
      body: { email: 'wh1@apt-corp.com', password: 'DeptPassword!2026' },
    });
    assert.equal(wh1Login.status, 200);
    const wh1Token = wh1Login.data.token as string;

    const wh2Login = await api('/auth/login', {
      method: 'POST',
      body: { email: 'wh2@apt-corp.com', password: 'DeptPassword!2026' },
    });
    assert.equal(wh2Login.status, 200);
    const wh2Token = wh2Login.data.token as string;

    const whMgrLogin = await api('/auth/login', {
      method: 'POST',
      body: { email: 'warehouse@apt-corp.com', password: 'DeptPassword!2026' },
    });
    assert.equal(whMgrLogin.status, 200);
    const whMgrToken = whMgrLogin.data.token as string;

    // =========================================================================
    // TEST 1: Full End-to-End Sales -> Review -> Allocate -> Pick -> Pack -> Ship -> POD -> Finance -> Close (Anshas 1)
    // =========================================================================
    const createOrder = await api('/orders', {
      method: 'POST',
      token: adminToken,
      body: {
        customerId: 'CUST-001',
        warehouseId: 'WH-ANS1',
        deliveryMethod: 'Customer Warehouse Delivery',
        priority: 'Urgent',
        lines: [{ productId: 'ITEM-001', warehouseId: 'WH-ANS1', orderedQty: 2, discountPct: 0 }],
        submitForReview: true,
      },
    });
    assert.equal(createOrder.status, 201);
    const soId1 = createOrder.data.orderId as string;
    const soNum1 = createOrder.data.orderNumber as string;

    const rev1 = await api('/operations/review', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId1, decision: 'Approve', customerHoldChecked: true, documentsChecked: true },
    });
    assert.equal(rev1.status, 200);
    assert.equal(rev1.data.status, 'Approved');

    const alloc1 = await api('/operations/allocate', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId1 },
    });
    assert.equal(alloc1.status, 200);

    const pickCreate1 = await api('/picking/create', {
      method: 'POST',
      token: wh1Token,
      body: { orderId: soId1, warehouseId: 'WH-ANS1' },
    });
    assert.equal(pickCreate1.status, 201);
    const pickId1 = pickCreate1.data.id as string;

    const pickConfirm1 = await api(`/picking/${pickId1}/confirm`, {
      method: 'POST',
      token: wh1Token,
      body: {},
    });
    assert.equal(pickConfirm1.status, 200);
    assert.equal(pickConfirm1.data.attributedUser, 'Karim Soliman (Anshas 1)');

    const s1 = await api('/packing/scan', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId1, barcode: '6221000000018', stationId: 'STN-T1', idempotencyKey: `k1-${Date.now()}`, pendingCounts: {} },
    });
    assert.equal(s1.status, 200);
    assert.equal(s1.data.result, 'VALID');

    await new Promise((r) => setTimeout(r, 850));
    const s2 = await api('/packing/scan', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId1, barcode: '6221000000018', stationId: 'STN-T1', idempotencyKey: `k2-${Date.now()}`, pendingCounts: { 'ITEM-001': 1 } },
    });
    assert.equal(s2.status, 200);
    assert.equal(s2.data.result, 'VALID');

    const ctn1 = await api('/packing/cartons', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId1, items: [{ productId: 'ITEM-001', quantity: 2 }], weightKg: 2.1, dimensionsCm: { l: 30, w: 20, h: 15 } },
    });
    assert.equal(ctn1.status, 201);

    const packDone1 = await api(`/packing/${soId1}/complete`, { method: 'POST', token: adminToken, body: {} });
    assert.equal(packDone1.status, 200);

    const ship1 = await api('/shipping/dispatch', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId1, deliveryType: 'Customer Warehouse Delivery', shippingCompany: 'APT Internal Fleet' },
    });
    assert.equal(ship1.status, 201);

    const pod1 = await api('/delivery/confirm', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId1, outcome: 'Full Delivery', receivedBy: 'Eng. Karim Site Manager', deliveredQty: 2 },
    });
    assert.equal(pod1.status, 201);
    assert.ok(pod1.data.invoiceNumber);

    const finSummary = await api('/finance/summary', { token: adminToken });
    const inv1 = (finSummary.data.invoices as Array<Record<string, unknown>>).find((i) => i.sales_order_id === soId1);
    assert.ok(inv1, 'Sales Invoice auto-generated upon POD');

    const pay1 = await api(`/finance/invoices/${inv1.id}/payment`, {
      method: 'POST',
      token: adminToken,
      body: { amount: inv1.total_amount },
    });
    assert.equal(pay1.status, 200);
    assert.equal(pay1.data.paymentStatus, 'Paid');

    const close1 = await api(`/finance/orders/${soId1}/close`, { method: 'POST', token: adminToken });
    assert.equal(close1.status, 200);
    console.log('✓ Test 1 passed: Full E2E Sales -> Ops -> Allocate -> Pick -> Pack -> Ship -> POD -> Finance -> Closed');

    // =========================================================================
    // TEST 2: Picking Separation (Printed != Picked) & Partial Pick Exception
    // =========================================================================
    const so2Res = await api('/orders', {
      method: 'POST',
      token: adminToken,
      body: {
        customerId: 'CUST-002',
        warehouseId: 'WH-ANS1',
        lines: [{ productId: 'ITEM-002', warehouseId: 'WH-ANS1', orderedQty: 3 }],
      },
    });
    const soId2 = so2Res.data.orderId as string;
    await api('/operations/review', { method: 'POST', token: adminToken, body: { orderId: soId2, decision: 'Approve', customerHoldChecked: true, documentsChecked: true } });
    await api('/operations/allocate', { method: 'POST', token: adminToken, body: { orderId: soId2 } });
    const pk2 = await api('/picking/create', { method: 'POST', token: adminToken, body: { orderId: soId2, warehouseId: 'WH-ANS1' } });
    const pkId2 = pk2.data.id as string;

    await api(`/picking/${pkId2}/start`, { method: 'POST', token: adminToken, body: { markPrinted: true } });
    const so2Check = await api(`/orders/${soId2}`, { token: adminToken });
    assert.equal(so2Check.data.order.status, 'Picking In Progress');

    const blockedScan = await api('/packing/scan', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId2, barcode: '6221000000025', stationId: 'STN-T2' },
    });
    assert.equal(blockedScan.status, 422);

    const pkListAll = await api('/picking', { token: adminToken });
    const pkObj2 = (pkListAll.data.pickingOrders as Array<Record<string, unknown>>).find((p) => p.id === pkId2)!;
    const pkLine2 = (pkObj2.lines as Array<Record<string, unknown>>)[0];

    const badPartial = await api(`/picking/${pkId2}/confirm`, {
      method: 'POST',
      token: adminToken,
      body: {
        pickDeltaQuantities: { [String(pkLine2.id)]: 2 },
        exceptionReasons: { [String(pkLine2.id)]: 'Bin shortage 1 unit' },
        allowPartial: false,
      },
    });
    assert.equal(badPartial.status, 422);

    const goodPartial = await api(`/picking/${pkId2}/confirm`, {
      method: 'POST',
      token: adminToken,
      body: {
        pickDeltaQuantities: { [String(pkLine2.id)]: 2 },
        exceptionReasons: { [String(pkLine2.id)]: 'Bin shortage 1 unit' },
        allowPartial: true,
      },
    });
    assert.equal(goodPartial.status, 200);
    assert.equal(goodPartial.data.status, 'Partially Picked');
    console.log('✓ Test 2 passed: Picking separation (Printed != Picked) & Partial Pick exception gating');

    // =========================================================================
    // TEST 3: Batch Scanning (Valid, Wrong Item, 800ms Duplicate, Excess Qty, Idempotency)
    // =========================================================================
    const idemKey = `IDEM-${Date.now()}`;
    const scanValid = await api('/packing/scan', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId2, barcode: '6221000000025', stationId: 'STN-T3', idempotencyKey: idemKey, pendingCounts: {} },
    });
    assert.equal(scanValid.data.result, 'VALID');

    const scanReplay = await api('/packing/scan', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId2, barcode: '6221000000025', stationId: 'STN-T3', idempotencyKey: idemKey, pendingCounts: {} },
    });
    assert.equal(scanReplay.data.idempotentReplay, true);

    const scanDup = await api('/packing/scan', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId2, barcode: '6221000000025', stationId: 'STN-T3', idempotencyKey: `dup-${Date.now()}`, pendingCounts: { 'ITEM-002': 1 } },
    });
    assert.equal(scanDup.data.result, 'DUPLICATE');

    const scanWrong = await api('/packing/scan', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId2, barcode: '6221000000087', stationId: 'STN-T3', idempotencyKey: `w-${Date.now()}`, pendingCounts: { 'ITEM-002': 1 } },
    });
    assert.equal(scanWrong.data.result, 'WRONG_ITEM');

    await new Promise((r) => setTimeout(r, 850));
    const scanExcess = await api('/packing/scan', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId2, barcode: '6221000000025', stationId: 'STN-T3', idempotencyKey: `ex-${Date.now()}`, pendingCounts: { 'ITEM-002': 2 } },
    });
    assert.equal(scanExcess.data.result, 'EXCESS_QUANTITY');
    console.log('✓ Test 3 passed: Batch Scanning validation, 800ms duplicate, wrong item, excess qty, and idempotency');

    // =========================================================================
    // TEST 4: Packing Carton Weight/Dims & Mismatch Blocking Unless Override
    // =========================================================================
    const ctn2 = await api('/packing/cartons', {
      method: 'POST',
      token: adminToken,
      body: { orderId: soId2, items: [{ productId: 'ITEM-002', quantity: 2 }], weightKg: 6.4, dimensionsCm: { l: 40, w: 30, h: 25 } },
    });
    assert.equal(ctn2.status, 201);

    const packBlocked = await api(`/packing/${soId2}/complete`, { method: 'POST', token: adminToken, body: {} });
    assert.equal(packBlocked.status, 422);

    const packOverride = await api(`/packing/${soId2}/complete`, {
      method: 'POST',
      token: adminToken,
      body: { overrideReason: 'Customer approved short shipment of 2/3 units' },
    });
    assert.equal(packOverride.status, 200);
    console.log('✓ Test 4 passed: Packing mismatch blocked & authorized override succeeds');

    // =========================================================================
    // TEST 5: RBAC Permissions & Strict Financial Hiding (Warehouse/Packing/Shipping)
    // =========================================================================
    for (const email of ['warehouse@apt-corp.com', 'packing@apt-corp.com', 'shipping@apt-corp.com']) {
      const login = await api('/auth/login', { method: 'POST', body: { email, password: 'DeptPassword!2026' } });
      assert.equal(login.status, 200);
      const tok = login.data.token as string;

      const home = await api('/home/invoices-all', { token: tok });
      assert.equal(home.status, 200);
      assert.equal(home.data.warehouseReceiving[0].total_amount, null);

      const ords = await api('/orders?page=1&pageSize=5', { token: tok });
      assert.equal(ords.status, 200);
      assert.equal(ords.data.orders[0].total_amount, null);

      const ctrl = await api('/orders/control-center?page=1&pageSize=5', { token: tok });
      assert.equal(ctrl.status, 200);
      assert.equal(ctrl.data.orders[0].total_amount, null);

      const prods = await api('/products', { token: tok });
      assert.equal(prods.status, 200);
      assert.equal(prods.data.products[0].selling_price, null);
      assert.equal(prods.data.products[0].standard_cost, null);

      const finDeny = await api('/finance/summary', { token: tok });
      assert.equal(finDeny.status, 403);

      const invPrintDeny = await api(`/print/document/customer_invoice/${soNum1}`, { token: tok });
      assert.equal(invPrintDeny.status, 403);
    }
    console.log('✓ Test 5 passed: RBAC financial hiding & 403 enforcement verified across Warehouse, Packing, and Shipping');

    // =========================================================================
    // TEST 6: Contextual Printing & Reprint Version Tracking (v1 -> v2)
    // =========================================================================
    const prDoc = await api(`/print/document/picking_list/${soNum1}`, { token: adminToken });
    assert.equal(prDoc.status, 200);
    assert.equal(prDoc.data.lines[0].unit_price, null);

    const prInv = await api(`/print/document/customer_invoice/${soNum1}`, { token: adminToken });
    assert.equal(prInv.status, 200);
    assert.ok(Number(prInv.data.order.total_amount) > 0);

    const prLog1 = await api('/print/log', {
      method: 'POST',
      token: adminToken,
      body: { documentType: 'picking_list', orderNumber: soNum1, referenceNumber: soNum1, paperSize: 'A5', copies: 2 },
    });
    assert.equal(prLog1.status, 201);
    assert.equal(prLog1.data.documentVersion, 1);
    assert.equal(prLog1.data.isReprint, false);

    const prLog2 = await api('/print/log', {
      method: 'POST',
      token: adminToken,
      body: { documentType: 'picking_list', orderNumber: soNum1, referenceNumber: soNum1, paperSize: 'A5', copies: 1 },
    });
    assert.equal(prLog2.status, 201);
    assert.equal(prLog2.data.documentVersion, 2);
    assert.equal(prLog2.data.isReprint, true);

    const prHist = await api(`/print/history?orderNumber=${encodeURIComponent(soNum1)}`, { token: adminToken });
    assert.ok((prHist.data.jobs as Array<Record<string, unknown>>).some((j) => j.document_version === 2 && j.is_reprint === 1));
    console.log('✓ Test 6 passed: Contextual document printing & Reprint v1 -> v2 tracking verified');

    // =========================================================================
    // TEST 7: Multi-User Optimistic Locking Conflict (HTTP 409)
    // =========================================================================
    const draftRes = await api('/orders', {
      method: 'POST',
      token: adminToken,
      body: {
        customerId: 'CUST-001',
        warehouseId: 'WH-ANS1',
        lines: [{ productId: 'ITEM-001', warehouseId: 'WH-ANS1', orderedQty: 4 }],
        submitForReview: false,
      },
    });
    const draftId = draftRes.data.orderId as string;

    const updA = await api(`/orders/${draftId}`, {
      method: 'PUT',
      token: adminToken,
      body: { notes: 'User A update', expectedVersion: 1 },
    });
    assert.equal(updA.status, 200);

    const updB = await api(`/orders/${draftId}`, {
      method: 'PUT',
      token: adminToken,
      body: { notes: 'User B stale overwrite', expectedVersion: 1 },
    });
    assert.equal(updB.status, 409);
    console.log('✓ Test 7 passed: Optimistic Concurrency Conflict (HTTP 409) verified');

    // =========================================================================
    // TEST 8: Data Integrity, Backup Export & Transactional Restore
    // =========================================================================
    const backup = await api('/admin/backup', { token: adminToken });
    assert.equal(backup.status, 200);
    assert.ok(Array.isArray(backup.data.tables.sales_orders));
    const countBefore = (backup.data.tables.sales_orders as unknown[]).length;

    const restore = await api('/admin/restore', {
      method: 'POST',
      token: adminToken,
      body: { tables: backup.data.tables },
    });
    assert.equal(restore.status, 200);
    assert.equal(restore.data.restoredCounts.sales_orders, countBefore);
    console.log('✓ Test 8 passed: Full Backup & Transactional Restore integrity verified');

    // =========================================================================
    // TEST 9: Control Center Bulk Pre-Validation & Execution Without Rule Bypass
    // =========================================================================
    // SO-102 is Pending Review; draftId is Draft (ineligible for approve)
    const bulkVal = await api('/orders/bulk-validate', {
      method: 'POST',
      token: adminToken,
      body: { orderIds: ['SO-102', draftId], action: 'approve' },
    });
    assert.equal(bulkVal.status, 200);
    assert.equal(bulkVal.data.eligible.length, 1);
    assert.equal(bulkVal.data.eligible[0].orderId, 'SO-102');
    assert.equal(bulkVal.data.blocked.length, 1);
    assert.equal(bulkVal.data.blocked[0].orderId, draftId);

    const bulkExec = await api('/orders/bulk-action', {
      method: 'POST',
      token: adminToken,
      body: { orderIds: ['SO-102', draftId], action: 'approve', notes: 'Approved in batch' },
    });
    assert.equal(bulkExec.status, 200);
    assert.equal(bulkExec.data.succeeded.length, 1);
    assert.equal(bulkExec.data.blocked.length, 1);

    const so102After = await api('/orders/SO-102', { token: adminToken });
    assert.equal(so102After.data.order.status, 'Approved');
    console.log('✓ Test 9 passed: Bulk selection pre-validation & mixed eligible/blocked batch execution verified');

    // =========================================================================
    // TEST 10: Cumulative Delta Picking + Duplicate/Over-Pick Blocking + Authenticated Attribution
    // =========================================================================
    const cumOrderRes = await api('/orders', {
      method: 'POST',
      token: adminToken,
      body: {
        customerId: 'CUST-001',
        warehouseId: 'WH-ANS1',
        lines: [{ productId: 'ITEM-001', warehouseId: 'WH-ANS1', orderedQty: 5 }],
      },
    });
    const cumOrderId = cumOrderRes.data.orderId as string;
    await api('/operations/review', { method: 'POST', token: adminToken, body: { orderId: cumOrderId, decision: 'Approve', customerHoldChecked: true, documentsChecked: true } });
    await api('/operations/allocate', { method: 'POST', token: adminToken, body: { orderId: cumOrderId } });
    const cumPkCreate = await api('/picking/create', { method: 'POST', token: wh1Token, body: { orderId: cumOrderId, warehouseId: 'WH-ANS1' } });
    assert.equal(cumPkCreate.status, 201);
    const cumPkId = cumPkCreate.data.id as string;

    const cumPkFetch = await api('/picking?warehouseId=WH-ANS1', { token: wh1Token });
    const cumPkObj = (cumPkFetch.data.pickingOrders as Array<Record<string, any>>).find((p) => p.id === cumPkId)!;
    const cumLineId = String(cumPkObj.lines[0].id);

    // First picker (wh1) picks 3 of 5
    const pickPart1 = await api(`/picking/${cumPkId}/confirm`, {
      method: 'POST',
      token: wh1Token,
      body: {
        pickDeltaQuantities: { [cumLineId]: 3 },
        exceptionReasons: { [cumLineId]: 'Partial batch 1' },
        allowPartial: true,
        // Even if someone passes a bogus field, attribution MUST stay wh1Token user
        pickerName: 'Forged Name',
      },
    });
    assert.equal(pickPart1.status, 200);
    assert.equal(pickPart1.data.status, 'Partially Picked');
    assert.equal(pickPart1.data.remainingQty, 2);
    assert.equal(pickPart1.data.attributedUser, 'Karim Soliman (Anshas 1)');

    // Over-pick attempt (3 > 2 remaining) MUST fail with 422
    const overPick = await api(`/picking/${cumPkId}/confirm`, {
      method: 'POST',
      token: whMgrToken,
      body: { pickDeltaQuantities: { [cumLineId]: 3 }, allowPartial: false },
    });
    assert.equal(overPick.status, 422);

    // Second picker (whMgr) finishes remaining 2 of 5 (not another 5!)
    const pickPart2 = await api(`/picking/${cumPkId}/confirm`, {
      method: 'POST',
      token: whMgrToken,
      body: { pickDeltaQuantities: { [cumLineId]: 2 }, allowPartial: false },
    });
    assert.equal(pickPart2.status, 200);
    assert.equal(pickPart2.data.status, 'Actual Picking Completed');
    assert.equal(pickPart2.data.remainingQty, 0);

    // Duplicate confirm on already-completed line MUST fail with 422
    const dupConfirm = await api(`/picking/${cumPkId}/confirm`, {
      method: 'POST',
      token: wh1Token,
      body: {},
    });
    assert.equal(dupConfirm.status, 422);

    // Verify SO line picked_qty == 5 (NOT 8) and transactions record both operators
    const cumOrderCheck = await api(`/orders/${cumOrderId}`, { token: adminToken });
    assert.equal(cumOrderCheck.data.order.lines[0].picked_qty, 5);
    assert.equal(cumOrderCheck.data.order.pickingTransactions.length, 2);
    console.log('✓ Test 10 passed: Cumulative delta picking, multi-picker completion, & duplicate/over-pick blocking verified');

    // =========================================================================
    // TEST 11: Concurrent Two-User Atomic Picking Race Condition Protection
    // =========================================================================
    const raceOrderRes = await api('/orders', {
      method: 'POST',
      token: adminToken,
      body: {
        customerId: 'CUST-001',
        warehouseId: 'WH-ANS1',
        lines: [{ productId: 'ITEM-001', warehouseId: 'WH-ANS1', orderedQty: 2 }],
      },
    });
    const raceOrderId = raceOrderRes.data.orderId as string;
    await api('/operations/review', { method: 'POST', token: adminToken, body: { orderId: raceOrderId, decision: 'Approve', customerHoldChecked: true, documentsChecked: true } });
    await api('/operations/allocate', { method: 'POST', token: adminToken, body: { orderId: raceOrderId } });
    const racePkCreate = await api('/picking/create', { method: 'POST', token: wh1Token, body: { orderId: raceOrderId, warehouseId: 'WH-ANS1' } });
    const racePkId = racePkCreate.data.id as string;

    const raceFetch = await api('/picking?warehouseId=WH-ANS1', { token: wh1Token });
    const raceLineId = String((raceFetch.data.pickingOrders as Array<Record<string, any>>).find((p) => p.id === racePkId)!.lines[0].id);

    const [rA, rB] = await Promise.all([
      api(`/picking/${racePkId}/confirm`, { method: 'POST', token: wh1Token, body: { pickDeltaQuantities: { [raceLineId]: 2 } } }),
      api(`/picking/${racePkId}/confirm`, { method: 'POST', token: whMgrToken, body: { pickDeltaQuantities: { [raceLineId]: 2 } } }),
    ]);
    const statuses = [rA.status, rB.status].sort();
    assert.deepEqual(statuses, [200, 422]);
    const raceCheck = await api(`/orders/${raceOrderId}`, { token: adminToken });
    assert.equal(raceCheck.data.order.lines[0].picked_qty, 2);
    console.log('✓ Test 11 passed: Concurrent 2-user atomic picking prevents double-pick (200 + 422, qty=2)');

    // =========================================================================
    // TEST 12: Supervisor Reassignment + Authenticated Self-Claim + Assignment Audit Trail
    // =========================================================================
    // PL-001 is seeded Picking Started in WH-ANS1 assigned to USR-WH1
    const reassignRes = await api('/picking/PL-001/reassign', {
      method: 'POST',
      token: whMgrToken,
      body: { toUserId: 'USR-05', reason: 'Shift handover to senior floor lead' },
    });
    assert.equal(reassignRes.status, 200);
    assert.equal(reassignRes.data.assignedPickerName, 'Tarek Mansour');

    const claimRes = await api('/picking/PL-001/claim', {
      method: 'POST',
      token: wh1Token,
      body: {},
    });
    assert.equal(claimRes.status, 200);
    assert.equal(claimRes.data.assignedPickerName, 'Karim Soliman (Anshas 1)');

    const so103Detail = await api('/orders/SO-103', { token: adminToken });
    assert.ok((so103Detail.data.order.pickingAssignmentHistory as Array<unknown>).length >= 2);
    console.log('✓ Test 12 passed: Supervisor Reassignment & Authenticated Self-Claim audit trail verified');

    // =========================================================================
    // TEST 13: Supervisor Pick Reversal with Mandatory Reason & Audit Delta
    // =========================================================================
    const badRev = await api(`/picking/${cumPkId}/reverse`, {
      method: 'POST',
      token: whMgrToken,
      body: { reason: '' },
    });
    assert.equal(badRev.status, 400);

    const revRes = await api(`/picking/${cumPkId}/reverse`, {
      method: 'POST',
      token: whMgrToken,
      body: { reason: 'QA recall on batch #99 — re-pick required' },
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data.reversedTotal, 5);
    assert.equal(revRes.data.status, 'Picking Reversed');

    const revOrderCheck = await api(`/orders/${cumOrderId}`, { token: adminToken });
    assert.equal(revOrderCheck.data.order.status, 'Picking Pending');
    assert.equal(revOrderCheck.data.order.lines[0].picked_qty, 0);
    assert.ok(
      (revOrderCheck.data.order.pickingTransactions as Array<Record<string, any>>).some(
        (tx) => tx.tx_type === 'PICK_REVERSAL' && tx.qty_delta === -5
      )
    );
    console.log('✓ Test 13 passed: Supervisor Pick Reversal records negative delta and resets SO to Picking Pending');

    // =========================================================================
    // TEST 14: Multi-Warehouse Split Order (WH-ANS1 + WH-ANS2) Consolidated Completion
    // =========================================================================
    // Seeded SO-101 has SOL-101-1 in WH-ANS1 (10 qty) and SOL-101-2 in WH-ANS2 (5 qty)
    const pkAns1 = await api('/picking/create', { method: 'POST', token: wh1Token, body: { orderId: 'SO-101', warehouseId: 'WH-ANS1' } });
    assert.equal(pkAns1.status, 201);
    const pkAns2 = await api('/picking/create', { method: 'POST', token: wh2Token, body: { orderId: 'SO-101', warehouseId: 'WH-ANS2' } });
    assert.equal(pkAns2.status, 201);

    // Anshas 1 finishes its lines -> parent SO must stay Partially Picked!
    const confAns1 = await api(`/picking/${pkAns1.data.id}/confirm`, { method: 'POST', token: wh1Token, body: {} });
    assert.equal(confAns1.status, 200);
    const so101Mid = await api('/orders/SO-101', { token: adminToken });
    assert.equal(so101Mid.data.order.status, 'Partially Picked');

    // Anshas 2 finishes its lines -> parent SO consolidates to Picked!
    const confAns2 = await api(`/picking/${pkAns2.data.id}/confirm`, { method: 'POST', token: wh2Token, body: {} });
    assert.equal(confAns2.status, 200);
    const so101Done = await api('/orders/SO-101', { token: adminToken });
    assert.equal(so101Done.data.order.status, 'Picked');
    console.log('✓ Test 14 passed: Multi-warehouse (Anshas 1 + Anshas 2) split picking & consolidated SO completion verified');

    // =========================================================================
    // TEST 15: Anshas 1..4 Strict Warehouse Access Isolation & View-Only Enforcement
    // =========================================================================
    // WH1 user must receive 403 accessing WH-ANS2 workspace, WH-ANS2 picking, or WH-ANS3 picking confirm
    const denyWs = await api('/warehouses/WH-ANS2/workspace', { token: wh1Token });
    assert.equal(denyWs.status, 403);

    const denyPickCreate = await api('/picking/create', { method: 'POST', token: wh1Token, body: { orderId: 'SO-108', warehouseId: 'WH-ANS4' } });
    assert.equal(denyPickCreate.status, 403);

    const denyConfirmOther = await api('/picking/PL-002/confirm', { method: 'POST', token: wh1Token, body: {} });
    assert.equal(denyConfirmOther.status, 403);

    // Update WH1 user to have View-Only (canView=true, canPick=false) on WH-ANS4 via Admin Matrix
    const updMatrix = await api('/admin/warehouse-permissions/USR-WH1', {
      method: 'PUT',
      token: adminToken,
      body: {
        permissions: [
          { warehouseId: 'WH-ANS1', canView: true, canPick: true, canPack: true, canManageStock: true, canSupervise: false, isDefault: true },
          { warehouseId: 'WH-ANS4', canView: true, canPick: false, canPack: false, canManageStock: false, canSupervise: false, isDefault: false },
        ],
      },
    });
    assert.equal(updMatrix.status, 200);

    const allowViewAns4 = await api('/warehouses/WH-ANS4/workspace', { token: wh1Token });
    assert.equal(allowViewAns4.status, 200);
    const denyPickAns4 = await api('/picking/create', { method: 'POST', token: wh1Token, body: { orderId: 'SO-108', warehouseId: 'WH-ANS4' } });
    assert.equal(denyPickAns4.status, 403);
    console.log('✓ Test 15 passed: Anshas 1..4 warehouse isolation & View-Only RBAC enforcement verified');

    // =========================================================================
    // TEST 16: Allocation Shortage Detection + Cross-Warehouse Read-Only Lookup (No Auto-Transfer)
    // =========================================================================
    // ITEM-008 has stock in WH-ANS1 (24) & WH-ANS3 (30), ZERO in WH-ANS4
    const shortOrderRes = await api('/orders', {
      method: 'POST',
      token: adminToken,
      body: {
        customerId: 'CUST-003',
        warehouseId: 'WH-ANS4',
        lines: [{ productId: 'ITEM-008', warehouseId: 'WH-ANS4', orderedQty: 5 }],
      },
    });
    const shortOrderId = shortOrderRes.data.orderId as string;
    await api('/operations/review', { method: 'POST', token: adminToken, body: { orderId: shortOrderId, decision: 'Approve', customerHoldChecked: true, documentsChecked: true } });

    const shortAlloc = await api('/operations/allocate', { method: 'POST', token: adminToken, body: { orderId: shortOrderId } });
    assert.equal(shortAlloc.status, 422);
    assert.ok(String(shortAlloc.data.error).includes('Anshas'));

    const shortageView = await api(`/operations/shortages/${shortOrderId}`, { token: adminToken });
    assert.equal(shortageView.status, 200);
    assert.equal(shortageView.data.details[0].shortageQty, 5);
    assert.ok((shortageView.data.details[0].allWarehousesStock as Array<Record<string, any>>).some((w) => w.warehouse_id === 'WH-ANS3' && Number(w.available_qty) > 0));
    console.log('✓ Test 16 passed: Cross-warehouse shortage lookup & non-auto-transfer allocation gate verified');

    // =========================================================================
    // TEST 17: 20-Filter All Orders Control Center Combined Query Verification
    // =========================================================================
    const fPartial = await api('/orders/control-center?qtyState=Partial&hasRemainingQty=true&warehouseId=WH-ANS3', { token: adminToken });
    assert.equal(fPartial.status, 200);
    assert.ok((fPartial.data.orders as Array<Record<string, any>>).some((o) => o.id === 'SO-107'));

    const fNotPicked = await api('/orders/control-center?notYetPicked=true&itemQuery=Item000004&warehouseId=WH-ANS4', { token: adminToken });
    assert.equal(fNotPicked.status, 200);
    assert.ok((fNotPicked.data.orders as Array<Record<string, any>>).some((o) => o.id === 'SO-108'));

    // Seeded SO-108 confirm_date is 2026-12-04 (Friday = Non-working day); SO-106 order_date is 2026-11-28 (Saturday = Non-working day)
    const fNonWorking = await api('/orders/control-center?holidayFilter=non_working_only', { token: adminToken });
    assert.equal(fNonWorking.status, 200);
    assert.ok((fNonWorking.data.orders as Array<Record<string, any>>).some((o) => o.id === 'SO-106' || o.id === 'SO-108'));

    const fWeekdayFri = await api('/orders/control-center?invoiceWeekday=Friday', { token: adminToken });
    assert.equal(fWeekdayFri.status, 200);
    assert.ok((fWeekdayFri.data.orders as Array<Record<string, any>>).some((o) => o.id === 'SO-108'));

    const fWeekdayMon = await api('/orders/control-center?invoiceWeekday=Monday', { token: adminToken });
    assert.equal(fWeekdayMon.status, 200);
    assert.ok((fWeekdayMon.data.orders as Array<Record<string, any>>).some((o) => o.id === 'SO-106'));

    // Add an official holiday matching the server's current UTC date (used by Test 1/7/10 orders)
    const todayUtc = new Date().toISOString().slice(0, 10);
    await api('/admin/holidays', {
      method: 'POST',
      token: adminToken,
      body: { holidayDate: todayUtc, name: 'Special Audit Shutdown', nameAr: 'إغلاق جرد خاص', holidayType: 'Company Closure' },
    });
    const fHoliday = await api('/orders/control-center?holidayFilter=holiday_only', { token: adminToken });
    assert.equal(fHoliday.status, 200);
    assert.ok((fHoliday.data.orders as Array<Record<string, any>>).length >= 1);
    console.log('✓ Test 17 passed: 20-Filter All Orders Control Center (quantities, items, Anshas WH, weekday, holiday/non-working) verified');

    // =========================================================================
    // TEST 18: Persistent Table Column Preferences & Working Days Admin Configuration
    // =========================================================================
    const prefSave = await api('/preferences/table/orders_control_center', {
      method: 'PUT',
      token: wh1Token,
      body: { columns: ['order_number', 'customer_name', 'picking_status', 'remaining_pick_qty'] },
    });
    assert.equal(prefSave.status, 200);

    const prefGet = await api('/preferences/table/orders_control_center', { token: wh1Token });
    assert.equal(prefGet.status, 200);
    assert.deepEqual(prefGet.data.columns, ['order_number', 'customer_name', 'picking_status', 'remaining_pick_qty']);

    const wdUpdate = await api('/admin/working-days', {
      method: 'PUT',
      token: adminToken,
      body: { days: [{ weekday: 5, isWorkingDay: false }, { weekday: 6, isWorkingDay: true }] },
    });
    assert.equal(wdUpdate.status, 200);
    const holGet = await api('/admin/holidays', { token: adminToken });
    assert.equal(holGet.status, 200);
    assert.ok((holGet.data.workingDays as Array<Record<string, any>>).some((d) => d.weekday === 6 && d.is_working_day === 1));
    console.log('✓ Test 18 passed: Persistent user column preferences & working days/holidays calendar CRUD verified');

    // =========================================================================
    // TEST 19: Batch Contextual Printing with RBAC Enforcement
    // =========================================================================
    const batchPickPrint = await api('/print/documents/batch', {
      method: 'POST',
      token: wh1Token,
      body: { docType: 'picking_list', refIds: [soNum1, 'SO-2026-0003'] },
    });
    assert.equal(batchPickPrint.status, 200);
    assert.equal(batchPickPrint.data.documents.length, 2);
    assert.equal(batchPickPrint.data.documents[0].lines[0].unit_price, null);

    // Warehouse user trying batch customer_invoice MUST fail (403 / skipped)
    const batchInvDeny = await api('/print/documents/batch', {
      method: 'POST',
      token: wh1Token,
      body: { docType: 'customer_invoice', refIds: [soNum1] },
    });
    assert.equal(batchInvDeny.status, 403);
    console.log('✓ Test 19 passed: Batch Contextual Print & financial doc RBAC blocking verified');

    // =========================================================================
    // TEST 20: Consolidated Anshas 1..4 Comparison Dashboard & Workspace API
    // =========================================================================
    const cmpRes = await api('/warehouses/workspaces/comparison', { token: adminToken });
    assert.equal(cmpRes.status, 200);
    const cmpIds = (cmpRes.data.comparison as Array<Record<string, any>>).map((c) => c.warehouseId);
    assert.deepEqual(cmpIds.sort(), ['WH-ANS1', 'WH-ANS2', 'WH-ANS3', 'WH-ANS4']);

    const ws1Res = await api('/warehouses/WH-ANS1/workspace', { token: wh1Token });
    assert.equal(ws1Res.status, 200);
    assert.equal(ws1Res.data.warehouse.name, 'Anshas 1');
    assert.ok(Array.isArray(ws1Res.data.pickingQueue));
    assert.ok(Array.isArray(ws1Res.data.pickerActivity));
    assert.ok(Array.isArray(ws1Res.data.crossWarehouseLookup));
    console.log('✓ Test 20 passed: Consolidated Anshas 1..4 Comparison & Dedicated Warehouse Workspace verified');

    // =========================================================================
    // TEST 21: HttpOnly Cookie Session Persistence, CSRF Protection & Logout
    // =========================================================================
    const cookieLogin = await api('/auth/login', {
      method: 'POST',
      body: { email: 'admin@apt-corp.com', password: 'AdminStrongPassword!2026' },
    });
    assert.equal(cookieLogin.status, 200);
    const setCookieHeader = cookieLogin.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('apt_session='), 'Login must emit apt_session cookie');
    assert.ok(setCookieHeader.toLowerCase().includes('httponly'), 'Session cookie must be HttpOnly');
    const cookiePair = setCookieHeader.split(';')[0];

    // Refresh /auth/me using Cookie only (no Authorization Bearer header)
    const meWithCookie = await api('/auth/me', { cookie: cookiePair });
    assert.equal(meWithCookie.status, 200);
    assert.equal(meWithCookie.data.user.email, 'admin@apt-corp.com');

    // Cookie-authenticated mutation WITHOUT X-Requested-With / matching Origin must fail CSRF (403)
    const csrfBlocked = await api('/preferences/table/csrf_test', {
      method: 'PUT',
      cookie: cookiePair,
      body: { columns: ['order_number'] },
    });
    assert.equal(csrfBlocked.status, 403);

    // Cookie-authenticated mutation WITH X-Requested-With: XMLHttpRequest succeeds
    const csrfAllowed = await api('/preferences/table/csrf_test', {
      method: 'PUT',
      cookie: cookiePair,
      extraHeaders: { 'X-Requested-With': 'XMLHttpRequest' },
      body: { columns: ['order_number', 'customer_holiday'] },
    });
    assert.equal(csrfAllowed.status, 200);

    // Explicit logout invalidates session and clears cookie
    const logoutRes = await api('/auth/logout', {
      method: 'POST',
      cookie: cookiePair,
      extraHeaders: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    assert.equal(logoutRes.status, 200);
    const meAfterLogout = await api('/auth/me', { cookie: cookiePair });
    assert.equal(meAfterLogout.status, 401);
    console.log('✓ Test 21 passed: HttpOnly cookie session persistence, CSRF defense & explicit logout verified');

    // =========================================================================
    // TEST 22: Customer Holiday Management & Read-Only Association on Invoices/Orders
    // =========================================================================
    const beforeOrd = await api('/orders/SO-106', { token: adminToken });
    assert.equal(beforeOrd.status, 200);
    const origOrderDate = beforeOrd.data.order.order_date;
    const origDeliveryDate = beforeOrd.data.order.required_delivery_date;

    const patchCust = await api(`/customers/${beforeOrd.data.order.customer_id}`, {
      method: 'PATCH',
      token: adminToken,
      body: {
        weeklyHoliday: 'Tuesday',
        deliverySchedule: ['Sunday', 'Monday', 'Wednesday', 'Thursday'],
        specialNonDeliveryDates: [String(origDeliveryDate || '2026-12-08').slice(0, 10)],
        deliveryRestrictions: 'No dock access after 14:00',
        holidayNotes: 'Verified by logistics audit',
      },
    });
    assert.equal(patchCust.status, 200);

    // Verify order inherits customer holiday read-only without mutating dates, and special date takes precedence
    const ccHoliday = await api('/orders/control-center?customerHoliday=Tuesday&returnAllMatchingIds=true', {
      token: adminToken,
    });
    assert.equal(ccHoliday.status, 200);
    const matched106 = (ccHoliday.data.orders as Array<Record<string, any>>).find((o) => o.id === 'SO-106');
    assert.ok(matched106, 'SO-106 must appear when filtering by customerHoliday=Tuesday');
    assert.equal(matched106.order_date, origOrderDate, 'Customer holiday MUST NOT alter order_date');
    assert.equal(matched106.required_delivery_date, origDeliveryDate, 'Customer holiday MUST NOT alter delivery date');
    assert.equal(matched106.customer_weekly_holiday, 'Tuesday');
    assert.ok(
      String(matched106.effective_customer_holiday || '').includes('Special Non-Delivery'),
      'Special non-delivery date must take precedence over weekly schedule'
    );
    assert.ok(Array.isArray(ccHoliday.data.matchingOrderIds) && ccHoliday.data.matchingOrderIds.includes('SO-106'));
    console.log('✓ Test 22 passed: Customer Holiday CRUD, special-date precedence, filtering & read-only date integrity verified');

    // =========================================================================
    // TEST 23: Controlled Delivery & POD Printing Workflow Gate
    // =========================================================================
    // SO-105 (SO-2026-0005) is Shipped (not yet Delivered) — POD MUST be blocked (422), while Delivery Permission is allowed (200)
    const podBlocked = await api('/print/document/pod/SO-2026-0005', { token: adminToken });
    assert.equal(podBlocked.status, 422);
    const dnBlocked = await api('/print/document/delivery_note/SO-2026-0005', { token: adminToken });
    assert.equal(dnBlocked.status, 422);

    const permOk = await api('/print/document/delivery_permission/SO-2026-0005', { token: adminToken });
    assert.equal(permOk.status, 200);
    assert.equal(permOk.data.docType, 'delivery_permission');
    assert.equal(permOk.data.lines[0].unit_price, null);

    // Confirm delivery -> unlocks POD; duplicate confirmation must be rejected (422)
    const podConfirm = await api('/delivery/confirm', {
      method: 'POST',
      token: adminToken,
      body: {
        orderId: 'SO-105',
        receivedBy: 'Eng. Karim Adel',
        outcome: 'Full Delivery',
        idempotencyKey: 'pod-test-23-key',
      },
    });
    assert.equal(podConfirm.status, 201);

    const dupPodConfirm = await api('/delivery/confirm', {
      method: 'POST',
      token: adminToken,
      body: {
        orderId: 'SO-105',
        receivedBy: 'Duplicate Receiver',
        outcome: 'Full Delivery',
        idempotencyKey: 'pod-test-23-dup-key',
      },
    });
    assert.equal(dupPodConfirm.status, 422);

    const podAfter = await api('/print/document/pod/SO-2026-0005', { token: adminToken });
    assert.equal(podAfter.status, 200);
    assert.equal(podAfter.data.docType, 'pod');
    assert.equal(podAfter.data.pod.received_by, 'Eng. Karim Adel');
    assert.equal(podAfter.data.lines[0].unit_price, null, 'POD must remain non-financial');
    console.log('✓ Test 23 passed: Pre-delivery POD block (422), Delivery Permission, duplicate confirmation block & post-delivery POD unlock verified');

    // =========================================================================
    // TEST 24: Batch Invoice Printing with Partial Failure & Idempotent Batch Log
    // =========================================================================
    const batchInv = await api('/print/documents/batch', {
      method: 'POST',
      token: adminToken,
      body: { docType: 'customer_invoice', refIds: [soNum1, 'SO-2026-0005', 'SO-NON-EXISTENT'] },
    });
    assert.equal(batchInv.status, 200);
    assert.equal(batchInv.data.requestedCount, 3);
    assert.equal(batchInv.data.readyCount, 2);
    assert.equal(batchInv.data.skippedCount, 1);
    assert.equal(batchInv.data.documents.length, 2);
    assert.ok(batchInv.data.batchId);

    const batchLog1 = await api('/print/log/batch', {
      method: 'POST',
      token: adminToken,
      body: {
        documentType: 'customer_invoice',
        items: [
          { referenceNumber: soNum1, orderNumber: soNum1 },
          { referenceNumber: 'SO-2026-0005', orderNumber: 'SO-2026-0005' },
        ],
        batchId: batchInv.data.batchId,
        idempotencyKey: 'batch-print-idem-24',
        copies: 1,
      },
    });
    assert.equal(batchLog1.status, 201);
    assert.equal(batchLog1.data.jobs.length, 2);

    const batchLogReplay = await api('/print/log/batch', {
      method: 'POST',
      token: adminToken,
      body: {
        documentType: 'customer_invoice',
        items: [
          { referenceNumber: soNum1, orderNumber: soNum1 },
          { referenceNumber: 'SO-2026-0005', orderNumber: 'SO-2026-0005' },
        ],
        batchId: batchInv.data.batchId,
        idempotencyKey: 'batch-print-idem-24',
        copies: 1,
      },
    });
    assert.equal(batchLogReplay.status, 200);
    assert.equal(batchLogReplay.data.idempotentReplay, true);
    console.log('✓ Test 24 passed: Batch invoice printing partial-failure handling & idempotent batch print audit logging verified');

    // =========================================================================
    // TEST 25: All 8 Core Document Templates & RBAC-Filtered Global Search
    // =========================================================================
    const templatesToVerify: Array<[string, string]> = [
      ['picking_list', soNum1],
      ['proforma_invoice', soNum1],
      ['delivery_permission', soNum1],
      ['packing_list', soNum1],
      ['bill_of_lading', 'SO-2026-0005'],
      ['pod', 'SO-2026-0005'],
      ['container_receiving_report', 'PO-2026-0001'],
      ['stock_transfer', 'TRF-2026-0001'],
    ];
    for (const [docType, ref] of templatesToVerify) {
      const docRes = await api(`/print/document/${docType}/${ref}`, { token: adminToken });
      assert.equal(docRes.status, 200, `Template ${docType} (${ref}) must return 200`);
      assert.equal(docRes.data.docType, docType);
    }

    // Global Search returns structured matches and respects financial redaction for warehouse user
    const searchAdmin = await api('/search/global?q=SO-2026', { token: adminToken });
    assert.equal(searchAdmin.status, 200);
    assert.ok((searchAdmin.data.orders as Array<unknown>).length > 0);
    assert.ok((searchAdmin.data.invoices as Array<unknown>).length > 0);

    const searchWh = await api('/search/global?q=SO-2026', { token: wh1Token });
    assert.equal(searchWh.status, 200);
    assert.equal((searchWh.data.invoices as Array<unknown>).length, 0, 'Warehouse role must not receive financial invoices in global search');
    console.log('✓ Test 25 passed: All 8 core document templates & RBAC-safe Global Search verified');

    console.log('\nALL 25 MANDATORY TEST SUITES PASSED SUCCESSFULLY.');
  } finally {
    server.close();
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST SUITE FAILED:', err);
  process.exit(1);
});
