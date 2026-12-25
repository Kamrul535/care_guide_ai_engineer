import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, hashPassword, verifyPassword } from '../db.ts';

const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const ACCESS_TTL_SEC = 15 * 60;
const REFRESH_TTL_SEC = 7 * 24 * 60 * 60;

export interface AuthUser {
  id: string;
  organization_id: string;
  email: string;
  full_name: string;
  role: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

export function signAccessToken(user: AuthUser): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      org: user.organization_id,
      email: user.email,
      role: user.role,
      iat: now,
      exp: now + ACCESS_TTL_SEC,
    })
  );
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest()
  );
  return `${header}.${payload}.${sig}`;
}

export function verifyAccessToken(token: string): AuthUser | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest()
    );
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(payload)) as {
      sub: string;
      org: string;
      email: string;
      role: string;
      exp: number;
    };
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) return null;
    const userRow = db
      .prepare('SELECT id, organization_id, email, full_name, role FROM users WHERE id = ?')
      .get(decoded.sub) as AuthUser | undefined;
    return userRow ?? null;
  } catch {
    return null;
  }
}

export function issueTokenPair(user: AuthUser): { access: string; refresh: string } {
  const access = signAccessToken(user);
  const refresh = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(refresh).digest('hex');
  const expiresAt = new Date(Date.now() + REFRESH_TTL_SEC * 1000).toISOString();
  db.prepare(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked, created_at)
     VALUES (?, ?, ?, ?, 0, ?)`
  ).run(crypto.randomUUID(), user.id, tokenHash, expiresAt, new Date().toISOString());
  return { access, refresh };
}

export function rotateRefreshToken(refreshToken: string): { access: string; refresh: string; user: AuthUser } | null {
  const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
  const row = db
    .prepare(
      `SELECT rt.id, rt.user_id, rt.expires_at, rt.revoked, u.organization_id, u.email, u.full_name, u.role
       FROM refresh_tokens rt
       JOIN users u ON u.id = rt.user_id
       WHERE rt.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        id: string;
        user_id: string;
        expires_at: string;
        revoked: number;
        organization_id: string;
        email: string;
        full_name: string;
        role: string;
      }
    | undefined;

  if (!row || row.revoked === 1 || new Date(row.expires_at).getTime() < Date.now()) {
    return null;
  }

  db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE id = ?').run(row.id);
  const user: AuthUser = {
    id: row.user_id,
    organization_id: row.organization_id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
  };
  const pair = issueTokenPair(user);
  return { ...pair, user };
}

export function revokeRefreshToken(refreshToken: string): void {
  const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
  db.prepare('UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ?').run(tokenHash);
}

export function authenticateUser(email: string, password: string): AuthUser | null {
  const row = db
    .prepare('SELECT id, organization_id, email, full_name, role, password_hash FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as (AuthUser & { password_hash: string }) | undefined;
  if (!row) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  return {
    id: row.id,
    organization_id: row.organization_id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
  };
}

export function registerOrganizationAndUser(params: {
  email: string;
  password: string;
  full_name: string;
  organization_name: string;
}): AuthUser {
  const now = new Date().toISOString();
  const normalizedEmail = params.email.trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    throw new Error('An account with this email already exists.');
  }

  const slugBase = params.organization_name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'org';
  const slug = `${slugBase}-${crypto.randomBytes(3).toString('hex')}`;
  const orgId = `org-${crypto.randomUUID()}`;
  const userId = `usr-${crypto.randomUUID()}`;

  db.prepare(
    `INSERT INTO organizations (id, name, slug, rounding_tolerance_cents, max_upload_mb, pdf_batch_size, created_at)
     VALUES (?, ?, ?, 2, 50, 20, ?)`
  ).run(orgId, params.organization_name.trim(), slug, now);

  db.prepare(
    `INSERT INTO users (id, organization_id, email, full_name, role, password_hash, created_at)
     VALUES (?, ?, ?, ?, 'admin', ?, ?)`
  ).run(userId, orgId, normalizedEmail, params.full_name.trim(), hashPassword(params.password), now);

  return {
    id: userId,
    organization_id: orgId,
    email: normalizedEmail,
    full_name: params.full_name.trim(),
    role: 'admin',
  };
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ detail: 'Authentication credentials were not provided.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = verifyAccessToken(token);
  if (!user) {
    res.status(401).json({ detail: 'Invalid or expired access token.' });
    return;
  }
  req.user = user;
  next();
}

export function writeAuditLog(params: {
  organization_id: string;
  user_id?: string | null;
  action: string;
  target_type: string;
  target_id: string;
  details?: Record<string, unknown>;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (id, organization_id, user_id, action, target_type, target_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.organization_id,
    params.user_id ?? null,
    params.action,
    params.target_type,
    params.target_id,
    JSON.stringify(params.details ?? {}),
    new Date().toISOString()
  );
}
