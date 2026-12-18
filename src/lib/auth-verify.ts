import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import type { UserRole } from '../types/examnexus.ts';

const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;

// Server-only HMAC signing secret (must be identical across serverless instances)
function resolveServerSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const stableSeed =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (stableSeed) {
    return crypto.createHmac('sha256', stableSeed).update('examnexus-server-session-v1').digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}

const SERVER_SESSION_SECRET = resolveServerSessionSecret();

export interface VerifiedAuthUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  role?: UserRole;
  authMode: 'firebase' | 'server_session';
}

export interface AuthenticatedRequest extends Request {
  user?: VerifiedAuthUser;
}

// ============================================================================
// Secure Server-Side Password Hashing (crypto.scrypt + random salt)
// ============================================================================
export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const expected = Buffer.from(hexHash, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

// ============================================================================
// Signed In-Memory Bearer Session Tokens (HMAC-SHA256)
// ============================================================================
interface ServerSessionPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  iss: 'examnexus-session';
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const json = Buffer.from(padded, 'base64').toString('utf8');
  return JSON.parse(json) as T;
}

export function createServerSessionToken(params: {
  uid: string;
  email: string;
  name: string;
  role: UserRole;
  ttlSeconds?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'EXN' }));
  const payload: ServerSessionPayload = {
    sub: params.uid,
    email: params.email,
    name: params.name,
    role: params.role,
    iss: 'examnexus-session',
    iat: now,
    exp: now + (params.ttlSeconds ?? 8 * 3600),
  };
  const payloadSeg = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', SERVER_SESSION_SECRET).update(`${header}.${payloadSeg}`).digest()
  );
  return `${header}.${payloadSeg}.${sig}`;
}

export function verifyServerSessionToken(token: string): VerifiedAuthUser {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed session token.');
  }
  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; typ?: string }>(headerSeg);
  if (header.alg !== 'HS256' || header.typ !== 'EXN') {
    throw new Error('Unsupported session token header.');
  }

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', SERVER_SESSION_SECRET).update(`${headerSeg}.${payloadSeg}`).digest()
  );
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const actualBuf = Buffer.from(sigSeg, 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw new Error('Invalid session signature.');
  }

  const payload = decodeBase64UrlJson<ServerSessionPayload>(payloadSeg);
  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== 'examnexus-session' || !payload.sub || !payload.exp || payload.exp <= now) {
    throw new Error('Session token expired.');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: true,
    name: payload.name,
    role: payload.role,
    authMode: 'server_session',
  };
}

// ============================================================================
// Firebase RS256 ID Token Verification
// ============================================================================
async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const response = await fetch(CERTS_URL);
  if (!response.ok) {
    throw new Error('Unable to fetch Firebase public signing certificates.');
  }

  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await response.json()) as Record<string, string>;

  certCache = {
    certs,
    expiresAt: now + maxAgeSeconds * 1000,
  };

  return certs;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedAuthUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed token.');
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string; typ?: string }>(headerSeg);

  // Fast-path: ExamNexus server-signed session token
  if (header.alg === 'HS256' && header.typ === 'EXN') {
    return verifyServerSessionToken(idToken);
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadSeg);

  const projectId = firebaseConfig.projectId;
  const nowSeconds = Math.floor(Date.now() / 1000);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Invalid token audience.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Invalid token issuer.');
  }
  if (!payload.sub || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (!payload.exp || payload.exp <= nowSeconds) {
    throw new Error('Token expired.');
  }
  if (!payload.iat || payload.iat > nowSeconds + 300) {
    throw new Error('Invalid token issue time.');
  }

  const certs = await getGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Signing certificate not found.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();

  const signatureBuffer = Buffer.from(sigSeg.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const isValid = verifier.verify(cert, signatureBuffer);
  if (!isValid) {
    throw new Error('Token signature verification failed.');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: Boolean(payload.email_verified),
    name: payload.name,
    authMode: 'firebase',
  };
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }

  try {
    req.user = await verifyFirebaseIdToken(token);
    next();
  } catch (error) {
    console.error('Token verification error:', error);
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

const BOOTSTRAP_ADMIN_EMAIL = 'punithmahi2006@gmail.com';

async function isVerifiedFirestoreAdmin(uid: string, idToken: string): Promise<boolean> {
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/users/${encodeURIComponent(uid)}`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return false;
    const doc = (await res.json()) as {
      fields?: { role?: { stringValue?: string } };
    };
    return doc.fields?.role?.stringValue === 'admin';
  } catch {
    return false;
  }
}

export async function requireAdminAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }

  try {
    const verified = await verifyFirebaseIdToken(token);
    req.user = verified;
    if (!verified.emailVerified) {
      res.status(403).json({ error: 'Verified email required for administrator operations.' });
      return;
    }

    if (verified.authMode === 'server_session') {
      if (verified.role !== 'admin') {
        res.status(403).json({ error: 'Administrator privileges required.' });
        return;
      }
      next();
      return;
    }

    const isBootstrapAdmin =
      Boolean(verified.email) &&
      verified.email!.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
    const isRoleAdmin = isBootstrapAdmin || (await isVerifiedFirestoreAdmin(verified.uid, token));
    if (!isRoleAdmin) {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  } catch (error) {
    console.error('Admin auth verification error:', error);
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}
