import { readFileSync } from 'fs';
import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

let fbAuth;

/**
 * Must be called after dotenv.config() so env vars are available.
 * ES module imports hoist above dotenv.config(), so we can't init at module level.
 */
export function initFirebaseAdmin() {
  if (fbAuth) return;
  const keyFile = process.env.GCP_KEY_FILE;
  const credential = keyFile
    ? cert(JSON.parse(readFileSync(keyFile, 'utf8')))
    : applicationDefault();

  const fbApp = initializeApp({
    credential,
    projectId: process.env.GCP_PROJECT_ID,
  });
  fbAuth = getAuth(fbApp);
}

/**
 * Express middleware that verifies Firebase ID tokens.
 * Accepts token from Authorization header OR ?token= query param (for EventSource SSE).
 * Attaches decoded token to req.user on success.
 */
export async function requireUser(req, res, next) {
  const isLocalDevBypass =
    process.env.ALLOW_DEV_AUTH_BYPASS === 'true' &&
    (req.hostname === 'localhost' || req.hostname === '127.0.0.1') &&
    req.headers['x-dev-auth-bypass'] === '1';

  if (isLocalDevBypass) {
    req.user = {
      uid: 'dev-bypass-user',
      email: 'dev@topotel.local',
      name: 'Dev Bypass',
    };
    return next();
  }

  const authHeader = req.headers.authorization;
  let token;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  } else if (req.query.token) {
    token = req.query.token;
  }

  if (!token) {
    return res.status(401).json({ error: 'Missing or invalid authorization header' });
  }

  try {
    req.user = await fbAuth.verifyIdToken(token);
    next();
  } catch (err) {
    console.error('[auth] token verification failed:', err.code || err.message);
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}
