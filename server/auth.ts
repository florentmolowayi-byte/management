import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';
import { AuthUser, UserRole } from '../src/shared/types.ts';

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  authToken?: string;
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: number): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt
  );
  return rawToken;
}

export function deleteSession(rawToken: string): void {
  const tokenHash = hashSessionToken(rawToken);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function isAdminPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

export function isWorkspaceClaimed(): boolean {
  const row = db
    .prepare(
      `SELECT COUNT(*) as count
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE r.name = 'admin' AND u.password_hash IS NOT NULL`
    )
    .get() as { count: number };
  return row.count > 0;
}

export function verifyConfiguredAdminPasscode(passcode: string): boolean {
  const expected = process.env.ADMIN_PASSCODE?.trim();
  if (!expected) return false;
  const a = Buffer.from(passcode, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getAuthUserById(userId: number): AuthUser | null {
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.phone, u.is_active, r.name as role_name,
              d.id as doctor_id, p.id as patient_id
       FROM users u
       JOIN roles r ON u.role_id = r.id
       LEFT JOIN doctors d ON d.user_id = u.id
       LEFT JOIN patients p ON p.user_id = u.id
       WHERE u.id = ?`
    )
    .get(userId) as
    | {
        id: number;
        email: string;
        full_name: string;
        phone: string | null;
        is_active: number;
        role_name: UserRole;
        doctor_id: number | null;
        patient_id: number | null;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role_name,
    phone: row.phone,
    isActive: row.is_active === 1,
    doctorId: row.doctor_id,
    patientId: row.patient_id,
  };
}

export function logAudit(params: {
  user?: AuthUser | null;
  emailFallback?: string;
  roleFallback?: string;
  action: string;
  resourceType: string;
  resourceId?: string | number | null;
  details: string;
  ipAddress?: string;
}): void {
  try {
    db.prepare(
      `INSERT INTO audit_logs (user_id, user_email, user_role, action, resource_type, resource_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.user?.id ?? null,
      params.user?.email ?? params.emailFallback ?? 'system',
      params.user?.role ?? params.roleFallback ?? 'system',
      params.action,
      params.resourceType,
      params.resourceId !== undefined && params.resourceId !== null ? String(params.resourceId) : null,
      params.details,
      params.ipAddress ?? null
    );
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const tokenHash = hashSessionToken(rawToken);
  const sessionRow = db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { user_id: number; expires_at: string } | undefined;

  if (!sessionRow) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  if (new Date(sessionRow.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  const user = getAuthUserById(sessionRow.user_id);
  if (!user || !user.isActive) {
    res.status(403).json({ error: 'User account is inactive or unavailable.' });
    return;
  }

  req.authUser = user;
  req.authToken = rawToken;
  next();
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      logAudit({
        user: req.authUser,
        action: 'ACCESS_DENIED',
        resourceType: 'route',
        resourceId: req.originalUrl,
        details: `Role ${req.authUser.role} attempted unauthorized access to ${req.method} ${req.originalUrl}`,
        ipAddress: req.ip,
      });
      res.status(403).json({ error: 'Access denied: insufficient role permissions.' });
      return;
    }
    next();
  };
}
