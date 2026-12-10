import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

// ─── Runtime Storage Outside OneDrive ───────────────────────────────────────

export const APP_RUNTIME_DIR = path.join(
  process.env.LOCALAPPDATA || os.tmpdir(),
  'AITestOrchestrator'
);
export const DATA_DIR = path.join(APP_RUNTIME_DIR, 'data');
export const SCREENSHOTS_DIR = path.join(APP_RUNTIME_DIR, 'screenshots');
export const AUTOMATION_UPLOADS_DIR = path.join(APP_RUNTIME_DIR, 'uploads', 'automation');

export const SESSION_FILE = path.join(DATA_DIR, 'playwright_session.json');
export const RAG_STORE_FILE = path.join(DATA_DIR, 'rag_store.json');
const SECRETS_FILE = path.join(DATA_DIR, 'secrets.enc.json');
const KEY_FILE = path.join(DATA_DIR, '.vault.key');

const MAX_ARTIFACT_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_SCREENSHOTS = 100;

export const ALLOWED_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173'
]);

// Per-process random session token (rotates on every backend restart)
export const SESSION_TOKEN = crypto.randomBytes(32).toString('hex');

export function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return false;
  return ALLOWED_ORIGINS.has(origin.trim().replace(/\/+$/, ''));
}

export function isValidSessionToken(provided?: string): boolean {
  if (!provided || typeof provided !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(SESSION_TOKEN);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function ensureDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
}

/** Purge stale runtime files (screenshots / uploads) older than 24h and enforce count cap */
export function cleanupRuntimeArtifacts() {
  const now = Date.now();

  for (const dir of [SCREENSHOTS_DIR, AUTOMATION_UPLOADS_DIR]) {
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = fs
        .readdirSync(dir)
        .map(name => {
          const full = path.join(dir, name);
          try {
            const stat = fs.statSync(full);
            return stat.isFile() ? { name, full, mtimeMs: stat.mtimeMs } : null;
          } catch {
            return null;
          }
        })
        .filter((e): e is { name: string; full: string; mtimeMs: number } => Boolean(e))
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      entries.forEach((entry, idx) => {
        const isExpired = now - entry.mtimeMs > MAX_ARTIFACT_AGE_MS;
        const exceedsCap = dir === SCREENSHOTS_DIR && idx >= MAX_SCREENSHOTS;
        if (isExpired || exceedsCap) {
          try {
            fs.unlinkSync(entry.full);
          } catch {
            // ignore cleanup errors
          }
        }
      });
    } catch {
      // ignore directory errors
    }
  }
}

/** Initialize local non-synced storage, migrate existing RAG store, and remove old OneDrive session file */
export function initRuntimeStorage() {
  ensureDir(DATA_DIR);
  ensureDir(SCREENSHOTS_DIR);
  ensureDir(AUTOMATION_UPLOADS_DIR);

  // One-time migration of existing RAG store from project directory to LOCALAPPDATA
  const legacyRagFile = path.join(process.cwd(), 'data', 'rag_store.json');
  if (!fs.existsSync(RAG_STORE_FILE) && fs.existsSync(legacyRagFile)) {
    try {
      fs.copyFileSync(legacyRagFile, RAG_STORE_FILE);
      console.log('[Security] Migrated RAG knowledge base out of OneDrive to local AppData.');
    } catch (e) {
      console.warn('[Security] Could not migrate legacy rag_store.json:', e);
    }
  }

  // Delete legacy OneDrive Playwright session cookies if present
  const legacySessionFile = path.join(process.cwd(), 'data', 'playwright_session.json');
  if (fs.existsSync(legacySessionFile)) {
    try {
      fs.unlinkSync(legacySessionFile);
      console.log('[Security] Removed legacy plaintext playwright_session.json from workspace.');
    } catch {
      // ignore
    }
  }

  cleanupRuntimeArtifacts();
}

// ─── Encrypted Backend Secret Vault (AES-256-GCM) ───────────────────────────

export interface StoredSecrets {
  groqKey?: string;
  copilotKey?: string;
  copilotEndpoint?: string;
  openaiKey?: string;
  anthropicKey?: string;
  jiraUrl?: string;
  jiraProjectKey?: string;
  jiraUsername?: string;
  jiraToken?: string;
  adoOrgUrl?: string;
  adoProject?: string;
  adoPat?: string;
}

function getVaultKey(): Buffer {
  ensureDir(DATA_DIR);
  let seed: Buffer;
  if (fs.existsSync(KEY_FILE)) {
    seed = fs.readFileSync(KEY_FILE);
  } else {
    seed = crypto.randomBytes(32);
    fs.writeFileSync(KEY_FILE, seed, { mode: 0o600 });
  }
  const salt = `${os.hostname()}:${os.userInfo().username}:AITestOrchestrator-v1`;
  return crypto.scryptSync(seed, salt, 32);
}

export function getStoredSecrets(): StoredSecrets {
  try {
    if (!fs.existsSync(SECRETS_FILE)) return {};
    const payload = JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8'));
    if (!payload?.iv || !payload?.tag || !payload?.data) return {};
    const key = getVaultKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(payload.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(payload.data, 'base64')),
      decipher.final()
    ]);
    return JSON.parse(decrypted.toString('utf8')) || {};
  } catch (err) {
    console.warn('[Security] Failed to decrypt secrets vault; returning empty config.');
    return {};
  }
}

export function saveStoredSecrets(updates: Partial<Record<keyof StoredSecrets, string | null>>): StoredSecrets {
  ensureDir(DATA_DIR);
  const current = getStoredSecrets();
  const next: StoredSecrets = { ...current };

  const allowedKeys: Array<keyof StoredSecrets> = [
    'groqKey',
    'copilotKey',
    'copilotEndpoint',
    'openaiKey',
    'anthropicKey',
    'jiraUrl',
    'jiraProjectKey',
    'jiraUsername',
    'jiraToken',
    'adoOrgUrl',
    'adoProject',
    'adoPat'
  ];

  for (const k of allowedKeys) {
    if (updates[k] === undefined) continue;
    if (updates[k] === null || updates[k] === '') {
      delete next[k];
    } else if (typeof updates[k] === 'string') {
      next[k] = updates[k]!.trim();
    }
  }

  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(next), 'utf8'),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();

  fs.writeFileSync(
    SECRETS_FILE,
    JSON.stringify({
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64')
    }),
    { encoding: 'utf8', mode: 0o600 }
  );

  return next;
}

export function maskSecret(value?: string): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

/** Safe status payload for frontend UI — NEVER returns raw API keys, PATs, or tokens */
export function getPublicSecretStatus() {
  const s = getStoredSecrets();
  return {
    groqKeyConfigured: Boolean(s.groqKey),
    groqKeyHint: maskSecret(s.groqKey),
    copilotKeyConfigured: Boolean(s.copilotKey),
    copilotKeyHint: maskSecret(s.copilotKey),
    copilotEndpoint: s.copilotEndpoint || 'https://models.inference.ai.azure.com',
    openaiKeyConfigured: Boolean(s.openaiKey),
    openaiKeyHint: maskSecret(s.openaiKey),
    anthropicKeyConfigured: Boolean(s.anthropicKey),
    anthropicKeyHint: maskSecret(s.anthropicKey),
    jiraUrl: s.jiraUrl || '',
    jiraProjectKey: s.jiraProjectKey || '',
    jiraUsername: s.jiraUsername || '',
    jiraTokenConfigured: Boolean(s.jiraToken),
    jiraTokenHint: maskSecret(s.jiraToken),
    adoOrgUrl: s.adoOrgUrl || '',
    adoProject: s.adoProject || '',
    adoPatConfigured: Boolean(s.adoPat),
    adoPatHint: maskSecret(s.adoPat)
  };
}

/** Resolve an API key from request override or backend encrypted vault */
export function resolveProviderKey(provider: string, overrideKey?: string): string {
  if (overrideKey && overrideKey.trim()) return overrideKey.trim();
  const s = getStoredSecrets();
  switch (provider) {
    case 'groq':
      return s.groqKey || '';
    case 'copilot':
      return s.copilotKey || '';
    case 'openai':
      return s.openaiKey || '';
    case 'anthropic':
      return s.anthropicKey || '';
    default:
      return '';
  }
}

// ─── Outbound URL Allowlists & SSRF Protection ──────────────────────────────

export function isPrivateOrMetadataHost(hostname: string): boolean {
  const h = (hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '::1' ||
    h === '0.0.0.0' ||
    h === 'metadata.google.internal' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (/^(fc|fd|fe80)/i.test(h)) return true;
  return false;
}

export function validateJiraUrl(rawUrl: string, configuredJiraUrl?: string): string {
  let clean = (rawUrl || '').trim();
  if (!clean) throw new Error('Jira URL is required.');
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
    clean = 'https://' + clean;
  }
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error('Invalid Jira URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Jira URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrMetadataHost(host)) {
    throw new Error('Blocked unsafe Jira host (private/local/metadata addresses are not allowed).');
  }

  let configuredHost = '';
  if (configuredJiraUrl) {
    try {
      const cfgClean = configuredJiraUrl.startsWith('http') ? configuredJiraUrl : `https://${configuredJiraUrl}`;
      configuredHost = new URL(cfgClean).hostname.toLowerCase();
    } catch {
      configuredHost = '';
    }
  }

  const isAtlassianCloud = host.endsWith('.atlassian.net');
  const matchesConfigured = Boolean(configuredHost && host === configuredHost);
  if (!isAtlassianCloud && !matchesConfigured) {
    throw new Error(
      `Untrusted Jira host "${host}". Only *.atlassian.net or your configured Jira Base URL in Settings is allowed.`
    );
  }

  return `${parsed.protocol}//${parsed.host}`;
}

export function validateAdoUrl(rawUrl: string): string {
  const clean = (rawUrl || '').trim();
  if (!clean) throw new Error('Azure DevOps URL is required.');
  let parsed: URL;
  try {
    parsed = new URL(clean.startsWith('http') ? clean : `https://${clean}`);
  } catch {
    throw new Error('Invalid Azure DevOps URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Azure DevOps URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrMetadataHost(host)) {
    throw new Error('Blocked unsafe Azure DevOps host.');
  }
  if (host !== 'dev.azure.com' && !host.endsWith('.visualstudio.com')) {
    throw new Error(`Untrusted Azure DevOps host "${host}". Only dev.azure.com and *.visualstudio.com are allowed.`);
  }
  return parsed.toString();
}

export function validateCopilotEndpoint(rawEndpoint?: string): string {
  const clean = (rawEndpoint || '').trim().replace(/\/+$/, '') || 'https://models.inference.ai.azure.com';
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error('Invalid Copilot / AI endpoint URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('AI endpoint must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrMetadataHost(host)) {
    throw new Error('Blocked unsafe AI endpoint host.');
  }
  const trusted =
    host === 'models.inference.ai.azure.com' ||
    host === 'api.githubcopilot.com' ||
    host === 'api.openai.com' ||
    host === 'api.groq.com' ||
    host === 'api.anthropic.com' ||
    host.endsWith('.openai.azure.com') ||
    host.endsWith('.services.ai.azure.com') ||
    host.endsWith('.inference.ai.azure.com');

  if (!trusted) {
    throw new Error(
      `Untrusted AI endpoint host "${host}". Allowed hosts: models.inference.ai.azure.com, *.openai.azure.com, *.services.ai.azure.com, api.githubcopilot.com.`
    );
  }
  return clean;
}

export function validatePlaywrightTargetUrl(rawUrl: string): string {
  let clean = (rawUrl || '').trim();
  if (!clean) {
    throw new Error('Target App URL is required before running automated tests.');
  }
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clean)) {
      throw new Error('Blocked unsupported URL protocol. Only http:// and https:// URLs are allowed.');
    }
    clean = 'https://' + clean;
  }
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error('Invalid Target App URL format.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Blocked unsupported URL protocol. Only http:// and https:// URLs are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (/^169\.254\./.test(host) || host === 'metadata.google.internal') {
    throw new Error('Blocked access to cloud metadata endpoint.');
  }
  return parsed.toString();
}

// ─── File & Log Sanitization ────────────────────────────────────────────────

const BLOCKED_ATTACHMENT_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.js', '.jse',
  '.msi', '.msp', '.dll', '.scr', '.com', '.pif', '.hta', '.jar', '.sh', '.reg'
]);

export function isSafeAttachmentExtension(fileName: string): boolean {
  const ext = path.extname(fileName || '').toLowerCase();
  return !BLOCKED_ATTACHMENT_EXTENSIONS.has(ext);
}

/** Resolve an uploaded attachment strictly inside AUTOMATION_UPLOADS_DIR (prevents arbitrary host file read) */
export function resolveSafeAttachmentPath(uploadIdOrPath: string): string {
  if (!uploadIdOrPath || typeof uploadIdOrPath !== 'string') {
    throw new Error('Attachment file is required. Please upload a file in Test Data.');
  }
  const baseName = path.basename(uploadIdOrPath.trim());
  if (!baseName || baseName === '.' || baseName === '..' || baseName.includes('/') || baseName.includes('\\')) {
    throw new Error('Invalid attachment reference.');
  }
  const rootDir = path.resolve(AUTOMATION_UPLOADS_DIR);
  const resolved = path.resolve(rootDir, baseName);
  if (!resolved.startsWith(rootDir + path.sep)) {
    throw new Error('Blocked attachment path outside allowed uploads directory.');
  }
  if (!fs.existsSync(resolved)) {
    throw new Error('Uploaded attachment not found or expired. Please re-upload the file in Test Data.');
  }
  return resolved;
}

export function sanitizeFileId(id: string): string {
  const clean = String(id || 'TC').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  return clean || 'TC';
}

export function sanitizeUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return (rawUrl || '').split('?')[0].slice(0, 120);
  }
}
