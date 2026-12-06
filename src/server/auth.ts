/**
 * APT ERP + WMS — Server-Side Authentication, Password Hashing & Audit Trail
 * Uses scrypt password hashing, SHA-256 Bearer session tokens,
 * rate limiting on auth attempts, and first-run admin bootstrap.
 */

import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db';
import { AuthUser, hasPermission, loadUserWithPermissions } from './rbac';

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

const SESSION_TTL_HOURS = 12;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function createSessionForUser(userId: string, ipAddress?: string): { token: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_HOURS * 3600 * 1000);

  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, ip_address) VALUES (?, ?, ?, ?, ?)')
    .run(tokenHash, userId, expires.toISOString(), now.toISOString(), ipAddress || '127.0.0.1');

  return { token: rawToken, expiresAt: expires.toISOString() };
}

export function getAuthSetupState(): {
  requiresAdminSetup: boolean;
  envPasscodeConfigured: boolean;
} {
  const envPass = (process.env.APT_ADMIN_PASSCODE || '').trim();
  if (envPass.length > 0) {
    return { requiresAdminSetup: false, envPasscodeConfigured: true };
  }
  const claimed = db.prepare("SELECT value FROM system_auth_meta WHERE key = 'admin_claimed'").get() as
    | { value: string }
    | undefined;
  const adminRow = db.prepare("SELECT password_hash FROM users WHERE id = 'USR-01'").get() as
    | { password_hash: string | null }
    | undefined;

  const isClaimed = claimed?.value === '1' && Boolean(adminRow?.password_hash);
  return { requiresAdminSetup: !isClaimed, envPasscodeConfigured: false };
}

// Simple in-memory rate limiter for auth endpoints
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function checkAuthRateLimit(ip: string): boolean {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || rec.resetAt < now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= 25) return false;
  rec.count += 1;
  return true;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    res.status(401).json({ error: 'Invalid bearer token' });
    return;
  }

  const tokenHash = hashToken(rawToken);
  const sess = db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

  if (!sess || new Date(sess.expires_at).getTime() < Date.now()) {
    if (sess) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }

  const user = loadUserWithPermissions(sess.user_id);
  if (!user) {
    res.status(401).json({ error: 'Account inactive or not found' });
    return;
  }

  req.user = user;
  req.sessionTokenHash = tokenHash;
  next();
}

export function requirePermission(permCode: string) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasPermission(req.user, permCode)) {
      logAudit(
        req.user,
        'Security',
        'ACCESS_DENIED',
        'Permission',
        permCode,
        permCode,
        `User ${req.user.email} (${req.user.roleName}) attempted unauthorized action requiring ${permCode}`,
        req.ip
      );
      res.status(403).json({ error: `Access Denied: Missing permission ${permCode}` });
      return;
    }
    next();
  };
}

export function logAudit(
  user: AuthUser | { id: string; name: string; departmentCode: string; roleName: string } | null,
  module: string,
  action: string,
  entityType: string,
  entityId: string,
  entityRef: string,
  details: string,
  ipAddress?: string
): void {
  const id = `AUD-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const ts = new Date().toISOString().replace('T', ' ').substring(0, 19);
  db.prepare(
    `INSERT INTO audit_logs (id, timestamp, module, action, entity_type, entity_id, entity_ref, user_id, user_name, department, role, details, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    ts,
    module,
    action,
    entityType,
    entityId,
    entityRef,
    user?.id || 'SYSTEM',
    user?.name || 'System',
    user?.departmentCode || 'System',
    user?.roleName || 'System',
    details,
    ipAddress || '127.0.0.1'
  );
}
