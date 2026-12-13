/**
 * APT ERP + WMS — Authentication, User Management, RBAC & Backup Routes
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import { db, DB_PATH, withTransaction } from '../db';
import {
  AuthedRequest,
  checkAuthRateLimit,
  clearSessionCookie,
  createSessionForUser,
  extractSessionToken,
  getAuthSetupState,
  hashPassword,
  hashToken,
  logAudit,
  requireAuth,
  requirePermission,
  setSessionCookie,
  verifyPassword,
} from '../auth';
import { loadUserWithPermissions } from '../rbac';

export const authRouter = Router();

authRouter.get('/auth/status', (_req, res) => {
  res.json(getAuthSetupState());
});

// One-time secure admin claim when process.env.APT_ADMIN_PASSCODE is unset
authRouter.post('/auth/bootstrap-admin', (req, res) => {
  if (!checkAuthRateLimit(req.ip || 'local')) {
    res.status(429).json({ error: 'Too many requests, please wait a minute.' });
    return;
  }

  const state = getAuthSetupState();
  if (!state.requiresAdminSetup) {
    res.status(409).json({ error: 'Admin account is already initialized.' });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters.' });
    return;
  }

  const hashed = hashPassword(password);
  withTransaction(() => {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = 'USR-01'").run(hashed);
    db.prepare("INSERT OR REPLACE INTO system_auth_meta (key, value) VALUES ('admin_claimed', '1')").run();
  });

  const { token, expiresAt } = createSessionForUser('USR-01', req.ip);
  setSessionCookie(req, res, token);
  const user = loadUserWithPermissions('USR-01');
  logAudit(
    { id: 'USR-01', name: 'Dr. Ziad Mostafa', departmentCode: 'Administration', roleName: 'System Administrator' },
    'Security',
    'ADMIN_BOOTSTRAP',
    'User',
    'USR-01',
    'admin@apt-corp.com',
    'Initial System Administrator password claimed and activated.',
    req.ip
  );

  res.json({ token, expiresAt, user });
});

authRouter.post('/auth/login', (req, res) => {
  if (!checkAuthRateLimit(req.ip || 'local')) {
    res.status(429).json({ error: 'Too many login attempts, please wait a minute.' });
    return;
  }

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const userRow = db
    .prepare('SELECT id, email, password_hash, is_active FROM users WHERE LOWER(email) = ?')
    .get(email) as { id: string; email: string; password_hash: string | null; is_active: number } | undefined;

  if (!userRow || userRow.is_active !== 1) {
    res.status(401).json({ error: 'Invalid credentials or inactive account.' });
    return;
  }

  const envAdminPass = (process.env.APT_ADMIN_PASSCODE || '').trim();
  let valid = false;

  // Configured env passcode always works for the primary admin account
  if (userRow.id === 'USR-01' && envAdminPass.length > 0 && password.length === envAdminPass.length) {
    const a = Buffer.from(password);
    const b = Buffer.from(envAdminPass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      valid = true;
    }
  }

  if (!valid && userRow.password_hash) {
    valid = verifyPassword(password, userRow.password_hash);
  }

  if (!valid) {
    if (!userRow.password_hash && userRow.id !== 'USR-01') {
      res.status(401).json({ error: 'Account password not yet configured by System Administrator.' });
      return;
    }
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const { token, expiresAt } = createSessionForUser(userRow.id, req.ip);
  setSessionCookie(req, res, token);
  const user = loadUserWithPermissions(userRow.id);
  logAudit(
    { id: userRow.id, name: user?.name || userRow.email, departmentCode: user?.departmentCode || 'Security', roleName: user?.roleName || 'Auth' },
    'Security',
    'LOGIN_SUCCESS',
    'User',
    userRow.id,
    userRow.email,
    'User authenticated via secure session.',
    req.ip
  );

  res.json({ token, expiresAt, user });
});

authRouter.post('/auth/logout', (req: AuthedRequest, res) => {
  const { rawToken } = extractSessionToken(req);
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    const sess = db.prepare('SELECT user_id FROM sessions WHERE token_hash = ?').get(tokenHash) as { user_id: string } | undefined;
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    if (sess) {
      const user = loadUserWithPermissions(sess.user_id);
      logAudit(user || null, 'Security', 'LOGOUT', 'User', user?.id || sess.user_id, user?.email || sess.user_id, 'Session terminated explicitly by user.', req.ip);
    }
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

authRouter.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (newPassword.length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }

  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string | null } | undefined;
  if (row?.password_hash && !verifyPassword(currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const hashed = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashed, req.user!.id);
  logAudit(req.user!, 'Security', 'CHANGE_PASSWORD', 'User', req.user!.id, req.user!.email, 'Password updated by user.', req.ip);
  res.json({ ok: true });
});

// Admin: Users, Roles, Audit, Settings & Backup
authRouter.get('/admin/users', requireAuth, requirePermission('admin.users'), (_req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.name, u.name_ar, u.email, u.role_id, r.name AS role_name,
              u.department_id, d.code AS department_code, d.name AS department_name,
              u.default_warehouse_id, u.is_active, u.created_at,
              CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END AS has_password
       FROM users u
       JOIN roles r ON r.id = u.role_id
       JOIN departments d ON d.id = u.department_id
       ORDER BY u.id`
    )
    .all();
  res.json({ users });
});

authRouter.get('/admin/roles', requireAuth, requirePermission('admin.users'), (_req, res) => {
  const roles = db
    .prepare(
      `SELECT r.id, r.name, r.description, d.id AS department_id, d.code AS department_code, d.name AS department_name
       FROM roles r JOIN departments d ON d.id = r.department_id ORDER BY r.id`
    )
    .all();
  const permissions = db.prepare('SELECT * FROM permissions ORDER BY module, code').all();
  const rolePermissions = db.prepare('SELECT role_id, permission_code FROM role_permissions').all();
  const departments = db.prepare('SELECT * FROM departments ORDER BY id').all();
  res.json({ roles, permissions, rolePermissions, departments });
});

authRouter.post('/admin/users', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  const { name, nameAr, email, password, roleId, defaultWarehouseId } = req.body || {};
  if (!name || !email || !roleId || !password || String(password).length < 8) {
    res.status(400).json({ error: 'Name, email, role, and password (min 8 chars) are required.' });
    return;
  }

  const role = db.prepare('SELECT id, department_id FROM roles WHERE id = ?').get(roleId) as
    | { id: string; department_id: string }
    | undefined;
  if (!role) {
    res.status(400).json({ error: 'Invalid role ID.' });
    return;
  }

  const id = `USR-${Date.now().toString().slice(-6)}`;
  const hashed = hashPassword(String(password));
  const now = new Date().toISOString();

  const defaultWh = String(defaultWarehouseId || 'WH-ANS1');

  try {
    withTransaction(() => {
      db.prepare(
        `INSERT INTO users (id, name, name_ar, email, password_hash, role_id, department_id, default_warehouse_id, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      ).run(id, String(name).trim(), String(nameAr || name).trim(), String(email).trim().toLowerCase(), hashed, role.id, role.department_id, defaultWh, now);

      const perms = db.prepare('SELECT permission_code FROM role_permissions WHERE role_id = ?').all(role.id) as Array<{ permission_code: string }>;
      const permSet = new Set(perms.map((p) => p.permission_code));
      const allWarehouses = db.prepare('SELECT id FROM warehouses WHERE is_active = 1').all() as Array<{ id: string }>;
      const isGlobalRole = ['ROLE-ADMIN', 'ROLE-GM', 'ROLE-OPS-MGR', 'ROLE-WH-MGR', 'ROLE-PACK-SUP', 'ROLE-SHIP-OFF', 'ROLE-FIN-MGR', 'ROLE-SALES-REP'].includes(role.id);

      const insWh = db.prepare(
        `INSERT OR REPLACE INTO warehouse_users (user_id, warehouse_id, can_view, can_pick, can_pack, can_manage_stock, can_supervise, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const wh of allWarehouses) {
        const isDef = wh.id === defaultWh ? 1 : 0;
        const canOp = isGlobalRole || isDef === 1;
        insWh.run(
          id,
          wh.id,
          canOp ? 1 : 0,
          canOp && permSet.has('picking.execute') ? 1 : 0,
          canOp && permSet.has('packing.execute') ? 1 : 0,
          canOp && permSet.has('warehouse.write') ? 1 : 0,
          canOp && permSet.has('picking.supervise') ? 1 : 0,
          isDef
        );
      }
    });

    logAudit(req.user!, 'Admin', 'CREATE_USER', 'User', id, String(email), `Created user ${name} with role ${roleId}`, req.ip);
    res.status(201).json({ id });
  } catch (err) {
    res.status(409).json({ error: 'Email already exists.' });
  }
});

authRouter.patch('/admin/users/:id/password', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';
  if (newPassword.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters.' });
    return;
  }
  const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(req.params.id) as { id: string; email: string } | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), target.id);
  logAudit(req.user!, 'Admin', 'SET_USER_PASSWORD', 'User', target.id, target.email, `Password configured for ${target.email}`, req.ip);
  res.json({ ok: true });
});

authRouter.patch('/admin/users/:id/role', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  const { roleId, isActive, defaultWarehouseId } = req.body || {};
  const role = db.prepare('SELECT id, department_id FROM roles WHERE id = ?').get(roleId) as
    | { id: string; department_id: string }
    | undefined;
  if (!role) {
    res.status(400).json({ error: 'Invalid role ID.' });
    return;
  }
  db.prepare('UPDATE users SET role_id = ?, department_id = ?, is_active = ?, default_warehouse_id = ? WHERE id = ?').run(
    role.id,
    role.department_id,
    isActive === false ? 0 : 1,
    defaultWarehouseId || 'WH-ANS1',
    req.params.id
  );
  logAudit(req.user!, 'Admin', 'UPDATE_USER_ROLE', 'User', String(req.params.id), String(req.params.id), `Updated role to ${roleId}`, req.ip);
  res.json({ ok: true });
});

// Admin: Warehouse Permissions Matrix (Anshas 1..4)
authRouter.get('/admin/warehouse-permissions', requireAuth, requirePermission('admin.users'), (_req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.name, u.name_ar, u.email, u.role_id, r.name AS role_name, u.default_warehouse_id, u.is_active
       FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.id`
    )
    .all();
  const warehouses = db.prepare('SELECT id, code, name, name_ar FROM warehouses WHERE is_active = 1 ORDER BY code').all();
  const matrix = db.prepare('SELECT * FROM warehouse_users').all();
  res.json({ users, warehouses, matrix });
});

authRouter.put('/admin/warehouse-permissions/:userId', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  const userId = String(req.params.userId);
  const { permissions } = req.body || {};
  if (!Array.isArray(permissions)) {
    res.status(400).json({ error: 'permissions array is required.' });
    return;
  }
  const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(userId) as { id: string; email: string } | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  withTransaction(() => {
    const stmt = db.prepare(
      `INSERT OR REPLACE INTO warehouse_users (user_id, warehouse_id, can_view, can_pick, can_pack, can_manage_stock, can_supervise, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    let defaultWh: string | null = null;
    for (const p of permissions) {
      if (!p.warehouseId) continue;
      if (p.isDefault) defaultWh = String(p.warehouseId);
      stmt.run(
        userId,
        String(p.warehouseId),
        p.canView ? 1 : 0,
        p.canPick ? 1 : 0,
        p.canPack ? 1 : 0,
        p.canManageStock ? 1 : 0,
        p.canSupervise ? 1 : 0,
        p.isDefault ? 1 : 0
      );
    }
    if (defaultWh) {
      db.prepare('UPDATE users SET default_warehouse_id = ? WHERE id = ?').run(defaultWh, userId);
    }
  });

  logAudit(req.user!, 'Admin', 'UPDATE_WAREHOUSE_PERMISSIONS', 'User', userId, target.email, `Updated Anshas warehouse permissions matrix for ${target.email}`, req.ip);
  res.json({ ok: true });
});

// Calendar: Working Days & Holidays Configuration
authRouter.get('/calendar/config', requireAuth, (_req, res) => {
  const workingDays = db.prepare('SELECT * FROM working_day_settings ORDER BY weekday ASC').all();
  const holidays = db.prepare('SELECT * FROM holidays WHERE is_active = 1 ORDER BY holiday_date ASC').all();
  res.json({ workingDays, holidays });
});

authRouter.get('/admin/holidays', requireAuth, (_req, res) => {
  const holidays = db.prepare('SELECT * FROM holidays ORDER BY holiday_date DESC').all();
  const workingDays = db.prepare('SELECT * FROM working_day_settings ORDER BY weekday ASC').all();
  res.json({ holidays, workingDays });
});

authRouter.post('/admin/holidays', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  const { holidayDate, name, nameAr, holidayType } = req.body || {};
  if (!holidayDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(holidayDate)) || !name) {
    res.status(400).json({ error: 'Valid YYYY-MM-DD holidayDate and name are required.' });
    return;
  }
  const id = `HOL-${Date.now()}`;
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  try {
    db.prepare(
      `INSERT INTO holidays (id, holiday_date, name, name_ar, holiday_type, is_active, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(id, String(holidayDate), String(name).trim(), String(nameAr || name).trim(), String(holidayType || 'Public Holiday'), req.user!.name, now);
    logAudit(req.user!, 'Admin', 'ADD_HOLIDAY', 'Holiday', id, String(holidayDate), `Added holiday ${name} on ${holidayDate}`, req.ip);
    res.status(201).json({ id });
  } catch {
    res.status(409).json({ error: 'A holiday already exists for this date.' });
  }
});

authRouter.delete('/admin/holidays/:id', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM holidays WHERE id = ?').run(req.params.id);
  logAudit(req.user!, 'Admin', 'DELETE_HOLIDAY', 'Holiday', String(req.params.id), String(req.params.id), 'Removed holiday entry', req.ip);
  res.json({ ok: true });
});

authRouter.put('/admin/working-days', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  const { days } = req.body || {};
  if (!Array.isArray(days)) {
    res.status(400).json({ error: 'days array is required.' });
    return;
  }
  const stmt = db.prepare('UPDATE working_day_settings SET is_working_day = ? WHERE weekday = ?');
  withTransaction(() => {
    for (const d of days) {
      stmt.run(d.isWorkingDay ? 1 : 0, Number(d.weekday));
    }
  });
  logAudit(req.user!, 'Admin', 'UPDATE_WORKING_DAYS', 'WorkingDays', 'CALENDAR', 'Weekdays', 'Updated official working day calendar', req.ip);
  res.json({ ok: true });
});

// User Table Layout Preferences (Columns + Filters)
authRouter.get('/preferences/table/:tableKey', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT columns_json, filters_json, updated_at FROM user_table_preferences WHERE user_id = ? AND table_key = ?')
    .get(req.user!.id, String(req.params.tableKey)) as
    | { columns_json: string; filters_json: string | null; updated_at: string }
    | undefined;
  if (!row) {
    res.json({ columns: null, filters: null });
    return;
  }
  res.json({
    columns: JSON.parse(row.columns_json),
    filters: row.filters_json ? JSON.parse(row.filters_json) : null,
    updatedAt: row.updated_at,
  });
});

authRouter.put('/preferences/table/:tableKey', requireAuth, (req: AuthedRequest, res) => {
  const { columns, filters } = req.body || {};
  if (!Array.isArray(columns)) {
    res.status(400).json({ error: 'columns array is required.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO user_table_preferences (user_id, table_key, columns_json, filters_json, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(req.user!.id, String(req.params.tableKey), JSON.stringify(columns), filters ? JSON.stringify(filters) : null, now);
  res.json({ ok: true });
});

authRouter.get('/admin/audit-logs', requireAuth, requirePermission('audit.read'), (req, res) => {
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
  const pageSize = Math.min(100, Math.max(1, parseInt(String(req.query.pageSize || '25'), 10)));
  const moduleFilter = String(req.query.module || '');
  const offset = (page - 1) * pageSize;

  const where = moduleFilter ? 'WHERE module = ?' : '';
  const args = moduleFilter ? [moduleFilter] : [];

  const totalRow = db.prepare(`SELECT COUNT(*) AS cnt FROM audit_logs ${where}`).get(...args) as { cnt: number };
  const logs = db
    .prepare(`SELECT * FROM audit_logs ${where} ORDER BY timestamp DESC LIMIT ? OFFSET ?`)
    .all(...args, pageSize, offset);

  res.json({ logs, total: totalRow.cnt, page, pageSize });
});

authRouter.get('/admin/settings', requireAuth, (_req, res) => {
  const rows = db.prepare('SELECT key, value FROM system_settings').all() as Array<{ key: string; value: string }>;
  const settings: Record<string, string> = {};
  for (const r of rows) settings[r.key] = r.value;
  res.json({ settings });
});

authRouter.put('/admin/settings', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  const updates = req.body?.settings;
  if (!updates || typeof updates !== 'object') {
    res.status(400).json({ error: 'Invalid settings payload' });
    return;
  }
  const stmt = db.prepare('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)');
  withTransaction(() => {
    for (const [k, v] of Object.entries(updates)) {
      if (typeof v === 'string' || typeof v === 'number') {
        stmt.run(String(k), String(v));
      }
    }
  });
  logAudit(req.user!, 'Admin', 'UPDATE_SETTINGS', 'SystemSettings', 'SETTINGS', 'SystemSettings', 'Updated system configuration.', req.ip);
  res.json({ ok: true });
});

authRouter.get('/admin/backup', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  // Flush WAL before reading snapshot
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const tables = [
    'departments', 'roles', 'permissions', 'role_permissions', 'system_settings',
    'working_day_settings', 'holidays', 'customers', 'suppliers', 'product_categories', 'products', 'product_barcodes',
    'warehouses', 'warehouse_users', 'warehouse_locations', 'inventory', 'inventory_transactions',
    'inventory_reservations', 'inventory_blocks', 'sales_orders', 'sales_order_lines',
    'order_status_history', 'operations_reviews', 'allocations', 'picking_orders',
    'picking_lines', 'picking_sessions', 'picking_transactions', 'picking_assignment_history',
    'scan_events', 'packing_orders', 'cartons', 'carton_items',
    'shipping_orders', 'shipment_events', 'delivery_confirmations', 'invoices',
    'returns', 'return_lines', 'transfers', 'transfer_lines', 'purchase_orders',
    'purchase_order_lines', 'print_jobs', 'accounts', 'journal_entries', 'journal_entry_lines',
  ];
  const snapshot: Record<string, unknown[]> = {};
  for (const tbl of tables) {
    snapshot[tbl] = db.prepare(`SELECT * FROM ${tbl}`).all();
  }
  const stat = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH) : { size: 0 };
  logAudit(req.user!, 'Admin', 'EXPORT_BACKUP', 'Database', 'SQLITE', 'apt_erp.sqlite', 'Downloaded full database backup snapshot.', req.ip);
  res.json({
    exportedAt: new Date().toISOString(),
    dbSizeBytes: stat.size,
    tables: snapshot,
  });
});

authRouter.post('/admin/restore', requireAuth, requirePermission('admin.users'), (req: AuthedRequest, res) => {
  const tables = req.body?.tables as Record<string, Array<Record<string, unknown>>> | undefined;
  if (!tables || typeof tables !== 'object' || !Array.isArray(tables.sales_orders)) {
    res.status(400).json({ error: 'Valid backup snapshot JSON payload is required.' });
    return;
  }

  // Whitelisted restore of operational tables in topological child-delete -> parent-insert order
  const orderedTables = [
    'departments', 'roles', 'permissions', 'role_permissions', 'system_settings',
    'working_day_settings', 'holidays', 'customers', 'suppliers', 'product_categories', 'products', 'product_barcodes',
    'item_batches', 'warehouses', 'warehouse_users', 'warehouse_locations', 'inventory', 'inventory_transactions',
    'inventory_reservations', 'inventory_blocks', 'cycle_count_tasks', 'sales_orders', 'sales_order_lines',
    'order_status_history', 'operations_reviews', 'allocations', 'picking_orders',
    'picking_lines', 'picking_sessions', 'picking_transactions', 'picking_assignment_history',
    'scan_events', 'packing_orders', 'cartons', 'carton_items',
    'shipping_orders', 'shipment_events', 'delivery_confirmations', 'invoices',
    'returns', 'return_lines', 'transfers', 'transfer_lines', 'purchase_orders',
    'purchase_order_lines', 'vendor_invoices', 'print_jobs', 'accounts', 'journal_entries', 'journal_entry_lines',
  ];

  const restoredCounts: Record<string, number> = {};
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('DROP TRIGGER IF EXISTS trg_immutable_ledger_update');
  db.exec('DROP TRIGGER IF EXISTS trg_immutable_ledger_delete');
  try {
    withTransaction(() => {
      for (let i = orderedTables.length - 1; i >= 0; i--) {
        const tbl = orderedTables[i];
        if (Array.isArray(tables[tbl])) {
          db.prepare(`DELETE FROM ${tbl}`).run();
        }
      }
      for (const tbl of orderedTables) {
        const rows = tables[tbl];
        if (!Array.isArray(rows) || rows.length === 0) {
          restoredCounts[tbl] = 0;
          continue;
        }
        const cols = Object.keys(rows[0]).filter((c) => /^[a-zA-Z0-9_]+$/.test(c));
        const placeholders = cols.map(() => '?').join(', ');
        const stmt = db.prepare(`INSERT INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`);
        for (const r of rows) {
          stmt.run(...cols.map((c) => (r[c] === undefined ? null : (r[c] as string | number | null))));
        }
        restoredCounts[tbl] = rows.length;
      }
    });
  } finally {
    db.exec(`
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
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }

  logAudit(req.user!, 'Admin', 'RESTORE_BACKUP', 'Database', 'SQLITE', 'apt_erp.sqlite', 'Restored database from validated JSON snapshot.', req.ip);
  res.json({ ok: true, restoredCounts });
});

