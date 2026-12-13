/**
 * APT ERP + WMS — Centralized Relational SQLite Database Engine
 * Normalized schema with Foreign Keys, Unique Constraints, Indexes,
 * Idempotent Migrations (Anshas 1–4, Picking Ledger, Holidays, Table Prefs),
 * ACID Transactions, and Initial Seeding.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(
  typeof process !== 'undefined' && typeof process.cwd === 'function' ? process.cwd() : '/',
  'data'
);
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const DB_PATH = path.join(DATA_DIR, 'apt_erp.sqlite');

export const db = new DatabaseSync(DB_PATH);

// Enable Foreign Keys and WAL for high-concurrency intranet throughput
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;
`);

/**
 * Execute a unit of work inside an ACID transaction.
 */
export function withTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Safely add a column if it does not yet exist on an existing SQLite database.
 */
function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Generate a collision-free sequential document/transaction number by checking existing rows.
 */
export function nextSequenceCode(table: string, column: string, prefix: string, pad = 4): string {
  const rows = db
    .prepare(`SELECT ${column} AS code FROM ${table} WHERE ${column} LIKE ?`)
    .all(`${prefix}%`) as Array<{ code: string }>;
  let maxNum = 0;
  for (const row of rows) {
    const suffix = row.code.slice(prefix.length);
    const parsed = Number.parseInt(suffix, 10);
    if (Number.isFinite(parsed) && parsed > maxNum) {
      maxNum = parsed;
    }
  }
  let candidateNum = maxNum + 1;
  while (true) {
    const candidate = `${prefix}${candidateNum.toString().padStart(pad, '0')}`;
    const existing = db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`).get(candidate);
    if (!existing) return candidate;
    candidateNum++;
  }
}

export function initSchemaAndSeed(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      department_id TEXT NOT NULL REFERENCES departments(id),
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS permissions (
      code TEXT PRIMARY KEY,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_code TEXT NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
      PRIMARY KEY (role_id, permission_code)
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      role_id TEXT NOT NULL REFERENCES roles(id),
      department_id TEXT NOT NULL REFERENCES departments(id),
      default_warehouse_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      ip_address TEXT
    );

    CREATE TABLE IF NOT EXISTS system_auth_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      category TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      tax_number TEXT,
      credit_limit REAL NOT NULL DEFAULT 0,
      current_balance REAL NOT NULL DEFAULT 0,
      payment_terms_days INTEGER NOT NULL DEFAULT 30,
      address TEXT,
      city TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      is_on_hold INTEGER NOT NULL DEFAULT 0,
      hold_reason TEXT,
      notes TEXT,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      contact_person TEXT,
      email TEXT,
      phone TEXT,
      tax_number TEXT,
      rating INTEGER NOT NULL DEFAULT 5,
      payment_terms_days INTEGER NOT NULL DEFAULT 30,
      city TEXT,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS product_categories (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      name_ar TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      search_name TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      category_id TEXT NOT NULL REFERENCES product_categories(id),
      unit_of_measure TEXT NOT NULL DEFAULT 'PCS',
      standard_cost REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      min_stock_level INTEGER NOT NULL DEFAULT 0,
      reorder_point INTEGER NOT NULL DEFAULT 0,
      weight_kg REAL NOT NULL DEFAULT 0,
      length_cm REAL NOT NULL DEFAULT 0,
      width_cm REAL NOT NULL DEFAULT 0,
      height_cm REAL NOT NULL DEFAULT 0,
      default_location_code TEXT,
      description TEXT,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS product_barcodes (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      barcode TEXT UNIQUE NOT NULL,
      is_primary INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      address TEXT,
      city TEXT,
      manager_name TEXT,
      capacity_cbm REAL NOT NULL DEFAULT 0,
      current_utilization_pct REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS warehouse_users (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      can_view INTEGER NOT NULL DEFAULT 1,
      can_pick INTEGER NOT NULL DEFAULT 0,
      can_pack INTEGER NOT NULL DEFAULT 0,
      can_manage_stock INTEGER NOT NULL DEFAULT 0,
      can_supervise INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, warehouse_id)
    );

    CREATE TABLE IF NOT EXISTS warehouse_locations (
      id TEXT PRIMARY KEY,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      zone TEXT NOT NULL,
      aisle TEXT NOT NULL,
      rack TEXT NOT NULL,
      shelf TEXT NOT NULL,
      bin TEXT NOT NULL,
      code TEXT UNIQUE NOT NULL,
      max_weight_kg REAL NOT NULL DEFAULT 1000,
      is_blocked INTEGER NOT NULL DEFAULT 0,
      block_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS inventory (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      location_id TEXT NOT NULL REFERENCES warehouse_locations(id),
      physical_qty INTEGER NOT NULL DEFAULT 0,
      reserved_qty INTEGER NOT NULL DEFAULT 0,
      blocked_qty INTEGER NOT NULL DEFAULT 0,
      damaged_qty INTEGER NOT NULL DEFAULT 0,
      last_updated TEXT NOT NULL,
      UNIQUE(product_id, warehouse_id, location_id)
    );

    CREATE TABLE IF NOT EXISTS inventory_transactions (
      id TEXT PRIMARY KEY,
      tx_number TEXT UNIQUE NOT NULL,
      timestamp TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id),
      product_code TEXT NOT NULL,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      source_location_id TEXT,
      destination_location_id TEXT,
      quantity INTEGER NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      tx_type TEXT NOT NULL,
      ref_doc_type TEXT NOT NULL,
      ref_doc_number TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      reason TEXT NOT NULL,
      approval_status TEXT NOT NULL DEFAULT 'Approved'
    );

    CREATE TABLE IF NOT EXISTS inventory_reservations (
      id TEXT PRIMARY KEY,
      sales_order_id TEXT NOT NULL,
      sales_order_line_id TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      location_id TEXT NOT NULL REFERENCES warehouse_locations(id),
      quantity INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active',
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_blocks (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      location_id TEXT NOT NULL REFERENCES warehouse_locations(id),
      quantity INTEGER NOT NULL,
      reason TEXT NOT NULL,
      blocked_by TEXT NOT NULL,
      blocked_at TEXT NOT NULL,
      released_at TEXT,
      status TEXT NOT NULL DEFAULT 'Active'
    );

    CREATE TABLE IF NOT EXISTS sales_orders (
      id TEXT PRIMARY KEY,
      order_number TEXT UNIQUE NOT NULL,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      order_date TEXT NOT NULL,
      created_at TEXT,
      confirm_date TEXT,
      required_delivery_date TEXT,
      delivery_date TEXT,
      delivery_method TEXT NOT NULL,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      sales_rep_id TEXT,
      sales_rep_name TEXT,
      assigned_user_id TEXT,
      assigned_user_name TEXT,
      warehouse_responsible_id TEXT,
      warehouse_responsible_name TEXT,
      priority TEXT NOT NULL DEFAULT 'Normal',
      status TEXT NOT NULL DEFAULT 'Draft',
      picking_status TEXT NOT NULL DEFAULT 'Not Picked',
      packing_status TEXT NOT NULL DEFAULT 'Not Packed',
      shipping_status TEXT NOT NULL DEFAULT 'Not Shipped',
      last_action TEXT,
      last_action_at TEXT,
      notes TEXT,
      subtotal REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      approved_by TEXT,
      approval_date TEXT,
      carrier_name TEXT,
      tracking_number TEXT,
      carton_count INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales_order_lines (
      id TEXT PRIMARY KEY,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      item_code TEXT NOT NULL,
      search_name TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      description TEXT,
      barcode TEXT NOT NULL,
      unit TEXT NOT NULL,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      requested_location TEXT,
      ordered_qty INTEGER NOT NULL,
      allocated_qty INTEGER NOT NULL DEFAULT 0,
      picked_qty INTEGER NOT NULL DEFAULT 0,
      packed_qty INTEGER NOT NULL DEFAULT 0,
      shipped_qty INTEGER NOT NULL DEFAULT 0,
      delivered_qty INTEGER NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      discount_pct REAL NOT NULL DEFAULT 0,
      tax_pct REAL NOT NULL DEFAULT 14,
      line_total REAL NOT NULL DEFAULT 0,
      line_status TEXT NOT NULL DEFAULT 'Pending'
    );

    CREATE TABLE IF NOT EXISTS order_status_history (
      id TEXT PRIMARY KEY,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      from_status TEXT,
      to_status TEXT NOT NULL,
      changed_by_id TEXT NOT NULL,
      changed_by_name TEXT NOT NULL,
      changed_at TEXT NOT NULL,
      reason TEXT
    );

    CREATE TABLE IF NOT EXISTS operations_reviews (
      id TEXT PRIMARY KEY,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      reviewed_by TEXT NOT NULL,
      decision TEXT NOT NULL,
      customer_hold_checked INTEGER NOT NULL DEFAULT 1,
      documents_checked INTEGER NOT NULL DEFAULT 1,
      rejection_reason TEXT,
      notes TEXT,
      reviewed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS allocations (
      id TEXT PRIMARY KEY,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      sales_order_line_id TEXT NOT NULL REFERENCES sales_order_lines(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      location_id TEXT NOT NULL REFERENCES warehouse_locations(id),
      allocated_qty INTEGER NOT NULL,
      shortage_qty INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Allocated',
      allocated_by TEXT NOT NULL,
      allocated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS picking_orders (
      id TEXT PRIMARY KEY,
      picking_number TEXT UNIQUE NOT NULL,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      sales_order_number TEXT NOT NULL,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'Picking List Created',
      picker_name TEXT,
      assigned_picker_id TEXT,
      assigned_picker_name TEXT,
      supervisor_name TEXT,
      warehouse_responsible_id TEXT,
      warehouse_responsible_name TEXT,
      session_id TEXT,
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      printed_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      version INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS picking_lines (
      id TEXT PRIMARY KEY,
      picking_order_id TEXT NOT NULL REFERENCES picking_orders(id) ON DELETE CASCADE,
      sales_order_line_id TEXT NOT NULL REFERENCES sales_order_lines(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      item_code TEXT NOT NULL,
      search_name TEXT NOT NULL,
      barcode TEXT NOT NULL,
      location_code TEXT NOT NULL,
      requested_qty INTEGER NOT NULL,
      picked_qty INTEGER NOT NULL DEFAULT 0,
      exception_qty INTEGER NOT NULL DEFAULT 0,
      exception_reason TEXT,
      line_status TEXT NOT NULL DEFAULT 'Not Picked',
      picked_by_id TEXT,
      picked_by_name TEXT,
      picked_at TEXT,
      picking_session_id TEXT
    );

    CREATE TABLE IF NOT EXISTS picking_sessions (
      id TEXT PRIMARY KEY,
      session_number TEXT UNIQUE NOT NULL,
      picking_order_id TEXT NOT NULL REFERENCES picking_orders(id) ON DELETE CASCADE,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      assigned_picker_id TEXT,
      assigned_picker_name TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      started_at TEXT NOT NULL,
      completed_at TEXT,
      reversed_at TEXT,
      device_info TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS picking_transactions (
      id TEXT PRIMARY KEY,
      tx_number TEXT UNIQUE NOT NULL,
      idempotency_key TEXT UNIQUE,
      picking_order_id TEXT NOT NULL REFERENCES picking_orders(id) ON DELETE CASCADE,
      picking_session_id TEXT,
      picking_line_id TEXT NOT NULL REFERENCES picking_lines(id) ON DELETE CASCADE,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      sales_order_line_id TEXT NOT NULL REFERENCES sales_order_lines(id) ON DELETE CASCADE,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      item_code TEXT NOT NULL,
      qty_delta INTEGER NOT NULL,
      prev_picked_qty INTEGER NOT NULL,
      new_picked_qty INTEGER NOT NULL,
      remaining_after_qty INTEGER NOT NULL,
      tx_type TEXT NOT NULL,
      reason TEXT,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      device_session TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS picking_assignment_history (
      id TEXT PRIMARY KEY,
      picking_order_id TEXT NOT NULL REFERENCES picking_orders(id) ON DELETE CASCADE,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      from_user_id TEXT,
      from_user_name TEXT,
      to_user_id TEXT NOT NULL,
      to_user_name TEXT NOT NULL,
      reassigned_by_id TEXT NOT NULL,
      reassigned_by_name TEXT NOT NULL,
      reason TEXT NOT NULL,
      reassigned_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scan_events (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE,
      timestamp TEXT NOT NULL,
      session_id TEXT NOT NULL,
      station_id TEXT NOT NULL,
      sales_order_id TEXT,
      sales_order_number TEXT,
      barcode TEXT NOT NULL,
      matched_product_id TEXT,
      matched_item_name TEXT,
      result TEXT NOT NULL,
      message TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS packing_orders (
      id TEXT PRIMARY KEY,
      sales_order_id TEXT UNIQUE NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      sales_order_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Packing In Progress',
      station_id TEXT NOT NULL,
      packer_id TEXT NOT NULL,
      packer_name TEXT NOT NULL,
      supervisor_override INTEGER NOT NULL DEFAULT 0,
      override_reason TEXT,
      notes TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      version INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS cartons (
      id TEXT PRIMARY KEY,
      carton_number TEXT UNIQUE NOT NULL,
      packing_order_id TEXT NOT NULL REFERENCES packing_orders(id) ON DELETE CASCADE,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      sales_order_number TEXT NOT NULL,
      weight_kg REAL NOT NULL,
      length_cm REAL NOT NULL,
      width_cm REAL NOT NULL,
      height_cm REAL NOT NULL,
      packed_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      is_sealed INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS carton_items (
      id TEXT PRIMARY KEY,
      carton_id TEXT NOT NULL REFERENCES cartons(id) ON DELETE CASCADE,
      sales_order_line_id TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id),
      item_code TEXT NOT NULL,
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_weight_kg REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS shipping_orders (
      id TEXT PRIMARY KEY,
      shipment_number TEXT UNIQUE NOT NULL,
      bol_number TEXT UNIQUE NOT NULL,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      sales_order_number TEXT NOT NULL,
      delivery_type TEXT NOT NULL,
      shipping_company TEXT NOT NULL,
      driver_name TEXT,
      driver_phone TEXT,
      vehicle_plate TEXT,
      tracking_number TEXT,
      total_cartons INTEGER NOT NULL DEFAULT 0,
      total_weight_kg REAL NOT NULL DEFAULT 0,
      dispatch_date TEXT,
      status TEXT NOT NULL DEFAULT 'Scheduled',
      supervisor_approved_by TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS shipment_events (
      id TEXT PRIMARY KEY,
      shipping_order_id TEXT NOT NULL REFERENCES shipping_orders(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      notes TEXT,
      recorded_by TEXT NOT NULL,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_confirmations (
      id TEXT PRIMARY KEY,
      shipping_order_id TEXT NOT NULL REFERENCES shipping_orders(id) ON DELETE CASCADE,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
      sales_order_number TEXT NOT NULL,
      delivery_date TEXT NOT NULL,
      received_by TEXT NOT NULL,
      delivery_rep TEXT NOT NULL,
      supervisor_name TEXT,
      delivered_qty INTEGER NOT NULL,
      missing_qty INTEGER NOT NULL DEFAULT 0,
      damaged_qty INTEGER NOT NULL DEFAULT 0,
      outcome TEXT NOT NULL,
      notes TEXT,
      confirmed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT UNIQUE NOT NULL,
      invoice_type TEXT NOT NULL DEFAULT 'Sales Invoice',
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id),
      sales_order_number TEXT NOT NULL,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      status TEXT NOT NULL DEFAULT 'Issued',
      new_location TEXT,
      supervisor_1 TEXT,
      supervisor_2 TEXT,
      created_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS returns (
      id TEXT PRIMARY KEY,
      rma_number TEXT UNIQUE NOT NULL,
      sales_order_id TEXT NOT NULL REFERENCES sales_orders(id),
      sales_order_number TEXT NOT NULL,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      reason_category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Received in Quarantine',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      inspected_by TEXT,
      inspected_at TEXT,
      condition TEXT,
      disposition TEXT,
      credit_amount REAL NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS return_lines (
      id TEXT PRIMARY KEY,
      return_id TEXT NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      item_code TEXT NOT NULL,
      item_name TEXT NOT NULL,
      returned_qty INTEGER NOT NULL,
      unit_price REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS transfers (
      id TEXT PRIMARY KEY,
      transfer_number TEXT UNIQUE NOT NULL,
      from_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      to_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'Draft',
      requested_by TEXT NOT NULL,
      approved_by TEXT,
      dispatched_at TEXT,
      received_at TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS transfer_lines (
      id TEXT PRIMARY KEY,
      transfer_id TEXT NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      item_code TEXT NOT NULL,
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      received_qty INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      po_number TEXT UNIQUE NOT NULL,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      order_date TEXT NOT NULL,
      expected_date TEXT,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'Approved',
      total_amount REAL NOT NULL DEFAULT 0,
      approved_by TEXT,
      received_by TEXT,
      received_at TEXT
    );

    CREATE TABLE IF NOT EXISTS purchase_order_lines (
      id TEXT PRIMARY KEY,
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      item_code TEXT NOT NULL,
      item_name TEXT NOT NULL,
      ordered_qty INTEGER NOT NULL,
      received_qty INTEGER NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      doc_number TEXT UNIQUE NOT NULL,
      doc_type TEXT NOT NULL,
      sales_order_id TEXT,
      sales_order_number TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      metadata_json TEXT
    );

    CREATE TABLE IF NOT EXISTS print_jobs (
      id TEXT PRIMARY KEY,
      document_type TEXT NOT NULL,
      order_number TEXT,
      reference_number TEXT NOT NULL,
      paper_size TEXT NOT NULL DEFAULT 'A4',
      copies INTEGER NOT NULL DEFAULT 1,
      printer_name TEXT NOT NULL DEFAULT 'APT-WH-Laser-01',
      document_version INTEGER NOT NULL DEFAULT 1,
      is_reprint INTEGER NOT NULL DEFAULT 0,
      printed_by_id TEXT NOT NULL,
      printed_by_name TEXT NOT NULL,
      printed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id TEXT PRIMARY KEY,
      holiday_date TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      holiday_type TEXT NOT NULL DEFAULT 'Public Holiday',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS working_day_settings (
      weekday INTEGER PRIMARY KEY,
      day_name TEXT NOT NULL,
      day_name_ar TEXT NOT NULL,
      is_working_day INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS user_table_preferences (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      table_key TEXT NOT NULL,
      columns_json TEXT NOT NULL,
      filters_json TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, table_key)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      entity_ref TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      department TEXT NOT NULL,
      role TEXT NOT NULL,
      details TEXT NOT NULL,
      ip_address TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      department TEXT NOT NULL,
      title TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      message TEXT NOT NULL,
      message_ar TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      ref_type TEXT,
      ref_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_filters (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      page TEXT NOT NULL,
      name TEXT NOT NULL,
      filter_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      type TEXT NOT NULL,
      balance REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id TEXT PRIMARY KEY,
      entry_number TEXT UNIQUE NOT NULL,
      date TEXT NOT NULL,
      ref_type TEXT NOT NULL,
      ref_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'POSTED',
      description TEXT NOT NULL,
      total_debit REAL NOT NULL,
      total_credit REAL NOT NULL,
      posted_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS journal_entry_lines (
      id TEXT PRIMARY KEY,
      journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
      account_code TEXT NOT NULL REFERENCES accounts(code),
      account_name TEXT NOT NULL,
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      memo TEXT
    );
    CREATE TABLE IF NOT EXISTS item_batches (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      batch_code TEXT NOT NULL,
      expiry_date TEXT,
      manufactured_at TEXT,
      UNIQUE(product_id, batch_code)
    );

    CREATE TABLE IF NOT EXISTS cycle_count_tasks (
      id TEXT PRIMARY KEY,
      task_number TEXT UNIQUE NOT NULL,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      location_id TEXT NOT NULL REFERENCES warehouse_locations(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_id TEXT,
      book_qty INTEGER NOT NULL DEFAULT 0,
      counted_qty INTEGER,
      variance_qty INTEGER,
      status TEXT NOT NULL DEFAULT 'OPEN',
      trigger_reason TEXT NOT NULL,
      assigned_to TEXT,
      counted_by TEXT,
      created_at TEXT NOT NULL,
      counted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS vendor_invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT UNIQUE NOT NULL,
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
      po_number TEXT NOT NULL,
      grn_ref TEXT NOT NULL,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      po_amount REAL NOT NULL DEFAULT 0,
      grn_amount REAL NOT NULL DEFAULT 0,
      invoice_amount REAL NOT NULL DEFAULT 0,
      variance_amount REAL NOT NULL DEFAULT 0,
      match_status TEXT NOT NULL DEFAULT 'MATCHED',
      gl_journal_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      approved_by TEXT
    );

    CREATE TABLE IF NOT EXISTS location_movements (
      id TEXT PRIMARY KEY,
      movement_number TEXT UNIQUE NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id),
      item_code TEXT NOT NULL,
      item_description TEXT NOT NULL,
      barcode TEXT,
      quantity INTEGER NOT NULL,
      source_warehouse_id TEXT,
      source_warehouse_name TEXT,
      source_location_id TEXT,
      source_location_code TEXT,
      dest_warehouse_id TEXT,
      dest_warehouse_name TEXT,
      dest_location_id TEXT,
      dest_location_code TEXT,
      movement_type TEXT NOT NULL,
      reference_type TEXT NOT NULL,
      reference_number TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      supervisor_id TEXT,
      supervisor_name TEXT,
      approval_status TEXT NOT NULL DEFAULT 'Approved',
      movement_date TEXT NOT NULL,
      movement_time TEXT NOT NULL,
      movement_status TEXT NOT NULL DEFAULT 'Posted',
      comments TEXT,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_instances (
      id TEXT PRIMARY KEY,
      document_number TEXT UNIQUE NOT NULL,
      document_type TEXT NOT NULL,
      reference_type TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      reference_number TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'Generated',
      paper_size TEXT NOT NULL DEFAULT 'A4',
      orientation TEXT NOT NULL DEFAULT 'portrait',
      snapshot_json TEXT NOT NULL,
      generated_by_id TEXT NOT NULL,
      generated_by_name TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      printed_by_id TEXT,
      printed_by_name TEXT,
      printed_at TEXT,
      print_attempts INTEGER NOT NULL DEFAULT 0,
      last_print_status TEXT,
      cancelled_by_id TEXT,
      cancelled_by_name TEXT,
      cancelled_at TEXT,
      cancel_reason TEXT,
      batch_id TEXT
    );
  `);

  // Safe idempotent column upgrades for pre-existing databases
  ensureColumn('warehouse_locations', 'location_type', "TEXT NOT NULL DEFAULT 'PICKING'");
  ensureColumn('warehouse_locations', 'velocity_class', "TEXT NOT NULL DEFAULT 'B'");
  ensureColumn('warehouse_locations', 'is_frozen', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('warehouse_locations', 'max_capacity', 'INTEGER NOT NULL DEFAULT 10000');
  ensureColumn('warehouse_locations', 'is_active', 'INTEGER NOT NULL DEFAULT 1');

  ensureColumn('transfer_lines', 'source_location_id', 'TEXT');
  ensureColumn('transfer_lines', 'source_location_code', 'TEXT');
  ensureColumn('transfer_lines', 'dest_location_id', 'TEXT');
  ensureColumn('transfer_lines', 'dest_location_code', 'TEXT');

  ensureColumn('purchase_orders', 'container_number', 'TEXT');
  ensureColumn('purchase_orders', 'seal_number', 'TEXT');
  ensureColumn('purchase_orders', 'inspection_status', "TEXT NOT NULL DEFAULT 'Pending'");
  ensureColumn('purchase_orders', 'inspected_by', 'TEXT');
  ensureColumn('purchase_orders', 'inspected_at', 'TEXT');

  ensureColumn('purchase_order_lines', 'dest_location_id', 'TEXT');
  ensureColumn('purchase_order_lines', 'dest_location_code', 'TEXT');
  ensureColumn('purchase_order_lines', 'inspection_status', "TEXT NOT NULL DEFAULT 'Passed'");
  ensureColumn('purchase_order_lines', 'inspection_notes', 'TEXT');

  ensureColumn('returns', 'quarantine_location_id', 'TEXT');
  ensureColumn('returns', 'quarantine_location_code', 'TEXT');
  ensureColumn('packing_orders', 'packing_location_code', 'TEXT');
  ensureColumn('shipping_orders', 'staging_location_code', 'TEXT');

  ensureColumn('products', 'tracking_mode', "TEXT NOT NULL DEFAULT 'FEFO'");
  ensureColumn('products', 'inventory_account_code', "TEXT NOT NULL DEFAULT '1300'");
  ensureColumn('products', 'cogs_account_code', "TEXT NOT NULL DEFAULT '5010'");

  ensureColumn('inventory', 'batch_id', 'TEXT');

  ensureColumn('inventory_transactions', 'tx_group_id', 'TEXT');
  ensureColumn('inventory_transactions', 'idempotency_key', 'TEXT');
  ensureColumn('inventory_transactions', 'direction', 'TEXT');
  ensureColumn('inventory_transactions', 'batch_id', 'TEXT');

  ensureColumn('sales_orders', 'created_at', 'TEXT');
  ensureColumn('sales_orders', 'delivery_date', 'TEXT');
  ensureColumn('sales_orders', 'assigned_user_id', 'TEXT');
  ensureColumn('sales_orders', 'assigned_user_name', 'TEXT');
  ensureColumn('sales_orders', 'warehouse_responsible_id', 'TEXT');
  ensureColumn('sales_orders', 'warehouse_responsible_name', 'TEXT');
  ensureColumn('sales_orders', 'picking_status', "TEXT NOT NULL DEFAULT 'Not Picked'");
  ensureColumn('sales_orders', 'packing_status', "TEXT NOT NULL DEFAULT 'Not Packed'");
  ensureColumn('sales_orders', 'shipping_status', "TEXT NOT NULL DEFAULT 'Not Shipped'");
  ensureColumn('sales_orders', 'last_action', 'TEXT');
  ensureColumn('sales_orders', 'last_action_at', 'TEXT');

  ensureColumn('picking_orders', 'assigned_picker_id', 'TEXT');
  ensureColumn('picking_orders', 'assigned_picker_name', 'TEXT');
  ensureColumn('picking_orders', 'warehouse_responsible_id', 'TEXT');
  ensureColumn('picking_orders', 'warehouse_responsible_name', 'TEXT');
  ensureColumn('picking_orders', 'session_id', 'TEXT');
  ensureColumn('picking_orders', 'idempotency_key', 'TEXT');

  ensureColumn('picking_lines', 'picked_by_id', 'TEXT');
  ensureColumn('picking_lines', 'picked_by_name', 'TEXT');
  ensureColumn('picking_lines', 'picked_at', 'TEXT');
  ensureColumn('picking_lines', 'picking_session_id', 'TEXT');

  ensureColumn('customers', 'weekly_holiday', "TEXT NOT NULL DEFAULT 'Friday'");
  ensureColumn('customers', 'delivery_schedule', `TEXT NOT NULL DEFAULT '["Sunday","Monday","Tuesday","Wednesday","Thursday","Saturday"]'`);
  ensureColumn('customers', 'special_non_delivery_dates', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('customers', 'delivery_restrictions', 'TEXT');
  ensureColumn('customers', 'holiday_notes', 'TEXT');

  ensureColumn('delivery_confirmations', 'idempotency_key', 'TEXT');

  ensureColumn('print_jobs', 'document_version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('print_jobs', 'is_reprint', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('print_jobs', 'batch_id', 'TEXT');
  ensureColumn('print_jobs', 'idempotency_key', 'TEXT');

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_inv_tx_idempotency ON inventory_transactions(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_pod_idempotency ON delivery_confirmations(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_print_jobs_idempotency ON print_jobs(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_batches_prod_exp ON item_batches(product_id, expiry_date);
    CREATE INDEX IF NOT EXISTS idx_cycle_tasks_status ON cycle_count_tasks(status, warehouse_id);
    CREATE INDEX IF NOT EXISTS idx_vendor_inv_po ON vendor_invoices(purchase_order_id);
    CREATE INDEX IF NOT EXISTS idx_customers_weekly_holiday ON customers(weekly_holiday);

    CREATE TRIGGER IF NOT EXISTS trg_immutable_ledger_update
    BEFORE UPDATE ON inventory_transactions
    BEGIN
      SELECT RAISE(ABORT, 'inventory_ledger is append-only; post a compensating transaction instead.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_immutable_ledger_delete
    BEFORE DELETE ON inventory_transactions
    BEGIN
      SELECT RAISE(ABORT, 'inventory_ledger is append-only; post a compensating transaction instead.');
    END;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_loc_mov_idempotency ON location_movements(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_loc_mov_item ON location_movements(product_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_loc_mov_wh ON location_movements(source_warehouse_id, dest_warehouse_id);
    CREATE INDEX IF NOT EXISTS idx_loc_mov_ref ON location_movements(reference_number);
    CREATE INDEX IF NOT EXISTS idx_loc_mov_status ON location_movements(movement_status);
    CREATE INDEX IF NOT EXISTS idx_doc_inst_ref ON document_instances(document_type, reference_id, version DESC);
    CREATE INDEX IF NOT EXISTS idx_doc_inst_num ON document_instances(reference_number);
    CREATE INDEX IF NOT EXISTS idx_doc_inst_status ON document_instances(status, generated_at DESC);

    CREATE TRIGGER IF NOT EXISTS trg_immutable_loc_mov_delete
    BEFORE DELETE ON location_movements
    BEGIN
      SELECT RAISE(ABORT, 'location_movements history cannot be deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_immutable_loc_mov_posted_update
    BEFORE UPDATE ON location_movements
    WHEN OLD.movement_status = 'Posted'
    BEGIN
      SELECT RAISE(ABORT, 'Posted location_movements rows are immutable; create a new movement instead.');
    END;
  `);

  db.exec(`
    -- Performance Indexes for 1,000-2,000 Orders/Day
    CREATE INDEX IF NOT EXISTS idx_sales_orders_status ON sales_orders(status);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_customer ON sales_orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_date ON sales_orders(order_date);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_confirm ON sales_orders(confirm_date);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_delivery ON sales_orders(required_delivery_date);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_warehouse ON sales_orders(warehouse_id);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_picking_st ON sales_orders(picking_status);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_packing_st ON sales_orders(packing_status);
    CREATE INDEX IF NOT EXISTS idx_sales_orders_shipping_st ON sales_orders(shipping_status);
    CREATE INDEX IF NOT EXISTS idx_so_lines_order ON sales_order_lines(sales_order_id);
    CREATE INDEX IF NOT EXISTS idx_so_lines_prod ON sales_order_lines(product_id);
    CREATE INDEX IF NOT EXISTS idx_inventory_prod_wh ON inventory(product_id, warehouse_id);
    CREATE INDEX IF NOT EXISTS idx_inv_tx_ref ON inventory_transactions(ref_doc_number);
    CREATE INDEX IF NOT EXISTS idx_picking_so ON picking_orders(sales_order_id);
    CREATE INDEX IF NOT EXISTS idx_picking_wh ON picking_orders(warehouse_id);
    CREATE INDEX IF NOT EXISTS idx_pick_tx_order ON picking_transactions(sales_order_id, picking_line_id);
    CREATE INDEX IF NOT EXISTS idx_scan_so ON scan_events(sales_order_id);
    CREATE INDEX IF NOT EXISTS idx_shipping_so ON shipping_orders(sales_order_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_so ON invoices(sales_order_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(issue_date);
    CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_print_jobs_ts ON print_jobs(printed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_wh_users_wh ON warehouse_users(warehouse_id);
  `);

  seedInitialData();
  migrateAndEnsureOperationalData();
}

function seedInitialData(): void {
  const deptCount = db.prepare('SELECT COUNT(*) AS cnt FROM departments').get() as { cnt: number };
  if (deptCount.cnt > 0) return;

  withTransaction(() => {
    // 1. Departments (9 core departments)
    const departments = [
      ['DEPT-ADMIN', 'Administration', 'Administration', 'الإدارة وتقنية المعلومات'],
      ['DEPT-MGMT', 'Management', 'Management', 'الإدارة العليا'],
      ['DEPT-SALES', 'Sales', 'Sales', 'المبيعات'],
      ['DEPT-OPS', 'Operations', 'Operations', 'العمليات'],
      ['DEPT-WH', 'Warehouse', 'Warehouse', 'المستودعات'],
      ['DEPT-PACK', 'Packing', 'Packing', 'التعبئة والتغليف'],
      ['DEPT-SHIP', 'Shipping', 'Shipping', 'الشحن والتوزيع'],
      ['DEPT-CS', 'Customer Service', 'Customer Service', 'خدمة العملاء'],
      ['DEPT-FIN', 'Finance', 'Finance', 'الإدارة المالية'],
    ];
    const insDept = db.prepare('INSERT INTO departments (id, code, name, name_ar) VALUES (?, ?, ?, ?)');
    for (const d of departments) insDept.run(...d);

    // 2. Permissions
    const perms = [
      ['orders.read', 'Sales', 'Read', 'View sales orders'],
      ['orders.write', 'Sales', 'Write', 'Create and edit draft sales orders'],
      ['orders.cancel', 'Sales', 'Cancel', 'Cancel orders before shipping'],
      ['customers.read', 'CRM', 'Read', 'View customer directory'],
      ['customers.write', 'CRM', 'Write', 'Create/update customers and holds'],
      ['products.read', 'Products', 'Read', 'View products and barcodes'],
      ['products.write', 'Products', 'Write', 'Create/update products'],
      ['operations.review', 'Operations', 'Approve', 'Approve or reject orders in Operations Review'],
      ['allocation.execute', 'Operations', 'Allocate', 'Reserve and release warehouse inventory'],
      ['warehouse.read', 'Warehouse', 'Read', 'View warehouse locations and stock levels'],
      ['warehouse.write', 'Warehouse', 'Write', 'Manage locations, blocks, and adjustments'],
      ['picking.execute', 'Warehouse', 'Pick', 'Create picking lists and confirm actual picking'],
      ['picking.supervise', 'Warehouse', 'Supervise', 'Reassign pickers and reverse picking confirmations'],
      ['packing.execute', 'Packing', 'Pack', 'Scan barcodes and seal cartons'],
      ['packing.override', 'Packing', 'Override', 'Approve packing exception mismatch'],
      ['shipping.execute', 'Shipping', 'Ship', 'Dispatch shipments and record BOL'],
      ['delivery.confirm', 'Shipping', 'Deliver', 'Record Proof of Delivery (POD)'],
      ['returns.execute', 'Returns', 'RMA', 'Receive and inspect customer returns'],
      ['transfers.execute', 'Warehouse', 'Transfer', 'Create and receive warehouse transfers'],
      ['purchasing.execute', 'Purchasing', 'PO', 'Create POs and receive goods into warehouse'],
      ['finance.read', 'Finance', 'Read', 'View monetary amounts, invoices, balances, GL'],
      ['finance.write', 'Finance', 'Write', 'Post invoices, payments, credit notes, GL entries'],
      ['reports.read', 'Reports', 'Read', 'View operational reports'],
      ['reports.finance', 'Reports', 'Finance', 'View financial metrics in reports'],
      ['print.execute', 'Print', 'Print', 'Print documents and log print history'],
      ['admin.users', 'Admin', 'Users', 'Manage users, roles, permissions, settings, backups'],
      ['audit.read', 'Admin', 'Audit', 'View full audit trail'],
    ];
    const insPerm = db.prepare('INSERT INTO permissions (code, module, action, description) VALUES (?, ?, ?, ?)');
    for (const p of perms) insPerm.run(...p);

    // 3. Roles mapped to the 9 Departments
    const roles = [
      ['ROLE-ADMIN', 'System Administrator', 'DEPT-ADMIN', 'Full system administration and security management'],
      ['ROLE-GM', 'General Manager', 'DEPT-MGMT', 'Executive visibility across operations and finance'],
      ['ROLE-SALES-MGR', 'Sales Manager', 'DEPT-SALES', 'Manage sales team, customers, and orders'],
      ['ROLE-SALES-REP', 'Sales Representative', 'DEPT-SALES', 'Create and manage sales orders'],
      ['ROLE-OPS-MGR', 'Operations Manager', 'DEPT-OPS', 'Operations review, holds check, and multi-warehouse allocation'],
      ['ROLE-OPS-EMP', 'Operations Specialist', 'DEPT-OPS', 'Process review queue and inventory allocations'],
      ['ROLE-WH-MGR', 'Warehouse Manager', 'DEPT-WH', 'Warehouse operations, picking supervision, transfers, receiving'],
      ['ROLE-WH-PICK', 'Picking Operator', 'DEPT-WH', 'Execute picking lists and floor confirmations'],
      ['ROLE-PACK-OP', 'Packing Operator', 'DEPT-PACK', 'Batch barcode scanning and carton packing'],
      ['ROLE-PACK-SUP', 'Packing Supervisor', 'DEPT-PACK', 'Packing supervision and authorized exception overrides'],
      ['ROLE-SHIP-SUP', 'Shipping Supervisor', 'DEPT-SHIP', 'Fleet dispatch, BOL, and carrier handoff'],
      ['ROLE-DELIV-REP', 'Delivery Representative', 'DEPT-SHIP', 'Field delivery and Proof of Delivery capture'],
      ['ROLE-CS-EMP', 'Customer Service Agent', 'DEPT-CS', 'Customer support, order tracking, and RMA intake'],
      ['ROLE-FIN-MGR', 'Finance Manager', 'DEPT-FIN', 'Invoicing, GL posting, customer balances, reconciliation'],
      ['ROLE-FIN-ACC', 'Accountant', 'DEPT-FIN', 'Billing, payments, and financial ledger'],
      ['ROLE-INV-CTRL', 'Inventory Controller', 'DEPT-WH', 'Cycle counting, stock blocks, and receiving'],
      ['ROLE-AUDITOR', 'Internal Auditor', 'DEPT-MGMT', 'Read-only access across audit logs, operations, and finance'],
    ];
    const insRole = db.prepare('INSERT INTO roles (id, name, department_id, description) VALUES (?, ?, ?, ?)');
    for (const r of roles) insRole.run(...r);

    const insRP = db.prepare('INSERT INTO role_permissions (role_id, permission_code) VALUES (?, ?)');
    const grant = (roleId: string, codes: string[]) => {
      for (const c of codes) insRP.run(roleId, c);
    };

    const allCodes = perms.map((p) => p[0]);
    grant('ROLE-ADMIN', allCodes);
    grant('ROLE-GM', allCodes.filter((c) => c !== 'admin.users'));
    grant('ROLE-AUDITOR', ['orders.read', 'customers.read', 'products.read', 'warehouse.read', 'finance.read', 'reports.read', 'reports.finance', 'audit.read', 'print.execute']);
    grant('ROLE-SALES-MGR', ['orders.read', 'orders.write', 'orders.cancel', 'customers.read', 'customers.write', 'products.read', 'warehouse.read', 'finance.read', 'reports.read', 'print.execute']);
    grant('ROLE-SALES-REP', ['orders.read', 'orders.write', 'customers.read', 'customers.write', 'products.read', 'warehouse.read', 'print.execute']);
    grant('ROLE-OPS-MGR', ['orders.read', 'customers.read', 'products.read', 'operations.review', 'allocation.execute', 'warehouse.read', 'picking.execute', 'picking.supervise', 'packing.override', 'transfers.execute', 'returns.execute', 'reports.read', 'print.execute']);
    grant('ROLE-OPS-EMP', ['orders.read', 'customers.read', 'products.read', 'operations.review', 'allocation.execute', 'warehouse.read', 'transfers.execute', 'print.execute']);
    // STRICTLY NO finance.read / finance.write / reports.finance for Warehouse, Packing, Shipping!
    grant('ROLE-WH-MGR', ['orders.read', 'products.read', 'warehouse.read', 'warehouse.write', 'picking.execute', 'picking.supervise', 'transfers.execute', 'purchasing.execute', 'returns.execute', 'reports.read', 'print.execute']);
    grant('ROLE-WH-PICK', ['orders.read', 'products.read', 'warehouse.read', 'picking.execute', 'print.execute']);
    grant('ROLE-INV-CTRL', ['orders.read', 'products.read', 'warehouse.read', 'warehouse.write', 'purchasing.execute', 'transfers.execute', 'returns.execute', 'reports.read', 'print.execute']);
    grant('ROLE-PACK-OP', ['orders.read', 'products.read', 'warehouse.read', 'packing.execute', 'print.execute']);
    grant('ROLE-PACK-SUP', ['orders.read', 'products.read', 'warehouse.read', 'packing.execute', 'packing.override', 'reports.read', 'print.execute']);
    grant('ROLE-SHIP-SUP', ['orders.read', 'customers.read', 'products.read', 'warehouse.read', 'shipping.execute', 'delivery.confirm', 'reports.read', 'print.execute']);
    grant('ROLE-DELIV-REP', ['orders.read', 'customers.read', 'delivery.confirm', 'print.execute']);
    grant('ROLE-CS-EMP', ['orders.read', 'customers.read', 'customers.write', 'products.read', 'returns.execute', 'reports.read', 'print.execute']);
    grant('ROLE-FIN-MGR', ['orders.read', 'customers.read', 'customers.write', 'products.read', 'finance.read', 'finance.write', 'returns.execute', 'purchasing.execute', 'reports.read', 'reports.finance', 'print.execute', 'audit.read']);
    grant('ROLE-FIN-ACC', ['orders.read', 'customers.read', 'products.read', 'finance.read', 'finance.write', 'reports.read', 'reports.finance', 'print.execute']);

    // 4. Initial Users across Departments & Anshas Warehouses
    const now = new Date().toISOString();
    const users = [
      ['USR-01', 'Dr. Ziad Mostafa', 'د. زياد مصطفى', 'admin@apt-corp.com', 'ROLE-ADMIN', 'DEPT-ADMIN', 'WH-ANS1'],
      ['USR-02', 'Eng. Khaled El-Sayed', 'م. خالد السيد', 'gm@apt-corp.com', 'ROLE-GM', 'DEPT-MGMT', 'WH-ANS1'],
      ['USR-03', 'Nouran Adel', 'نوران عادل', 'sales@apt-corp.com', 'ROLE-SALES-MGR', 'DEPT-SALES', 'WH-ANS1'],
      ['USR-04', 'Youssef El-Haddad', 'يوسف الحداد', 'operations@apt-corp.com', 'ROLE-OPS-MGR', 'DEPT-OPS', 'WH-ANS1'],
      ['USR-05', 'Tarek Mansour', 'طارق منصور', 'warehouse@apt-corp.com', 'ROLE-WH-MGR', 'DEPT-WH', 'WH-ANS1'],
      ['USR-06', 'Amr Fouad', 'عمرو فؤاد', 'packing@apt-corp.com', 'ROLE-PACK-SUP', 'DEPT-PACK', 'WH-ANS1'],
      ['USR-07', 'Sayed Abdel-Rahman', 'سيد عبد الرحمن', 'shipping@apt-corp.com', 'ROLE-SHIP-SUP', 'DEPT-SHIP', 'WH-ANS1'],
      ['USR-08', 'Mona Zaki', 'منى زكي', 'cs@apt-corp.com', 'ROLE-CS-EMP', 'DEPT-CS', 'WH-ANS1'],
      ['USR-09', 'Rania Shoukry', 'رانيا شكري', 'finance@apt-corp.com', 'ROLE-FIN-MGR', 'DEPT-FIN', 'WH-ANS1'],
      // Dedicated Operators per Anshas Warehouse
      ['USR-WH1', 'Karim Soliman (Anshas 1)', 'كريم سليمان (أنشاص 1)', 'wh1@apt-corp.com', 'ROLE-WH-PICK', 'DEPT-WH', 'WH-ANS1'],
      ['USR-WH2', 'Hossam Nabil (Anshas 2)', 'حسام نبيل (أنشاص 2)', 'wh2@apt-corp.com', 'ROLE-WH-PICK', 'DEPT-WH', 'WH-ANS2'],
      ['USR-WH3', 'Walid Samir (Anshas 3)', 'وليد سمير (أنشاص 3)', 'wh3@apt-corp.com', 'ROLE-WH-PICK', 'DEPT-WH', 'WH-ANS3'],
      ['USR-WH4', 'Mahmoud Gaber (Anshas 4)', 'محمود جابر (أنشاص 4)', 'wh4@apt-corp.com', 'ROLE-WH-PICK', 'DEPT-WH', 'WH-ANS4'],
    ];
    const insUser = db.prepare('INSERT INTO users (id, name, name_ar, email, password_hash, role_id, department_id, default_warehouse_id, is_active, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 1, ?)');
    for (const u of users) insUser.run(...u, now);

    // 5. 4 Independent Anshas Warehouses & Spatial Locations
    const warehouses = [
      ['WH-ANS1', 'Anshas 1', 'Anshas 1', 'أنشاص 1 — المخزن الرئيسي', 'Anshas Industrial Complex, Gate 1', 'Anshas', 'Tarek Mansour', 15000, 72, 1],
      ['WH-ANS2', 'Anshas 2', 'Anshas 2', 'أنشاص 2 — مخزن التوزيع', 'Anshas Industrial Complex, Gate 2', 'Anshas', 'Hossam El-Sayed', 11000, 64, 1],
      ['WH-ANS3', 'Anshas 3', 'Anshas 3', 'أنشاص 3 — مخزن المعدات الثقيلة', 'Anshas Industrial Complex, Gate 3', 'Anshas', 'Hany Abdel-Aziz', 9500, 51, 1],
      ['WH-ANS4', 'Anshas 4', 'Anshas 4', 'أنشاص 4 — مخزن التجهيز السريع', 'Anshas Industrial Complex, Gate 4', 'Anshas', 'Mahmoud Gaber', 8000, 44, 1],
    ];
    const insWh = db.prepare('INSERT INTO warehouses (id, code, name, name_ar, address, city, manager_name, capacity_cbm, current_utilization_pct, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const w of warehouses) insWh.run(...w);

    const locations = [
      ['LOC-C01', 'WH-ANS1', 'Fast-Pick A', 'A01', 'R01', 'S1', 'B01', 'ANS1-Z1-A01-R01-S1-B01', 1000, 0, null],
      ['LOC-C02', 'WH-ANS1', 'Fast-Pick A', 'A01', 'R01', 'S2', 'B02', 'ANS1-Z1-A01-R01-S2-B02', 1000, 0, null],
      ['LOC-C03', 'WH-ANS1', 'Fast-Pick A', 'A02', 'R02', 'S1', 'B01', 'ANS1-Z1-A02-R02-S1-B01', 800, 0, null],
      ['LOC-C04', 'WH-ANS1', 'High-Bay Bulk', 'B01', 'R05', 'S3', 'B04', 'ANS1-Z2-B01-R05-S3-B04', 3000, 0, null],
      ['LOC-C05', 'WH-ANS1', 'Quarantine Q', 'Q01', 'R01', 'S1', 'B01', 'ANS1-ZQ-Q01-R01-S1-B01', 1500, 1, 'Quarantine Hold Area'],
      ['LOC-A01', 'WH-ANS2', 'Picking Zone', 'A01', 'R01', 'S1', 'B01', 'ANS2-Z1-A01-R01-S1-B01', 1200, 0, null],
      ['LOC-A02', 'WH-ANS2', 'Picking Zone', 'A02', 'R03', 'S2', 'B02', 'ANS2-Z1-A02-R03-S2-B02', 1200, 0, null],
      ['LOC-P01', 'WH-ANS3', 'Heavy Bay', 'H01', 'R01', 'S1', 'B01', 'ANS3-Z1-H01-R01-S1-B01', 2500, 0, null],
      ['LOC-P02', 'WH-ANS3', 'Bulk Zone', 'H02', 'R02', 'S1', 'B01', 'ANS3-Z1-H02-R02-S1-B01', 2000, 0, null],
      ['LOC-D01', 'WH-ANS4', 'Dispatch Pick', 'D01', 'R01', 'S1', 'B01', 'ANS4-Z1-D01-R01-S1-B01', 1500, 0, null],
      ['LOC-D02', 'WH-ANS4', 'Reserve Bay', 'D02', 'R02', 'S2', 'B01', 'ANS4-Z1-D02-R02-S2-B01', 1500, 0, null],
    ];
    const insLoc = db.prepare('INSERT INTO warehouse_locations (id, warehouse_id, zone, aisle, rack, shelf, bin, code, max_weight_kg, is_blocked, block_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const l of locations) insLoc.run(...l);

    // 6. Product Categories, Products, Barcodes
    const cats = [
      ['CAT-ELEC', 'Industrial Electronics', 'إلكترونيات صناعية'],
      ['CAT-TOOLS', 'Power Tools', 'معدات كهربائية'],
      ['CAT-HYD', 'Hydraulics & Pneumatics', 'أنظمة هيدروليكية'],
      ['CAT-PPE', 'Safety & PPE', 'مهمات الوقاية والسلامة'],
      ['CAT-MECH', 'Mechanical Power Transmission', 'نقل الحركة الميكانيكية'],
    ];
    const insCat = db.prepare('INSERT INTO product_categories (id, name, name_ar) VALUES (?, ?, ?)');
    for (const c of cats) insCat.run(...c);

    const products = [
      ['ITEM-001', 'Item000001', 'Industrial Digital Multimeter Pro 1000V', 'مقياس رقمي متعدد الأغراض صناعي 1000 فولت', 'CAT-ELEC', 'PCS', 1450, 2200, 50, 100, 0.85, 22, 12, 6, 'ANS1-Z1-A01-R01-S1-B01', 'True RMS digital multimeter CAT IV 600V'],
      ['ITEM-002', 'Item000002', 'Heavy-Duty Cordless Impact Wrench 18V 1000Nm', 'مفتاح ربط صدمي لاسلكي 18 فولت 1000 نيوتن', 'CAT-TOOLS', 'PCS', 3800, 5600, 30, 60, 3.2, 30, 25, 10, 'ANS1-Z1-A01-R01-S2-B02', 'Brushless cordless impact wrench 5.0Ah'],
      ['ITEM-003', 'Item000003', 'Hydraulic Directional Control Valve 4-Way 3-Pos', 'صمام تحكم هيدروليكي رباعي المسارات', 'CAT-HYD', 'PCS', 5200, 7900, 20, 40, 6.8, 26, 18, 14, 'ANS2-Z1-A01-R01-S1-B01', 'Solenoid hydraulic valve 24V DC 315 bar'],
      ['ITEM-004', 'Item000004', 'Industrial Safety Helmet with Visor & Ear Defenders', 'خوذة أمان صناعية بواقي وجه', 'CAT-PPE', 'BOX', 420, 690, 100, 250, 1.1, 32, 24, 20, 'ANS1-Z1-A02-R02-S1-B01', 'EN 397 certified safety helmet'],
      ['ITEM-005', 'Item000005', 'High-Pressure Hydraulic Hose Assembly 2SC 10m', 'خرطوم هيدروليكي ضغط عالي 10 متر', 'CAT-HYD', 'PCS', 1100, 1750, 40, 80, 4.5, 40, 40, 12, 'ANS2-Z1-A02-R03-S2-B02', 'Double steel wire braided hydraulic hose 350 bar'],
      ['ITEM-006', 'Item000006', 'Programmable Logic Controller (PLC) Module 24 I/O', 'وحدة تحكم منطقي قابلة للبرمجة PLC', 'CAT-ELEC', 'PCS', 8900, 13200, 15, 30, 1.4, 18, 14, 8, 'ANS1-Z2-B01-R05-S3-B04', 'Modular PLC CPU Ethernet/IP & Modbus TCP'],
      ['ITEM-007', 'Item000007', 'Stainless Steel Deep Groove Ball Bearing 6208-2RS', 'رمان بلي ستانلس ستيل 6208-2RS', 'CAT-MECH', 'BOX', 350, 580, 150, 300, 0.4, 10, 10, 3, 'ANS1-Z1-A01-R01-S1-B01', 'Precision stainless steel ball bearing'],
      ['ITEM-008', 'Item000008', 'Three-Phase Electric Induction Motor 7.5kW 1450RPM', 'محرك كهربائي ثلاثي الأطوار 7.5 كيلووات', 'CAT-TOOLS', 'PCS', 16500, 24800, 10, 20, 52.0, 55, 35, 38, 'ANS3-Z1-H01-R01-S1-B01', 'Cast iron TEFC industrial motor IE3'],
    ];
    const insProd = db.prepare(`INSERT INTO products (id, code, search_name, name_ar, category_id, unit_of_measure, standard_cost, selling_price, min_stock_level, reorder_point, weight_kg, length_cm, width_cm, height_cm, default_location_code, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const p of products) insProd.run(...p);

    const barcodes = [
      ['BC-001', 'ITEM-001', '6221000000018', 1],
      ['BC-002', 'ITEM-002', '6221000000025', 1],
      ['BC-003', 'ITEM-003', '6221000000032', 1],
      ['BC-004', 'ITEM-004', '6221000000049', 1],
      ['BC-005', 'ITEM-005', '6221000000056', 1],
      ['BC-006', 'ITEM-006', '6221000000063', 1],
      ['BC-007', 'ITEM-007', '6221000000070', 1],
      ['BC-008', 'ITEM-008', '6221000000087', 1],
    ];
    const insBc = db.prepare('INSERT INTO product_barcodes (id, product_id, barcode, is_primary) VALUES (?, ?, ?, ?)');
    for (const b of barcodes) insBc.run(...b);

    // 7. Initial Inventory Balances distributed across Anshas 1..4
    const invRows = [
      ['BAL-01', 'ITEM-001', 'WH-ANS1', 'LOC-C01', 180, 10, 0, 0],
      ['BAL-02', 'ITEM-002', 'WH-ANS1', 'LOC-C02', 95, 0, 0, 0],
      ['BAL-03', 'ITEM-004', 'WH-ANS1', 'LOC-C03', 320, 20, 0, 0],
      ['BAL-04', 'ITEM-006', 'WH-ANS1', 'LOC-C04', 45, 2, 0, 0],
      ['BAL-05', 'ITEM-007', 'WH-ANS1', 'LOC-C01', 450, 30, 0, 0],
      ['BAL-06', 'ITEM-008', 'WH-ANS1', 'LOC-C04', 24, 0, 0, 0],
      ['BAL-07', 'ITEM-003', 'WH-ANS2', 'LOC-A01', 65, 5, 0, 0],
      ['BAL-08', 'ITEM-005', 'WH-ANS2', 'LOC-A02', 110, 0, 0, 0],
      ['BAL-09', 'ITEM-001', 'WH-ANS2', 'LOC-A01', 40, 0, 0, 0],
      ['BAL-10', 'ITEM-008', 'WH-ANS3', 'LOC-P01', 30, 0, 0, 0],
      ['BAL-11', 'ITEM-002', 'WH-ANS3', 'LOC-P02', 40, 0, 0, 0],
      ['BAL-12', 'ITEM-004', 'WH-ANS4', 'LOC-D01', 150, 0, 0, 0],
      ['BAL-13', 'ITEM-007', 'WH-ANS4', 'LOC-D02', 200, 0, 0, 0],
    ];
    const insInv = db.prepare('INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const r of invRows) insInv.run(...r, now);

    // 8. Customers & Suppliers
    const customers = [
      ['CUST-001', 'CUST-1001', 'Nile Modern Engineering & Contracting S.A.E', 'شركة النيل للهندسة الحديثة والمقاولات', 'Corporate', 'procurement@nile-eng.com', '+20 2 2795 4400', '100-244-981', 500000, 124500, 45, 'Plot 44, North Teseen St., New Cairo', 'Cairo', 'Active', 0, null, 'Tier-A corporate engineering account'],
      ['CUST-002', 'CUST-1002', 'Delta Electro-Mechanical Trading Co.', 'شركة الدلتا للتجارة الكهروميكانيكية', 'Wholesale', 'orders@delta-em.com.eg', '+20 3 487 1120', '204-512-887', 300000, 88200, 30, '15 Saad Zaghloul St., Ramleh Station', 'Alexandria', 'Active', 0, null, 'Regional coastal distributor'],
      ['CUST-003', 'CUST-1003', 'Suez Canal Heavy Industries Group', 'مجموعة صناعات قناة السويس الثقيلة', 'Corporate', 'supply@suez-heavy.com', '+20 66 322 9900', '341-998-120', 1200000, 410000, 60, 'Industrial Free Zone, Sector 5', 'Port Said', 'Active', 0, null, 'Marine & heavy machinery group'],
      ['CUST-004', 'CUST-1004', 'Upper Egypt Sugar Mills Maintenance', 'شركة مطاحن وسكر مصر العليا للصيانة', 'Corporate', 'maintenance@upperegypt-mills.org', '+20 88 233 4010', '415-883-201', 250000, 198000, 30, 'Industrial Road, Zone 2', 'Assiut', 'Active', 0, null, 'Periodic industrial spare parts'],
    ];
    const insCust = db.prepare('INSERT INTO customers (id, code, name, name_ar, category, email, phone, tax_number, credit_limit, current_balance, payment_terms_days, address, city, status, is_on_hold, hold_reason, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const c of customers) insCust.run(...c);

    const suppliers = [
      ['SUP-001', 'SUP-01', 'Schneider Electric Industrial Solutions', 'شنايدر إلكتريك للصناعات والتوزيع', 'Kareem Fahmy', 'kareem.fahmy@se.com', '+20 2 2413 7000', '110-330-440', 5, 45, 'Cairo'],
      ['SUP-002', 'SUP-02', 'Bosch Power Tools & Machinery MENA', 'بوش للمعدات والآلات الصناعية', 'Mona El-Kholy', 'mona.elkholy@bosch.com', '+20 2 2618 8200', '220-440-550', 5, 60, 'Cairo'],
      ['SUP-003', 'SUP-03', 'Danfoss Fluid Power Hydraulics S.A.E', 'دانفوس للأنظمة الهيدروليكية', 'Ahmed Zaki', 'sales@danfoss-egypt.com', '+20 3 422 6600', '330-550-660', 4, 30, 'Alexandria'],
    ];
    const insSup = db.prepare('INSERT INTO suppliers (id, code, name, name_ar, contact_person, email, phone, tax_number, rating, payment_terms_days, city) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const s of suppliers) insSup.run(...s);

    // 9. Chart of Accounts
    const accounts = [
      ['1010', 'Cash on Hand (Vaults)', 'النقدية بالصندوق', 'ASSET', 350000],
      ['1020', 'Commercial International Bank (CIB)', 'البنك التجاري الدولي', 'ASSET', 2840000],
      ['1200', 'Accounts Receivable (Trade Debtors)', 'العملاء والمدينون التجاريون', 'ASSET', 1420000],
      ['1300', 'Inventory Asset Ledger', 'مخزون بضائع بغرض البيع', 'ASSET', 4950000],
      ['2010', 'Accounts Payable (Trade Creditors)', 'الموردون والدائنون التجاريون', 'LIABILITY', 1890000],
      ['2020', 'VAT Output Tax Payable (14%)', 'ضريبة القيمة المضافة المستحقة (14%)', 'LIABILITY', 245000],
      ['3010', 'Paid-in Share Capital', 'رأس المال المصدر والمدفوع', 'EQUITY', 5000000],
      ['4010', 'Commercial Sales Revenue', 'إيرادات المبيعات التجارية', 'REVENUE', 8420000],
      ['5010', 'Cost of Goods Sold (COGS)', 'تكلفة البضاعة المباعة', 'EXPENSE', 5560000],
    ];
    const insAcc = db.prepare('INSERT INTO accounts (code, name, name_ar, type, balance) VALUES (?, ?, ?, ?, ?)');
    for (const a of accounts) insAcc.run(...a);

    // 10. Seed Initial Sales Orders across Anshas 1..4
    const insSO = db.prepare(`INSERT INTO sales_orders (id, order_number, customer_id, order_date, created_at, confirm_date, required_delivery_date, delivery_date, delivery_method, warehouse_id, sales_rep_id, sales_rep_name, assigned_user_id, assigned_user_name, warehouse_responsible_id, warehouse_responsible_name, priority, status, picking_status, packing_status, shipping_status, last_action, last_action_at, notes, subtotal, tax_amount, discount_amount, total_amount, created_by, approved_by, approval_date, carrier_name, tracking_number, carton_count, version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insSOL = db.prepare(`INSERT INTO sales_order_lines (id, sales_order_id, product_id, item_code, search_name, name_ar, description, barcode, unit, warehouse_id, requested_location, ordered_qty, allocated_qty, picked_qty, packed_qty, shipped_qty, delivered_qty, unit_price, discount_pct, tax_pct, line_total, line_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insHist = db.prepare(`INSERT INTO order_status_history (id, sales_order_id, from_status, to_status, changed_by_id, changed_by_name, changed_at, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

    // Order 1: Allocated (Multi-warehouse Anshas 1 + Anshas 2)
    insSO.run('SO-101', 'SO-2026-0001', 'CUST-001', '2026-12-01 09:15', '2026-12-01 09:15', '2026-12-01 09:30', '2026-12-03', null, 'Customer Warehouse Delivery', 'WH-ANS1', 'USR-03', 'Nouran Adel', 'USR-04', 'Youssef El-Haddad', 'USR-05', 'Tarek Mansour', 'Urgent', 'Allocated', 'Not Picked', 'Not Packed', 'Not Shipped', 'Stock Allocated (Anshas 1 & Anshas 2)', '2026-12-01 09:45', 'Multi-warehouse fulfillment: Anshas 1 + Anshas 2', 60400, 8456, 1100, 68856, 'Nouran Adel', 'Youssef El-Haddad', '2026-12-01 09:45', null, null, 0, 1, now);
    insSOL.run('SOL-101-1', 'SO-101', 'ITEM-001', 'Item000001', 'Industrial Digital Multimeter Pro 1000V', 'مقياس رقمي متعدد الأغراض صناعي 1000 فولت', 'True RMS CAT IV', '6221000000018', 'PCS', 'WH-ANS1', 'ANS1-Z1-A01-R01-S1-B01', 10, 10, 0, 0, 0, 0, 2200, 5, 14, 23826, 'Allocated');
    insSOL.run('SOL-101-2', 'SO-101', 'ITEM-003', 'Item000003', 'Hydraulic Directional Control Valve 4-Way 3-Pos', 'صمام تحكم هيدروليكي رباعي المسارات', '315 bar DC', '6221000000032', 'PCS', 'WH-ANS2', 'ANS2-Z1-A01-R01-S1-B01', 5, 5, 0, 0, 0, 0, 7900, 0, 14, 45030, 'Allocated');
    insHist.run('OSH-101-1', 'SO-101', 'Approved', 'Allocated', 'USR-04', 'Youssef El-Haddad', '2026-12-01 09:45', 'Allocated across WH-ANS1 and WH-ANS2');

    // Order 2: Pending Review (Anshas 1)
    insSO.run('SO-102', 'SO-2026-0002', 'CUST-002', '2026-12-01 10:00', '2026-12-01 10:00', null, '2026-12-04', null, 'Shipping Company', 'WH-ANS1', 'USR-03', 'Nouran Adel', 'USR-04', 'Youssef El-Haddad', 'USR-05', 'Tarek Mansour', 'Normal', 'Pending Review', 'Not Picked', 'Not Packed', 'Not Shipped', 'Submitted for Operations Review', '2026-12-01 10:00', 'Awaiting operations verification', 44800, 6272, 0, 51072, 'Nouran Adel', null, null, null, null, 0, 1, now);
    insSOL.run('SOL-102-1', 'SO-102', 'ITEM-002', 'Item000002', 'Heavy-Duty Cordless Impact Wrench 18V 1000Nm', 'مفتاح ربط صدمي لاسلكي 18 فولت 1000 نيوتن', '18V Brushless', '6221000000025', 'PCS', 'WH-ANS1', 'ANS1-Z1-A01-R01-S2-B02', 8, 0, 0, 0, 0, 0, 5600, 0, 14, 51072, 'Pending');
    insHist.run('OSH-102-1', 'SO-102', 'Draft', 'Pending Review', 'USR-03', 'Nouran Adel', '2026-12-01 10:00', 'Submitted to Operations queue');

    // Order 3: Picking In Progress (Paper Pick List printed, NOT picked yet! Anshas 1)
    insSO.run('SO-103', 'SO-2026-0003', 'CUST-003', '2026-12-01 08:30', '2026-12-01 08:30', '2026-12-01 08:35', '2026-12-02', null, 'Shipping Company', 'WH-ANS1', 'USR-03', 'Nouran Adel', 'USR-WH1', 'Karim Soliman (Anshas 1)', 'USR-05', 'Tarek Mansour', 'Urgent', 'Picking In Progress', 'Picking In Progress', 'Not Packed', 'Not Shipped', 'Paper Pick List Printed (Not Yet Picked)', '2026-12-01 08:50', 'Paper Pick List PL-2026-0003 printed; physical confirmation pending', 31200, 4368, 0, 35568, 'Nouran Adel', 'Youssef El-Haddad', '2026-12-01 08:40', null, null, 0, 1, now);
    insSOL.run('SOL-103-1', 'SO-103', 'ITEM-004', 'Item000004', 'Industrial Safety Helmet with Visor & Ear Defenders', 'خوذة أمان صناعية بواقي وجه', 'EN 397', '6221000000049', 'BOX', 'WH-ANS1', 'ANS1-Z1-A02-R02-S1-B01', 20, 20, 0, 0, 0, 0, 690, 0, 14, 15732, 'Picking');
    insSOL.run('SOL-103-2', 'SO-103', 'ITEM-007', 'Item000007', 'Stainless Steel Deep Groove Ball Bearing 6208-2RS', 'رمان بلي ستانلس ستيل 6208-2RS', 'Stainless 6208', '6221000000070', 'BOX', 'WH-ANS1', 'ANS1-Z1-A01-R01-S1-B01', 30, 30, 0, 0, 0, 0, 580, 0, 14, 19836, 'Picking');
    insHist.run('OSH-103-1', 'SO-103', 'Picking Pending', 'Picking In Progress', 'USR-05', 'Tarek Mansour', '2026-12-01 08:50', 'Paper list printed for floor team');

    db.prepare(`INSERT INTO picking_orders (id, picking_number, sales_order_id, sales_order_number, warehouse_id, status, picker_name, assigned_picker_id, assigned_picker_name, supervisor_name, warehouse_responsible_id, warehouse_responsible_name, created_at, started_at, printed_count, notes, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .run('PL-001', 'PL-2026-0003', 'SO-103', 'SO-2026-0003', 'WH-ANS1', 'Picking Started', 'Karim Soliman (Anshas 1)', 'USR-WH1', 'Karim Soliman (Anshas 1)', 'Tarek Mansour', 'USR-05', 'Tarek Mansour', '2026-12-01 08:45', '2026-12-01 08:50', 1, 'Paper pick list printed; awaiting physical verification');
    db.prepare(`INSERT INTO picking_lines (id, picking_order_id, sales_order_line_id, product_id, item_code, search_name, barcode, location_code, requested_qty, picked_qty, line_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Not Picked')`)
      .run('PT-01', 'PL-001', 'SOL-103-1', 'ITEM-004', 'Item000004', 'Industrial Safety Helmet with Visor & Ear Defenders', '6221000000049', 'ANS1-Z1-A02-R02-S1-B01', 20);
    db.prepare(`INSERT INTO picking_lines (id, picking_order_id, sales_order_line_id, product_id, item_code, search_name, barcode, location_code, requested_qty, picked_qty, line_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Not Picked')`)
      .run('PT-02', 'PL-001', 'SOL-103-2', 'ITEM-007', 'Item000007', 'Stainless Steel Deep Groove Ball Bearing 6208-2RS', '6221000000070', 'ANS1-Z1-A01-R01-S1-B01', 30);

    // Order 4: Picked (Ready for Packing Station - Anshas 1)
    insSO.run('SO-104', 'SO-2026-0004', 'CUST-001', '2026-11-30 14:00', '2026-11-30 14:00', '2026-11-30 14:10', '2026-12-02', null, 'Customer Warehouse Delivery', 'WH-ANS1', 'USR-03', 'Nouran Adel', 'USR-06', 'Amr Fouad', 'USR-05', 'Tarek Mansour', 'High', 'Picked', 'Fully Picked', 'Not Packed', 'Not Shipped', 'Physical Pick Verified', '2026-11-30 15:30', 'Physically picked; ready for batch scanning at Packing Station', 11000, 1540, 0, 12540, 'Nouran Adel', 'Youssef El-Haddad', '2026-11-30 14:15', null, null, 0, 1, now);
    insSOL.run('SOL-104-1', 'SO-104', 'ITEM-001', 'Item000001', 'Industrial Digital Multimeter Pro 1000V', 'مقياس رقمي متعدد الأغراض صناعي 1000 فولت', 'True RMS', '6221000000018', 'PCS', 'WH-ANS1', 'ANS1-Z1-A01-R01-S1-B01', 5, 5, 5, 0, 0, 0, 2200, 0, 14, 12540, 'Picked');
    insHist.run('OSH-104-1', 'SO-104', 'Picking In Progress', 'Picked', 'USR-05', 'Tarek Mansour', '2026-11-30 15:30', 'Physical pick verified');

    // Order 5: Shipped (Dispatched via Shipping Company, awaiting POD - Anshas 1)
    insSO.run('SO-105', 'SO-2026-0005', 'CUST-004', '2026-11-29 11:00', '2026-11-29 11:00', '2026-11-29 11:15', '2026-12-01', null, 'Shipping Company', 'WH-ANS1', 'USR-03', 'Nouran Adel', 'USR-07', 'Sayed Abdel-Rahman', 'USR-05', 'Tarek Mansour', 'Urgent', 'Shipped', 'Fully Picked', 'Packed', 'Shipped', 'Shipment Dispatched (ARX-2026-0099)', '2026-12-01 07:30', 'Dispatched via Aramex Freight; pending Proof of Delivery', 26400, 3696, 0, 30096, 'Nouran Adel', 'Youssef El-Haddad', '2026-11-29 11:20', 'Aramex Freight Egypt', 'ARX-2026-0099', 2, 1, now);
    insSOL.run('SOL-105-1', 'SO-105', 'ITEM-006', 'Item000006', 'Programmable Logic Controller (PLC) Module 24 I/O', 'وحدة تحكم منطقي قابلة للبرمجة PLC', '24 I/O CPU', '6221000000063', 'PCS', 'WH-ANS1', 'ANS1-Z2-B01-R05-S3-B04', 2, 2, 2, 2, 2, 0, 13200, 0, 14, 30096, 'Shipped');
    insHist.run('OSH-105-1', 'SO-105', 'Ready to Ship', 'Shipped', 'USR-07', 'Sayed Abdel-Rahman', '2026-12-01 07:30', 'Loaded onto carrier truck');
    db.prepare(`INSERT INTO shipping_orders (id, shipment_number, bol_number, sales_order_id, sales_order_number, delivery_type, shipping_company, driver_name, driver_phone, vehicle_plate, tracking_number, total_cartons, total_weight_kg, dispatch_date, status, supervisor_approved_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('SHP-001', 'SHP-2026-0005', 'BOL-2026-0005', 'SO-105', 'SO-2026-0005', 'Shipping Company', 'Aramex Freight Egypt', 'Ashraf Soliman', '+20 100 481 9922', 'Cairo 8924', 'ARX-2026-0099', 2, 8.5, '2026-12-01 07:30', 'Dispatched', 'Sayed Abdel-Rahman', 'In transit to Assiut');

    // Order 6: Delivered & Invoiced (Anshas 2) — dated 2026-11-28 (Saturday = weekend non-working day!)
    insSO.run('SO-106', 'SO-2026-0006', 'CUST-002', '2026-11-28 10:00', '2026-11-28 10:00', '2026-11-28 10:15', '2026-11-30', '2026-11-30 14:20', 'Customer Warehouse Delivery', 'WH-ANS2', 'USR-03', 'Nouran Adel', 'USR-WH2', 'Hossam Nabil (Anshas 2)', 'USR-WH2', 'Hossam Nabil (Anshas 2)', 'Normal', 'Delivered', 'Fully Picked', 'Packed', 'Delivered', 'POD Confirmed & Invoice Issued', '2026-11-30 14:20', 'Delivered with signed POD and posted invoice', 7000, 980, 0, 7980, 'Nouran Adel', 'Youssef El-Haddad', '2026-11-28 10:30', 'APT Fleet Van #03', 'APT-ANS2-0042', 1, 1, now);
    insSOL.run('SOL-106-1', 'SO-106', 'ITEM-005', 'Item000005', 'High-Pressure Hydraulic Hose Assembly 2SC 10m', 'خرطوم هيدروليكي ضغط عالي 10 متر', '350 bar', '6221000000056', 'PCS', 'WH-ANS2', 'ANS2-Z1-A02-R03-S2-B02', 4, 4, 4, 4, 4, 4, 1750, 0, 14, 7980, 'Delivered');
    insHist.run('OSH-106-1', 'SO-106', 'Shipped', 'Delivered', 'USR-07', 'Sayed Abdel-Rahman', '2026-11-30 14:20', 'POD signed by Eng. Reda Badawy');
    db.prepare(`INSERT INTO shipping_orders (id, shipment_number, bol_number, sales_order_id, sales_order_number, delivery_type, shipping_company, driver_name, driver_phone, vehicle_plate, tracking_number, total_cartons, total_weight_kg, dispatch_date, status, supervisor_approved_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('SHP-002', 'SHP-2026-0006', 'BOL-2026-0006', 'SO-106', 'SO-2026-0006', 'Customer Warehouse Delivery', 'APT Fleet Van #03', 'Hossam Nabil', '+20 112 559 3311', 'Alex 3140', 'APT-ANS2-0042', 1, 18.0, '2026-11-30 08:00', 'Delivered', 'Sayed Abdel-Rahman', 'Handed over at customer warehouse');
    db.prepare(`INSERT INTO delivery_confirmations (id, shipping_order_id, sales_order_id, sales_order_number, delivery_date, received_by, delivery_rep, supervisor_name, delivered_qty, missing_qty, damaged_qty, outcome, notes, confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('POD-001', 'SHP-002', 'SO-106', 'SO-2026-0006', '2026-11-30', 'Eng. Reda Badawy', 'Hossam Nabil', 'Sayed Abdel-Rahman', 4, 0, 0, 'Full Delivery', 'Signed and stamped at customer warehouse', '2026-11-30 14:20');
    db.prepare(`INSERT INTO invoices (id, invoice_number, invoice_type, sales_order_id, sales_order_number, customer_id, issue_date, due_date, subtotal, tax_amount, total_amount, paid_amount, payment_status, status, new_location, supervisor_1, supervisor_2, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('INV-001', 'INV-2026-0001', 'Sales Invoice', 'SO-106', 'SO-2026-0006', 'CUST-002', '2026-11-30', '2026-12-30', 7000, 980, 7980, 0, 'Unpaid', 'Issued', 'ANS2-Z1-A02-R03-S2-B02', 'Sayed Abdel-Rahman', 'Tarek Mansour', 'Rania Shoukry');

    // Order 7: Partially Picked in Anshas 3 (Ordered 6, Picked 4, Remaining 2)
    insSO.run('SO-107', 'SO-2026-0007', 'CUST-003', '2026-12-02 11:30', '2026-12-02 11:30', '2026-12-02 11:45', '2026-12-05', null, 'Warehouse Delivery', 'WH-ANS3', 'USR-03', 'Nouran Adel', 'USR-WH3', 'Walid Samir (Anshas 3)', 'USR-WH3', 'Walid Samir (Anshas 3)', 'High', 'Partially Picked', 'Partially Picked', 'Not Packed', 'Not Shipped', 'Partial Pick Confirmed (4 / 6)', '2026-12-02 13:00', 'Anshas 3 heavy motors partial pick', 148800, 20832, 0, 169632, 'Nouran Adel', 'Youssef El-Haddad', '2026-12-02 11:45', null, null, 0, 1, now);
    insSOL.run('SOL-107-1', 'SO-107', 'ITEM-008', 'Item000008', 'Three-Phase Electric Induction Motor 7.5kW 1450RPM', 'محرك كهربائي ثلاثي الأطوار 7.5 كيلووات', '7.5kW TEFC', '6221000000087', 'PCS', 'WH-ANS3', 'ANS3-Z1-H01-R01-S1-B01', 6, 6, 4, 0, 0, 0, 24800, 0, 14, 169632, 'Partially Picked');
    insHist.run('OSH-107-1', 'SO-107', 'Picking In Progress', 'Partially Picked', 'USR-WH3', 'Walid Samir (Anshas 3)', '2026-12-02 13:00', 'Confirmed 4 units; 2 units remaining for second forklift trip');
    db.prepare(`INSERT INTO picking_orders (id, picking_number, sales_order_id, sales_order_number, warehouse_id, status, picker_name, assigned_picker_id, assigned_picker_name, supervisor_name, warehouse_responsible_id, warehouse_responsible_name, created_at, started_at, printed_count, notes, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .run('PL-002', 'PL-2026-0004', 'SO-107', 'SO-2026-0007', 'WH-ANS3', 'Partially Picked', 'Walid Samir (Anshas 3)', 'USR-WH3', 'Walid Samir (Anshas 3)', 'Tarek Mansour', 'USR-WH3', 'Walid Samir (Anshas 3)', '2026-12-02 12:00', '2026-12-02 12:15', 1, 'Partial pick active: 4 picked, 2 remaining');
    db.prepare(`INSERT INTO picking_lines (id, picking_order_id, sales_order_line_id, product_id, item_code, search_name, barcode, location_code, requested_qty, picked_qty, exception_qty, exception_reason, line_status, picked_by_id, picked_by_name, picked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('PT-03', 'PL-002', 'SOL-107-1', 'ITEM-008', 'Item000008', 'Three-Phase Electric Induction Motor 7.5kW 1450RPM', '6221000000087', 'ANS3-Z1-H01-R01-S1-B01', 6, 4, 2, 'First forklift load completed', 'Partially Picked', 'USR-WH3', 'Walid Samir (Anshas 3)', '2026-12-02 13:00');

    // Order 8: Allocated in Anshas 4 (Approved on holiday date 2026-12-04 Friday)
    insSO.run('SO-108', 'SO-2026-0008', 'CUST-004', '2026-12-03 09:00', '2026-12-03 09:00', '2026-12-04 09:30', '2026-12-06', null, 'Store Pickup', 'WH-ANS4', 'USR-03', 'Nouran Adel', 'USR-WH4', 'Mahmoud Gaber (Anshas 4)', 'USR-WH4', 'Mahmoud Gaber (Anshas 4)', 'Normal', 'Allocated', 'Not Picked', 'Not Packed', 'Not Shipped', 'Allocated in Anshas 4', '2026-12-03 09:40', 'Anshas 4 fast dispatch order', 13800, 1932, 0, 15732, 'Nouran Adel', 'Youssef El-Haddad', '2026-12-03 09:30', null, null, 0, 1, now);
    insSOL.run('SOL-108-1', 'SO-108', 'ITEM-004', 'Item000004', 'Industrial Safety Helmet with Visor & Ear Defenders', 'خوذة أمان صناعية بواقي وجه', 'EN 397', '6221000000049', 'BOX', 'WH-ANS4', 'ANS4-Z1-D01-R01-S1-B01', 20, 20, 0, 0, 0, 0, 690, 0, 14, 15732, 'Allocated');
    insHist.run('OSH-108-1', 'SO-108', 'Approved', 'Allocated', 'USR-04', 'Youssef El-Haddad', '2026-12-03 09:40', 'Allocated in WH-ANS4');

    // 11. Purchase Orders (Warehouse Receiving)
    db.prepare(`INSERT INTO purchase_orders (id, po_number, supplier_id, order_date, expected_date, warehouse_id, status, total_amount, approved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('PO-01', 'PO-2026-0001', 'SUP-001', '2026-11-28', '2026-12-03', 'WH-ANS1', 'Approved', 178000, 'Eng. Khaled El-Sayed');
    db.prepare(`INSERT INTO purchase_order_lines (id, purchase_order_id, product_id, item_code, item_name, ordered_qty, received_qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('POL-01', 'PO-01', 'ITEM-006', 'Item000006', 'Programmable Logic Controller (PLC) Module 24 I/O', 20, 0, 8900, 178000);

    db.prepare(`INSERT INTO purchase_orders (id, po_number, supplier_id, order_date, expected_date, warehouse_id, status, total_amount, approved_by, received_by, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('PO-02', 'PO-2026-0002', 'SUP-002', '2026-11-26', '2026-12-01', 'WH-ANS1', 'Fully Received', 95000, 'Eng. Khaled El-Sayed', 'Tarek Mansour', '2026-12-01 09:00');
    db.prepare(`INSERT INTO purchase_order_lines (id, purchase_order_id, product_id, item_code, item_name, ordered_qty, received_qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('POL-02', 'PO-02', 'ITEM-002', 'Item000002', 'Heavy-Duty Cordless Impact Wrench 18V 1000Nm', 25, 25, 3800, 95000);

    // 12. Initial Transfer Order (Anshas 1 -> Anshas 2)
    db.prepare(`INSERT INTO transfers (id, transfer_number, from_warehouse_id, to_warehouse_id, status, requested_by, approved_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('TRF-01', 'TRF-2026-0001', 'WH-ANS1', 'WH-ANS2', 'Pending Approval', 'Tarek Mansour', null, 'Replenish Anshas 2 fast-pick multimeter stock');
    db.prepare(`INSERT INTO transfer_lines (id, transfer_id, product_id, item_code, item_name, quantity, received_qty) VALUES (?, ?, ?, ?, ?, ?, 0)`)
      .run('TRFL-01', 'TRF-01', 'ITEM-001', 'Item000001', 'Industrial Digital Multimeter Pro 1000V', 15);

    // 13. Initial RMA Return in Quarantine
    db.prepare(`INSERT INTO returns (id, rma_number, sales_order_id, sales_order_number, customer_id, warehouse_id, reason_category, status, created_by, created_at, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('RMA-001', 'RMA-2026-0001', 'SO-106', 'SO-2026-0006', 'CUST-002', 'WH-ANS1', 'Damaged Product', 'Received in Quarantine', 'Mona Zaki', '2026-12-01 09:10', 'Outer fitting cracked; held in quarantine LOC-C05 pending QA inspection');
    db.prepare(`INSERT INTO return_lines (id, return_id, product_id, item_code, item_name, returned_qty, unit_price) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('RMAL-001', 'RMA-001', 'ITEM-005', 'Item000005', 'High-Pressure Hydraulic Hose Assembly 2SC 10m', 1, 1750);

    // 14. Initial Notifications & System Settings
    db.prepare(`INSERT INTO notifications (id, department, title, title_ar, message, message_ar, severity, ref_type, ref_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`)
      .run('NOTIF-01', 'Operations', 'Order Pending Operations Review', 'طلب بانتظار مراجعة العمليات', 'SO-2026-0002 requires customer hold and stock verification.', 'الطلب SO-2026-0002 بانتظار المراجعة والاعتماد.', 'warning', 'SO', 'SO-102', now);
    db.prepare(`INSERT INTO notifications (id, department, title, title_ar, message, message_ar, severity, ref_type, ref_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`)
      .run('NOTIF-02', 'Warehouse', 'Paper Pick List Awaiting Floor Confirmation', 'قائمة تجهيز مطبوعة بانتظار التأكيد الفعلي', 'PL-2026-0003 for SO-2026-0003 has been printed; actual picking not confirmed yet.', 'تمت طباعة إذن الصرف PL-2026-0003 ولم يؤكد التجهيز الفعلي بعد.', 'info', 'PICK', 'PL-001', now);

    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('company_name', 'APT Commercial Trading Co.');
    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('company_name_ar', 'شركة APT للتجارة العامة');
    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('vat_rate', '14');
    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('default_paper_size', 'A4');
    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('currency', 'EGP');
    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('order_prefix', 'SO-2026-');
    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('pick_prefix', 'PL-2026-');
    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('invoice_prefix', 'INV-2026-');
    db.prepare(`INSERT INTO system_settings (key, value) VALUES (?, ?)`).run('bol_prefix', 'BOL-2026-');
  });
}

/**
 * Idempotent post-seed migration ensuring:
 * 1) Legacy WH-CAI / WH-ALX / WH-PSZ databases migrate smoothly to Anshas 1..4 (WH-ANS1..WH-ANS4)
 * 2) Dedicated per-warehouse users (wh1..wh4) & warehouse_users matrix exist
 * 3) Working day settings & holidays exist
 * 4) New sales_orders status/responsibility columns are backfilled accurately
 */
function migrateAndEnsureOperationalData(): void {
  const now = new Date().toISOString();

  // 1. Ensure picking.supervise + granular location traceability & document lifecycle permissions exist
  const extraPerms: Array<[string, string, string, string, string[]]> = [
    ['picking.supervise', 'Warehouse', 'Supervise', 'Reassign pickers and reverse picking confirmations', ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-OPS-MGR', 'ROLE-WH-MGR']],
    ['locations.history.read', 'Warehouse', 'Read', 'View complete item location movement history', ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-AUDITOR', 'ROLE-OPS-MGR', 'ROLE-OPS-EMP', 'ROLE-WH-MGR', 'ROLE-WH-PICK', 'ROLE-INV-CTRL', 'ROLE-PACK-SUP', 'ROLE-SHIP-SUP']],
    ['locations.move', 'Warehouse', 'Move', 'Execute bin-to-bin and partial quantity location movements', ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-WH-MGR', 'ROLE-INV-CTRL', 'ROLE-WH-PICK']],
    ['transfers.approve', 'Warehouse', 'Approve', 'Approve warehouse transfers and pending location movements', ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-OPS-MGR', 'ROLE-WH-MGR']],
    ['documents.generate', 'Print', 'Generate', 'Generate official operational and financial documents', ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-AUDITOR', 'ROLE-SALES-MGR', 'ROLE-SALES-REP', 'ROLE-OPS-MGR', 'ROLE-OPS-EMP', 'ROLE-WH-MGR', 'ROLE-WH-PICK', 'ROLE-INV-CTRL', 'ROLE-PACK-OP', 'ROLE-PACK-SUP', 'ROLE-SHIP-SUP', 'ROLE-DELIV-REP', 'ROLE-CS-EMP', 'ROLE-FIN-MGR', 'ROLE-FIN-ACC']],
    ['print.reprint', 'Print', 'Reprint', 'Reprint previously printed documents from Document History', ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-OPS-MGR', 'ROLE-WH-MGR', 'ROLE-FIN-MGR', 'ROLE-SALES-MGR', 'ROLE-PACK-SUP', 'ROLE-SHIP-SUP']],
    ['documents.cancel', 'Print', 'Cancel', 'Cancel generated document instances', ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-OPS-MGR', 'ROLE-WH-MGR', 'ROLE-FIN-MGR']],
  ];
  for (const [code, mod, act, desc, roleIds] of extraPerms) {
    db.prepare('INSERT OR IGNORE INTO permissions (code, module, action, description) VALUES (?, ?, ?, ?)').run(code, mod, act, desc);
    for (const rId of roleIds) {
      db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_code) VALUES (?, ?)').run(rId, code);
    }
  }

  // 2. Check if legacy WH-CAI exists and migrate to Anshas 1..4 without losing data
  const legacyWh = db.prepare("SELECT id FROM warehouses WHERE id = 'WH-CAI'").get();
  if (legacyWh) {
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      withTransaction(() => {
        const anshasWarehouses = [
          ['WH-ANS1', 'Anshas 1', 'Anshas 1', 'أنشاص 1 — المخزن الرئيسي', 'Anshas Industrial Complex, Gate 1', 'Anshas', 'Tarek Mansour', 15000, 72, 1],
          ['WH-ANS2', 'Anshas 2', 'Anshas 2', 'أنشاص 2 — مخزن التوزيع', 'Anshas Industrial Complex, Gate 2', 'Anshas', 'Hossam El-Sayed', 11000, 64, 1],
          ['WH-ANS3', 'Anshas 3', 'Anshas 3', 'أنشاص 3 — مخزن المعدات الثقيلة', 'Anshas Industrial Complex, Gate 3', 'Anshas', 'Hany Abdel-Aziz', 9500, 51, 1],
          ['WH-ANS4', 'Anshas 4', 'Anshas 4', 'أنشاص 4 — مخزن التجهيز السريع', 'Anshas Industrial Complex, Gate 4', 'Anshas', 'Mahmoud Gaber', 8000, 44, 1],
        ];
        const insWh = db.prepare('INSERT OR REPLACE INTO warehouses (id, code, name, name_ar, address, city, manager_name, capacity_cbm, current_utilization_pct, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        for (const w of anshasWarehouses) insWh.run(...w);

        const map: Array<[string, string]> = [
          ['WH-CAI', 'WH-ANS1'],
          ['WH-ALX', 'WH-ANS2'],
          ['WH-PSZ', 'WH-ANS3'],
        ];
        const whTables = [
          'warehouse_locations', 'inventory', 'inventory_transactions', 'inventory_reservations',
          'inventory_blocks', 'sales_orders', 'sales_order_lines', 'allocations',
          'picking_orders', 'returns', 'purchase_orders',
        ];
        for (const [oldId, newId] of map) {
          for (const tbl of whTables) {
            db.prepare(`UPDATE ${tbl} SET warehouse_id = ? WHERE warehouse_id = ?`).run(newId, oldId);
          }
          db.prepare(`UPDATE transfers SET from_warehouse_id = ? WHERE from_warehouse_id = ?`).run(newId, oldId);
          db.prepare(`UPDATE transfers SET to_warehouse_id = ? WHERE to_warehouse_id = ?`).run(newId, oldId);
          db.prepare(`UPDATE users SET default_warehouse_id = ? WHERE default_warehouse_id = ?`).run(newId, oldId);
        }
        db.prepare("DELETE FROM warehouses WHERE id IN ('WH-CAI', 'WH-ALX', 'WH-PSZ')").run();
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }

  // Ensure all 4 Anshas warehouses and at least basic locations for WH-ANS4 exist
  withTransaction(() => {
    const ensureWh = [
      ['WH-ANS1', 'Anshas 1', 'Anshas 1', 'أنشاص 1 — المخزن الرئيسي', 'Anshas Industrial Complex, Gate 1', 'Anshas', 'Tarek Mansour', 15000, 72, 1],
      ['WH-ANS2', 'Anshas 2', 'Anshas 2', 'أنشاص 2 — مخزن التوزيع', 'Anshas Industrial Complex, Gate 2', 'Anshas', 'Hossam El-Sayed', 11000, 64, 1],
      ['WH-ANS3', 'Anshas 3', 'Anshas 3', 'أنشاص 3 — مخزن المعدات الثقيلة', 'Anshas Industrial Complex, Gate 3', 'Anshas', 'Hany Abdel-Aziz', 9500, 51, 1],
      ['WH-ANS4', 'Anshas 4', 'Anshas 4', 'أنشاص 4 — مخزن التجهيز السريع', 'Anshas Industrial Complex, Gate 4', 'Anshas', 'Mahmoud Gaber', 8000, 44, 1],
    ];
    for (const w of ensureWh) {
      db.prepare('INSERT OR IGNORE INTO warehouses (id, code, name, name_ar, address, city, manager_name, capacity_cbm, current_utilization_pct, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...w);
    }

    db.prepare('INSERT OR IGNORE INTO warehouse_locations (id, warehouse_id, zone, aisle, rack, shelf, bin, code, max_weight_kg, is_blocked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)')
      .run('LOC-D01', 'WH-ANS4', 'Dispatch Pick', 'D01', 'R01', 'S1', 'B01', 'ANS4-Z1-D01-R01-S1-B01', 1500);

    // Ensure dedicated Anshas 1..4 users exist
    const whUsers = [
      ['USR-WH1', 'Karim Soliman (Anshas 1)', 'كريم سليمان (أنشاص 1)', 'wh1@apt-corp.com', 'ROLE-WH-PICK', 'DEPT-WH', 'WH-ANS1'],
      ['USR-WH2', 'Hossam Nabil (Anshas 2)', 'حسام نبيل (أنشاص 2)', 'wh2@apt-corp.com', 'ROLE-WH-PICK', 'DEPT-WH', 'WH-ANS2'],
      ['USR-WH3', 'Walid Samir (Anshas 3)', 'وليد سمير (أنشاص 3)', 'wh3@apt-corp.com', 'ROLE-WH-PICK', 'DEPT-WH', 'WH-ANS3'],
      ['USR-WH4', 'Mahmoud Gaber (Anshas 4)', 'محمود جابر (أنشاص 4)', 'wh4@apt-corp.com', 'ROLE-WH-PICK', 'DEPT-WH', 'WH-ANS4'],
    ];
    for (const u of whUsers) {
      db.prepare('INSERT OR IGNORE INTO users (id, name, name_ar, email, password_hash, role_id, department_id, default_warehouse_id, is_active, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 1, ?)')
        .run(...u, now);
    }

    // Populate warehouse_users permissions matrix if empty
    const wuCount = (db.prepare('SELECT COUNT(*) AS cnt FROM warehouse_users').get() as { cnt: number }).cnt;
    if (wuCount === 0) {
      const insWU = db.prepare(`INSERT OR IGNORE INTO warehouse_users (user_id, warehouse_id, can_view, can_pick, can_pack, can_manage_stock, can_supervise, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      const allUsers = db.prepare('SELECT id, role_id, default_warehouse_id FROM users').all() as Array<{ id: string; role_id: string; default_warehouse_id: string | null }>;
      const allWhIds = ['WH-ANS1', 'WH-ANS2', 'WH-ANS3', 'WH-ANS4'];

      for (const u of allUsers) {
        if (u.id === 'USR-WH1') {
          insWU.run(u.id, 'WH-ANS1', 1, 1, 1, 1, 0, 1);
          insWU.run(u.id, 'WH-ANS2', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS3', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS4', 0, 0, 0, 0, 0, 0);
        } else if (u.id === 'USR-WH2') {
          insWU.run(u.id, 'WH-ANS1', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS2', 1, 1, 1, 1, 0, 1);
          insWU.run(u.id, 'WH-ANS3', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS4', 0, 0, 0, 0, 0, 0);
        } else if (u.id === 'USR-WH3') {
          insWU.run(u.id, 'WH-ANS1', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS2', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS3', 1, 1, 1, 1, 0, 1);
          insWU.run(u.id, 'WH-ANS4', 0, 0, 0, 0, 0, 0);
        } else if (u.id === 'USR-WH4') {
          insWU.run(u.id, 'WH-ANS1', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS2', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS3', 0, 0, 0, 0, 0, 0);
          insWU.run(u.id, 'WH-ANS4', 1, 1, 1, 1, 0, 1);
        } else {
          // Global roles (Admin, GM, Ops, Warehouse Mgr, Packing Sup, Shipping Sup, etc.)
          const isSuper = ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-OPS-MGR', 'ROLE-WH-MGR'].includes(u.role_id) ? 1 : 0;
          const canPick = ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-OPS-MGR', 'ROLE-WH-MGR', 'ROLE-WH-PICK'].includes(u.role_id) ? 1 : 0;
          const canPack = ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-PACK-OP', 'ROLE-PACK-SUP'].includes(u.role_id) ? 1 : 0;
          const canStock = ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-WH-MGR', 'ROLE-INV-CTRL'].includes(u.role_id) ? 1 : 0;
          for (const whId of allWhIds) {
            insWU.run(u.id, whId, 1, canPick, canPack, canStock, isSuper, whId === (u.default_warehouse_id || 'WH-ANS1') ? 1 : 0);
          }
        }
      }
    }

    // 3. Seed Working Days (0=Sun..6=Sat; Egypt default: Fri=5, Sat=6 non-working) & Holidays
    const wdCount = (db.prepare('SELECT COUNT(*) AS cnt FROM working_day_settings').get() as { cnt: number }).cnt;
    if (wdCount === 0) {
      const days: Array<[number, string, string, number]> = [
        [0, 'Sunday', 'الأحد', 1],
        [1, 'Monday', 'الاثنين', 1],
        [2, 'Tuesday', 'الثلاثاء', 1],
        [3, 'Wednesday', 'الأربعاء', 1],
        [4, 'Thursday', 'الخميس', 1],
        [5, 'Friday', 'الجمعة', 0],
        [6, 'Saturday', 'السبت', 0],
      ];
      const insWD = db.prepare('INSERT INTO working_day_settings (weekday, day_name, day_name_ar, is_working_day) VALUES (?, ?, ?, ?)');
      for (const d of days) insWD.run(...d);
    }

    const holCount = (db.prepare('SELECT COUNT(*) AS cnt FROM holidays').get() as { cnt: number }).cnt;
    if (holCount === 0) {
      db.prepare('INSERT INTO holidays (id, holiday_date, name, name_ar, holiday_type, is_active, created_by, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
        .run('HOL-01', '2026-12-06', 'Annual Inventory Audit Day', 'يوم الجرد السنوي العام', 'Company Shutdown', 'System', now);
      db.prepare('INSERT INTO holidays (id, holiday_date, name, name_ar, holiday_type, is_active, created_by, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
        .run('HOL-02', '2026-01-07', 'Coptic Christmas Holiday', 'عيد الميلاد المجيد', 'Public Holiday', 'System', now);
    }

    // 4. Backfill derived picking_status, packing_status, shipping_status, created_at on sales_orders
    db.prepare(`UPDATE sales_orders SET created_at = order_date WHERE created_at IS NULL`).run();
    db.prepare(`UPDATE sales_orders SET last_action = 'Order Updated', last_action_at = updated_at WHERE last_action IS NULL`).run();
    db.prepare(`
      UPDATE sales_orders
      SET picking_status = CASE
        WHEN status IN ('Picked', 'Packing In Progress', 'Packing Exception', 'Packed', 'Ready to Ship', 'Shipped', 'Partially Delivered', 'Delivered', 'Closed') THEN 'Fully Picked'
        WHEN status = 'Partially Picked' THEN 'Partially Picked'
        WHEN status = 'Picking In Progress' THEN 'Picking In Progress'
        WHEN status IN ('Allocated', 'Picking Pending') THEN 'Not Picked'
        ELSE picking_status
      END,
      packing_status = CASE
        WHEN status IN ('Packed', 'Ready to Ship', 'Shipped', 'Partially Delivered', 'Delivered', 'Closed') THEN 'Packed'
        WHEN status = 'Packing In Progress' THEN 'Packing In Progress'
        WHEN status = 'Packing Exception' THEN 'Packing Exception'
        ELSE 'Not Packed'
      END,
      shipping_status = CASE
        WHEN status IN ('Delivered', 'Closed') THEN 'Delivered'
        WHEN status = 'Partially Delivered' THEN 'Partially Delivered'
        WHEN status = 'Shipped' THEN 'Shipped'
        WHEN status IN ('Packed', 'Ready to Ship') THEN 'Ready to Ship'
        WHEN status = 'Returned' THEN 'Returned'
        ELSE 'Not Shipped'
      END
    `).run();

    // 5. Enterprise WMS & Double-Entry GL Upgrade Backfills
    db.prepare(`INSERT OR IGNORE INTO accounts (code, name, name_ar, type, balance) VALUES ('5020', 'Inventory Shrinkage & Cycle Variance', 'عجز وفروقات الجرد الدوري', 'EXPENSE', 0)`).run();

    db.prepare(`
      UPDATE warehouse_locations
      SET location_type = CASE
        WHEN id = 'LOC-C05' OR LOWER(zone) LIKE '%quarantine%' THEN 'QUARANTINE'
        WHEN id IN ('LOC-C04', 'LOC-P02', 'LOC-D02') OR LOWER(zone) LIKE '%bulk%' OR LOWER(zone) LIKE '%reserve%' THEN 'STORAGE'
        WHEN id = 'LOC-RCV1' THEN 'RECEIVING'
        WHEN id = 'LOC-STG1' THEN 'STAGING'
        ELSE 'PICKING'
      END,
      velocity_class = CASE
        WHEN id IN ('LOC-C01', 'LOC-C02', 'LOC-A01', 'LOC-P01', 'LOC-D01', 'LOC-STG1') THEN 'A'
        WHEN id IN ('LOC-C03', 'LOC-A02', 'LOC-RCV1') THEN 'B'
        ELSE 'C'
      END,
      is_frozen = CASE WHEN is_blocked = 1 THEN 1 ELSE is_frozen END
    `).run();

    db.prepare(`INSERT OR IGNORE INTO warehouse_locations (id, warehouse_id, zone, aisle, rack, shelf, bin, code, max_weight_kg, is_blocked, location_type, velocity_class, is_frozen, max_capacity, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, 1)`)
      .run('LOC-RCV1', 'WH-ANS1', 'Receiving Zone', 'RCV', 'R00', 'S1', 'D01', 'ANS1-RCV-DOCK-01', 5000, 'RECEIVING', 'B', 5000);
    db.prepare(`INSERT OR IGNORE INTO warehouse_locations (id, warehouse_id, zone, aisle, rack, shelf, bin, code, max_weight_kg, is_blocked, location_type, velocity_class, is_frozen, max_capacity, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, 1)`)
      .run('LOC-PKZ1', 'WH-ANS1', 'Picking Zone', 'PKZ', 'P00', 'S1', 'Z01', 'ANS1-PICK-ZONE-01', 4000, 'PICKING_ZONE', 'A', 5000);
    db.prepare(`INSERT OR IGNORE INTO warehouse_locations (id, warehouse_id, zone, aisle, rack, shelf, bin, code, max_weight_kg, is_blocked, location_type, velocity_class, is_frozen, max_capacity, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, 1)`)
      .run('LOC-PAC1', 'WH-ANS1', 'Packing Zone', 'PAC', 'K00', 'S1', 'Z01', 'ANS1-PACK-ZONE-01', 4000, 'PACKING', 'A', 5000);
    db.prepare(`INSERT OR IGNORE INTO warehouse_locations (id, warehouse_id, zone, aisle, rack, shelf, bin, code, max_weight_kg, is_blocked, location_type, velocity_class, is_frozen, max_capacity, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, 1)`)
      .run('LOC-STG1', 'WH-ANS1', 'Shipping Staging', 'STG', 'S00', 'S1', 'D01', 'ANS1-STG-DOCK-01', 4000, 'STAGING', 'A', 5000);

    // Operational zones for WH-ANS2, WH-ANS3, WH-ANS4
    const extraZones: Array<[string, string, string, string, string, string, string, string, string]> = [
      ['LOC-RCV2', 'WH-ANS2', 'Receiving Zone', 'RCV', 'R00', 'S1', 'D01', 'ANS2-RCV-DOCK-01', 'RECEIVING'],
      ['LOC-PAC2', 'WH-ANS2', 'Packing Zone', 'PAC', 'K00', 'S1', 'Z01', 'ANS2-PACK-ZONE-01', 'PACKING'],
      ['LOC-STG2', 'WH-ANS2', 'Shipping Staging', 'STG', 'S00', 'S1', 'D01', 'ANS2-STG-DOCK-01', 'STAGING'],
      ['LOC-RCV3', 'WH-ANS3', 'Receiving Zone', 'RCV', 'R00', 'S1', 'D01', 'ANS3-RCV-DOCK-01', 'RECEIVING'],
      ['LOC-PAC3', 'WH-ANS3', 'Packing Zone', 'PAC', 'K00', 'S1', 'Z01', 'ANS3-PACK-ZONE-01', 'PACKING'],
      ['LOC-STG3', 'WH-ANS3', 'Shipping Staging', 'STG', 'S00', 'S1', 'D01', 'ANS3-STG-DOCK-01', 'STAGING'],
      ['LOC-RCV4', 'WH-ANS4', 'Receiving Zone', 'RCV', 'R00', 'S1', 'D01', 'ANS4-RCV-DOCK-01', 'RECEIVING'],
      ['LOC-PAC4', 'WH-ANS4', 'Packing Zone', 'PAC', 'K00', 'S1', 'Z01', 'ANS4-PACK-ZONE-01', 'PACKING'],
      ['LOC-STG4', 'WH-ANS4', 'Shipping Staging', 'STG', 'S00', 'S1', 'D01', 'ANS4-STG-DOCK-01', 'STAGING'],
    ];
    for (const [id, whId, zone, aisle, rack, shelf, bin, code, locType] of extraZones) {
      db.prepare(`INSERT OR IGNORE INTO warehouse_locations (id, warehouse_id, zone, aisle, rack, shelf, bin, code, max_weight_kg, is_blocked, location_type, velocity_class, is_frozen, max_capacity, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 4000, 0, ?, 'A', 0, 5000, 1)`)
        .run(id, whId, zone, aisle, rack, shelf, bin, code, locType);
    }

    // Backfill location codes on seeded PO-02, RMA-001, TRF-01, SHP-001, SHP-002
    db.prepare(`UPDATE purchase_orders SET container_number = COALESCE(container_number, 'MSCU-4928170'), seal_number = COALESCE(seal_number, 'SL-88342'), inspection_status = CASE WHEN status IN ('Received', 'Fully Received') THEN 'Passed' ELSE inspection_status END, inspected_by = CASE WHEN status IN ('Received', 'Fully Received') THEN COALESCE(inspected_by, received_by) ELSE inspected_by END, inspected_at = CASE WHEN status IN ('Received', 'Fully Received') THEN COALESCE(inspected_at, received_at) ELSE inspected_at END`).run();
    db.prepare(`UPDATE purchase_order_lines SET dest_location_id = COALESCE(dest_location_id, 'LOC-C02'), dest_location_code = COALESCE(dest_location_code, 'ANS1-Z1-A01-R01-S2-B02') WHERE purchase_order_id = 'PO-02'`).run();
    db.prepare(`UPDATE returns SET quarantine_location_id = COALESCE(quarantine_location_id, 'LOC-C05'), quarantine_location_code = COALESCE(quarantine_location_code, 'ANS1-ZQ-Q01-R01-S1-B01') WHERE id = 'RMA-001'`).run();
    db.prepare(`UPDATE transfer_lines SET source_location_id = COALESCE(source_location_id, 'LOC-C01'), source_location_code = COALESCE(source_location_code, 'ANS1-Z1-A01-R01-S1-B01'), dest_location_id = COALESCE(dest_location_id, 'LOC-A01'), dest_location_code = COALESCE(dest_location_code, 'ANS2-Z1-A01-R01-S1-B01') WHERE id = 'TRFL-01'`).run();
    db.prepare(`UPDATE shipping_orders SET staging_location_code = COALESCE(staging_location_code, 'ANS1-STG-DOCK-01') WHERE sales_order_id = 'SO-105'`).run();
    db.prepare(`UPDATE shipping_orders SET staging_location_code = COALESCE(staging_location_code, 'ANS2-STG-DOCK-01') WHERE sales_order_id = 'SO-106'`).run();

    // Seed initial location_movements records if empty
    const movCount = (db.prepare('SELECT COUNT(*) AS cnt FROM location_movements').get() as { cnt: number }).cnt;
    if (movCount === 0) {
      const insMov = db.prepare(`
        INSERT INTO location_movements (
          id, movement_number, product_id, item_code, item_description, barcode, quantity,
          source_warehouse_id, source_warehouse_name, source_location_id, source_location_code,
          dest_warehouse_id, dest_warehouse_name, dest_location_id, dest_location_code,
          movement_type, reference_type, reference_number,
          employee_id, employee_name, supervisor_id, supervisor_name, approval_status,
          movement_date, movement_time, movement_status, comments, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Approved', ?, ?, 'Posted', ?, ?)
      `);
      insMov.run(
        'MOV-SEED-01', 'MOV-2026-0001', 'ITEM-002', 'Item000002', 'Heavy-Duty Cordless Impact Wrench 18V 1000Nm', '6221000000025', 25,
        'WH-ANS1', 'Anshas 1', 'LOC-RCV1', 'ANS1-RCV-DOCK-01',
        'WH-ANS1', 'Anshas 1', 'LOC-C02', 'ANS1-Z1-A01-R01-S2-B02',
        'PUTAWAY', 'GRN', 'GRN-2026-0002',
        'USR-05', 'Tarek Mansour', 'USR-02', 'Eng. Khaled El-Sayed',
        '2026-12-01', '09:00:00', 'Initial GRN putaway from Receiving Dock to Fast-Pick A', '2026-12-01 09:00:00'
      );
      insMov.run(
        'MOV-SEED-02', 'MOV-2026-0002', 'ITEM-005', 'Item000005', 'High-Pressure Hydraulic Hose Assembly 2SC 10m', '6221000000056', 1,
        null, 'Customer Return', null, 'CUSTOMER-RETURN',
        'WH-ANS1', 'Anshas 1', 'LOC-C05', 'ANS1-ZQ-Q01-R01-S1-B01',
        'RETURN_QUARANTINE', 'RMA', 'RMA-2026-0001',
        'USR-08', 'Mona Zaki', 'USR-05', 'Tarek Mansour',
        '2026-12-01', '09:10:00', 'Quarantined damaged hose return pending QA inspection', '2026-12-01 09:10:00'
      );
    }

    // Seed FEFO batches (2 batches per product)
    const batchCount = (db.prepare('SELECT COUNT(*) AS cnt FROM item_batches').get() as { cnt: number }).cnt;
    if (batchCount === 0) {
      const prodIds = db.prepare('SELECT id, code FROM products ORDER BY code').all() as Array<{ id: string; code: string }>;
      const insBatch = db.prepare('INSERT OR IGNORE INTO item_batches (id, product_id, batch_code, expiry_date, manufactured_at) VALUES (?, ?, ?, ?, ?)');
      for (let i = 0; i < prodIds.length; i++) {
        const p = prodIds[i];
        const shortCode = p.code.replace('Item0000', 'B');
        insBatch.run(`BAT-${p.id}-A`, p.id, `${shortCode}-26A`, `2027-0${(i % 6) + 2}-15`, '2026-02-15');
        insBatch.run(`BAT-${p.id}-B`, p.id, `${shortCode}-26B`, `2028-0${(i % 6) + 4}-28`, '2026-09-10');
      }
    }

    // Link existing inventory rows to earliest FEFO batch & ensure secondary overflow bin for ITEM-001
    db.prepare(`UPDATE inventory SET batch_id = 'BAT-' || product_id || '-A' WHERE batch_id IS NULL`).run();
    const altBal = db.prepare("SELECT id FROM inventory WHERE id = 'BAL-ALT-01'").get();
    if (!altBal) {
      db.prepare(`INSERT OR IGNORE INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated, batch_id) VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`)
        .run('BAL-ALT-01', 'ITEM-001', 'WH-ANS1', 'LOC-C04', 45, now, 'BAT-ITEM-001-B');
    }

    // Seed initial Blind Cycle Count tasks if empty
    const ccCount = (db.prepare('SELECT COUNT(*) AS cnt FROM cycle_count_tasks').get() as { cnt: number }).cnt;
    if (ccCount === 0) {
      const insCC = db.prepare(`INSERT INTO cycle_count_tasks (id, task_number, warehouse_id, location_id, product_id, batch_id, book_qty, counted_qty, variance_qty, status, trigger_reason, assigned_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'OPEN', ?, ?, ?)`);
      insCC.run('CC-001', 'CC-2026-0001', 'WH-ANS1', 'LOC-C01', 'ITEM-001', 'BAT-ITEM-001-A', 180, 'Scheduled Fast-Mover Blind Audit', 'Karim Soliman (Anshas 1)', now);
      insCC.run('CC-002', 'CC-2026-0002', 'WH-ANS1', 'LOC-C03', 'ITEM-004', 'BAT-ITEM-004-A', 320, 'PPE High-Velocity Bin Verification', 'Tarek Mansour', now);
    }

    // Seed 3-Way Match Vendor Invoices if empty
    const viCount = (db.prepare('SELECT COUNT(*) AS cnt FROM vendor_invoices').get() as { cnt: number }).cnt;
    if (viCount === 0) {
      const insVI = db.prepare(`INSERT INTO vendor_invoices (id, invoice_number, purchase_order_id, po_number, grn_ref, supplier_id, po_amount, grn_amount, invoice_amount, variance_amount, match_status, created_by, created_at, approved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      insVI.run('VINV-001', 'VINV-2026-0001', 'PO-02', 'PO-2026-0002', 'GRN-2026-0002', 'SUP-002', 95000, 95000, 95000, 0, 'MATCHED', 'Rania Shoukry', '2026-12-01 11:15', 'Rania Shoukry');
      insVI.run('VINV-002', 'VINV-2026-0002', 'PO-01', 'PO-2026-0001', 'GRN-PENDING', 'SUP-001', 178000, 0, 178000, 178000, 'VARIANCE_HOLD', 'Rania Shoukry', '2026-12-02 10:00', null);
    }

    // Seed varied Customer Weekly Holidays & Delivery Schedules if not yet personalized
    const custHolidayConfigured = db
      .prepare("SELECT COUNT(*) AS cnt FROM customers WHERE holiday_notes IS NOT NULL AND holiday_notes != ''")
      .get() as { cnt: number };
    if (custHolidayConfigured.cnt === 0) {
      const holidaySeeds: Array<[string, string, string, string, string, string]> = [
        [
          'CUST-001',
          'Friday',
          JSON.stringify(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Saturday']),
          JSON.stringify(['2026-12-25', '2027-01-01']),
          'Gate closes at 15:00; forklift appointment required for pallets > 500kg',
          'Closed Fridays; annual stocktake Dec 25',
        ],
        [
          'CUST-002',
          'Sunday',
          JSON.stringify(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']),
          JSON.stringify(['2026-12-31']),
          'No heavy trucks after 17:00',
          'Weekly warehouse holiday on Sunday',
        ],
        [
          'CUST-003',
          'Saturday',
          JSON.stringify(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday']),
          JSON.stringify(['2026-12-18']),
          'Dock B receiving only 08:00-14:00',
          'Closed Saturdays; plant maintenance Dec 18',
        ],
        [
          'CUST-004',
          'Thursday',
          JSON.stringify(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Saturday']),
          JSON.stringify([]),
          'Requires stamped delivery permission at security gate',
          'Closed Thursdays & Fridays',
        ],
        [
          'CUST-005',
          'Friday',
          JSON.stringify(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday']),
          JSON.stringify(['2026-12-20']),
          'Call receiving supervisor 1 hour before arrival',
          'Standard Friday holiday; regional shutdown Dec 20',
        ],
      ];
      const updCustHol = db.prepare(
        `UPDATE customers
         SET weekly_holiday = ?, delivery_schedule = ?, special_non_delivery_dates = ?, delivery_restrictions = ?, holiday_notes = ?
         WHERE id = ?`
      );
      for (const [cid, wh, sched, special, restr, hNotes] of holidaySeeds) {
        updCustHol.run(wh, sched, special, restr, hNotes, cid);
      }
    }
  });
}
