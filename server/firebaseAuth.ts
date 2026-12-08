import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
}

export interface AuthenticatedRequest extends express.Request {
  authUser?: AuthenticatedUser;
}

interface FirebaseClientConfig {
  projectId: string;
  apiKey: string;
}

function loadFirebaseClientConfig(): FirebaseClientConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf-8');
  const parsed = JSON.parse(raw);
  return {
    projectId: String(parsed.projectId || ''),
    apiKey: String(parsed.apiKey || ''),
  };
}

const FIREBASE_CONFIG = loadFirebaseClientConfig();

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

// Short-lived token verification cache keyed by SHA-256 hash of raw token
const verifiedTokenCache = new Map<
  string,
  { user: AuthenticatedUser; cacheExpiresAt: number }
>();

function base64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64');
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`No se pudieron obtener certificados públicos de Google (${res.status})`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;

  cachedCerts = certs;
  certsExpiresAt = now + maxAgeSec * 1000;
  return cachedCerts;
}

async function verifyViaRs256Jwt(idToken: string): Promise<AuthenticatedUser | null> {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlToBuffer(headerB64).toString('utf-8'));
  const payload = JSON.parse(base64UrlToBuffer(payloadB64).toString('utf-8'));

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string') {
    return null;
  }

  let certs = await fetchGooglePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    // Force refresh once in case Google rotated keys
    certsExpiresAt = 0;
    certs = await fetchGooglePublicCerts();
    certPem = certs[header.kid];
  }
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureOk = verifier.verify(certPem, base64UrlToBuffer(sigB64));
  if (!signatureOk) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${FIREBASE_CONFIG.projectId}`;
  if (
    payload?.aud !== FIREBASE_CONFIG.projectId ||
    payload?.iss !== expectedIss ||
    typeof payload?.sub !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.sub) ||
    Number(payload?.exp || 0) <= nowSec ||
    Number(payload?.iat || 0) > nowSec + 300
  ) {
    return null;
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: Boolean(payload.email_verified),
    name: typeof payload.name === 'string' ? payload.name : undefined,
  };
}

async function verifyViaIdentityToolkit(idToken: string): Promise<AuthenticatedUser | null> {
  if (!FIREBASE_CONFIG.apiKey) return null;
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as any;
  const u = Array.isArray(data?.users) ? data.users[0] : null;
  if (!u || typeof u.localId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(u.localId)) {
    return null;
  }
  return {
    uid: u.localId,
    email: typeof u.email === 'string' ? u.email : undefined,
    emailVerified: Boolean(u.emailVerified),
    name: typeof u.displayName === 'string' ? u.displayName : undefined,
  };
}

export async function verifyFirebaseIdToken(idToken: string): Promise<AuthenticatedUser | null> {
  const clean = String(idToken || '').trim();
  if (!clean || clean.length > 8192) return null;

  const tokenHash = crypto.createHash('sha256').update(clean).digest('hex');
  const cached = verifiedTokenCache.get(tokenHash);
  const now = Date.now();
  if (cached && now < cached.cacheExpiresAt) {
    return cached.user;
  }

  let user: AuthenticatedUser | null = null;
  try {
    user = await verifyViaRs256Jwt(clean);
  } catch {
    user = null;
  }

  if (!user) {
    try {
      user = await verifyViaIdentityToolkit(clean);
    } catch {
      user = null;
    }
  }

  if (user) {
    if (verifiedTokenCache.size > 500) {
      verifiedTokenCache.clear();
    }
    verifiedTokenCache.set(tokenHash, {
      user,
      cacheExpiresAt: now + 60_000,
    });
  }

  return user;
}

function extractBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({
      error: 'Acceso bloqueado: inicia sesión con Google OAuth para operar en la terminal.',
    });
  }
  const user = await verifyFirebaseIdToken(token);
  if (!user) {
    return res.status(401).json({
      error: 'Sesión Google inválida o expirada. Inicia sesión nuevamente.',
    });
  }
  req.authUser = user;
  next();
}

export async function attachOptionalAuth(
  req: AuthenticatedRequest,
  _res: express.Response,
  next: express.NextFunction
) {
  const token = extractBearerToken(req);
  if (token) {
    try {
      const user = await verifyFirebaseIdToken(token);
      if (user) {
        req.authUser = user;
      }
    } catch {
      // ignore invalid optional token
    }
  }
  next();
}
