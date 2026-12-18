/**
 * ExamNexus AI — Server-Side Supabase PostgREST Adapter
 *
 * Security invariants:
 * - Reads private secrets (SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY) exclusively
 *   from server-side `process.env` — never hardcoded and never exposed to browser bundles.
 * - Normalizes Supabase Dashboard URLs (`https://supabase.com/dashboard/project/<ref>`)
 *   into `https://<ref>.supabase.co` and enforces strict HTTPS `*.supabase.co` / `*.supabase.in`
 *   host allowlisting to prevent SSRF.
 * - Supports both modern opaque Supabase keys (`sb_publishable_*`, `sb_secret_*`) and
 *   legacy JWT keys (`eyJ...`) with accurate PostgREST header handling.
 * - Enforces an explicit table allowlist on all PostgREST operations.
 */

export const ALLOWED_SUPABASE_TABLES = [
  'users',
  'exams',
  'questions',
  'attempts',
  'proctor_logs',
  'study_plans',
  'study_materials',
  'notifications',
  'audit_logs',
] as const;

export type SupabaseTableName = (typeof ALLOWED_SUPABASE_TABLES)[number];

export interface SupabaseConnectionConfig {
  apiUrl: string;
  key: string;
  keyMode: 'secret' | 'publishable' | 'none';
  configured: boolean;
}

const DASHBOARD_URL_PATTERN = /^https:\/\/supabase\.com\/dashboard\/project\/([a-z0-9]{10,40})(?:\/.*)?$/i;
const ALLOWED_SUPABASE_HOST_PATTERN = /^[a-z0-9-]{4,63}\.supabase\.(co|in)$/i;

/**
 * Normalizes a Supabase URL (API URL or Dashboard URL) and validates it against
 * an explicit HTTPS Supabase host allowlist to block SSRF / private-network targets.
 */
export function normalizeSupabaseApiUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  const dashMatch = trimmed.match(DASHBOARD_URL_PATTERN);
  if (dashMatch) {
    return `https://${dashMatch[1].toLowerCase()}.supabase.co`;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'https:') return '';
  if (parsed.username || parsed.password) return '';
  if (!ALLOWED_SUPABASE_HOST_PATTERN.test(parsed.hostname)) return '';

  return `https://${parsed.hostname.toLowerCase()}`;
}

function readServerEnv(name: string): string {
  if (typeof process !== 'undefined' && process.env && process.env[name]) {
    return String(process.env[name]).trim();
  }
  return '';
}

export function getSupabaseConfig(): SupabaseConnectionConfig {
  const apiUrl = normalizeSupabaseApiUrl(readServerEnv('SUPABASE_URL'));
  const secretKey =
    readServerEnv('SUPABASE_SECRET_KEY') || readServerEnv('SUPABASE_SERVICE_ROLE_KEY');
  const publishableKey =
    readServerEnv('SUPABASE_PUBLISHABLE_KEY') || readServerEnv('SUPABASE_ANON_KEY');

  const key = secretKey || publishableKey;
  const keyMode: SupabaseConnectionConfig['keyMode'] = secretKey
    ? 'secret'
    : publishableKey
      ? 'publishable'
      : 'none';

  return {
    apiUrl,
    key,
    keyMode,
    configured: Boolean(apiUrl && key),
  };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig().configured;
}

export function buildSupabaseHeaders(
  apiKey: string,
  options?: { bearerToken?: string; prefer?: string; includeContentType?: boolean }
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: apiKey,
  };

  // Modern opaque keys (`sb_secret_*`, `sb_publishable_*`) are sent in `apikey` only;
  // legacy JWT keys (`eyJ...`) or user JWTs are also sent in `Authorization: Bearer`.
  const authToken = options?.bearerToken || (apiKey.startsWith('eyJ') ? apiKey : '');
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  if (options?.includeContentType !== false) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.prefer) {
    headers.Prefer = options.prefer;
  }
  return headers;
}

function assertAllowedTable(table: string): asserts table is SupabaseTableName {
  if (!(ALLOWED_SUPABASE_TABLES as readonly string[]).includes(table)) {
    throw new Error(`Disallowed Supabase table: ${table}`);
  }
}

async function supabaseRestRequest<T>(
  table: SupabaseTableName,
  options: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    query?: string;
    body?: unknown;
    bearerToken?: string;
    prefer?: string;
  }
): Promise<T> {
  assertAllowedTable(table);
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error(
      'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_PUBLISHABLE_KEY) in Settings > Secrets.'
    );
  }

  const endpoint = `${cfg.apiUrl}/rest/v1/${table}${options.query ? `?${options.query}` : ''}`;
  const headers = buildSupabaseHeaders(cfg.key, {
    bearerToken: options.bearerToken,
    prefer: options.prefer,
    includeContentType: options.body !== undefined,
  });

  const res = await fetch(endpoint, {
    method: options.method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(
      `Supabase ${options.method} /${table} failed (${res.status}): ${errBody.slice(0, 200)}`
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export function supabaseSelect<T>(
  table: SupabaseTableName,
  query = 'select=*',
  bearerToken?: string
): Promise<T[]> {
  return supabaseRestRequest<T[]>(table, { method: 'GET', query, bearerToken });
}

export function supabaseUpsert<T>(
  table: SupabaseTableName,
  rows: Record<string, unknown>[],
  onConflict = 'id'
): Promise<T[]> {
  if (rows.length === 0) return Promise.resolve([]);
  return supabaseRestRequest<T[]>(table, {
    method: 'POST',
    query: `on_conflict=${encodeURIComponent(onConflict)}`,
    body: rows,
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

export async function inspectSupabaseStatus(): Promise<{
  configured: boolean;
  reachable: boolean;
  keyMode: 'secret' | 'publishable' | 'none';
  projectHost: string;
  tablesReady: SupabaseTableName[];
  missingTables: SupabaseTableName[];
  message: string;
}> {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    return {
      configured: false,
      reachable: false,
      keyMode: 'none',
      projectHost: '',
      tablesReady: [],
      missingTables: [...ALLOWED_SUPABASE_TABLES],
      message:
        'Add SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_PUBLISHABLE_KEY) in Settings > Secrets to connect.',
    };
  }

  const projectHost = new URL(cfg.apiUrl).hostname;
  try {
    const rootRes = await fetch(`${cfg.apiUrl}/rest/v1/`, {
      method: 'GET',
      headers: buildSupabaseHeaders(cfg.key, { includeContentType: false }),
    });

    if (rootRes.status === 401 || rootRes.status === 403) {
      return {
        configured: true,
        reachable: false,
        keyMode: cfg.keyMode,
        projectHost,
        tablesReady: [],
        missingTables: [...ALLOWED_SUPABASE_TABLES],
        message: 'Supabase rejected the configured API key. Verify SUPABASE_SECRET_KEY / SUPABASE_PUBLISHABLE_KEY in Settings > Secrets.',
      };
    }

    const checks = await Promise.all(
      ALLOWED_SUPABASE_TABLES.map(async (table) => {
        try {
          const r = await fetch(`${cfg.apiUrl}/rest/v1/${table}?select=*&limit=0`, {
            method: 'GET',
            headers: buildSupabaseHeaders(cfg.key, { includeContentType: false }),
          });
          return { table, ok: r.ok };
        } catch {
          return { table, ok: false };
        }
      })
    );

    const tablesReady = checks.filter((c) => c.ok).map((c) => c.table);
    const missingTables = checks.filter((c) => !c.ok).map((c) => c.table);

    return {
      configured: true,
      reachable: true,
      keyMode: cfg.keyMode,
      projectHost,
      tablesReady,
      missingTables,
      message:
        missingTables.length === 0
          ? `Connected to ${projectHost} — all ${tablesReady.length} ExamNexus tables verified.`
          : `Connected to ${projectHost}, but ${missingTables.length} table(s) need migration. Run supabase/migrations/001_examnexus_schema.sql in your Supabase SQL Editor.`,
    };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      keyMode: cfg.keyMode,
      projectHost,
      tablesReady: [],
      missingTables: [...ALLOWED_SUPABASE_TABLES],
      message: err instanceof Error ? err.message : 'Unable to reach Supabase PostgREST endpoint.',
    };
  }
}
