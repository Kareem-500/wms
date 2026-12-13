/**
 * APT ERP + WMS — Authenticated REST API Client
 * Keeps Bearer token strictly in JavaScript memory (never localStorage/sessionStorage).
 */

let authToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').replace(/\/api(\/v1)?$/i, '');
}

function isValidHttpUrl(raw: string): boolean {
  return /^https?:\/\/[^/\s]+/i.test(raw.trim());
}

function resolveInitialApiBase(): string {
  if (typeof window !== 'undefined') {
    const paramUrl = new URLSearchParams(window.location.search).get('api');
    if (paramUrl && isValidHttpUrl(paramUrl)) {
      const cleaned = normalizeBaseUrl(paramUrl);
      try {
        window.sessionStorage.setItem('apt_api_base_url', cleaned);
      } catch {
        // ignore storage restrictions
      }
      return cleaned;
    }
    try {
      const stored = window.sessionStorage.getItem('apt_api_base_url');
      if (stored && isValidHttpUrl(stored)) {
        return normalizeBaseUrl(stored);
      }
      if (stored) {
        window.sessionStorage.removeItem('apt_api_base_url');
      }
    } catch {
      // ignore
    }
  }
  const envBase = (import.meta.env?.VITE_API_BASE_URL as string | undefined) || '';
  return isValidHttpUrl(envBase) ? normalizeBaseUrl(envBase) : '';
}

let apiBaseUrl: string = resolveInitialApiBase();
let embeddedMode = false;
let liveServerConfirmed = false;

export function isEmbeddedMode(): boolean {
  return embeddedMode;
}

export function resetEmbeddedMode(): void {
  embeddedMode = false;
  liveServerConfirmed = false;
}

export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

export function setApiBaseUrl(url: string): void {
  const trimmed = url.trim();
  const cleaned = trimmed && isValidHttpUrl(trimmed) ? normalizeBaseUrl(trimmed) : '';
  apiBaseUrl = cleaned;
  embeddedMode = false;
  liveServerConfirmed = false;
  if (typeof window !== 'undefined') {
    try {
      if (cleaned) {
        window.sessionStorage.setItem('apt_api_base_url', cleaned);
      } else {
        window.sessionStorage.removeItem('apt_api_base_url');
      }
    } catch {
      // ignore
    }
  }
}

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setOnUnauthorized(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

export class ApiError extends Error {
  status: number;
  isNetworkError?: boolean;
  constructor(status: number, message: string, isNetworkError = false) {
    super(message);
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

async function runEmbedded<T>(
  path: string,
  method: string,
  headers: Record<string, string>,
  body: unknown,
  suppressUnauthorized?: boolean
): Promise<T> {
  const { dispatchEmbeddedRequest } = await import('../browserBackend/embeddedServer');
  const result = await dispatchEmbeddedRequest(method, path, headers, body);
  if (
    result.status === 401 &&
    !suppressUnauthorized &&
    path !== '/auth/login' &&
    path !== '/auth/bootstrap-admin' &&
    path !== '/auth/logout'
  ) {
    authToken = null;
    if (onUnauthorizedCallback) onUnauthorizedCallback();
  }
  const data = (result.data && typeof result.data === 'object' ? result.data : {}) as Record<string, unknown>;
  if (result.status >= 400) {
    throw new ApiError(result.status, (data.error as string) || `Request failed (${result.status})`);
  }
  return result.data as T;
}

export async function apiRequest<T = unknown>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    idempotencyKey?: string;
    suppressUnauthorized?: boolean;
  } = {}
): Promise<T> {
  const method = options.method || 'GET';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  if (options.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }

  if (embeddedMode && !apiBaseUrl) {
    return runEmbedded<T>(path, method, headers, options.body, options.suppressUnauthorized);
  }

  const endpoint = `${apiBaseUrl}/api/v1${path}`;
  let res: Response | null = null;
  try {
    res = await fetch(endpoint, {
      method,
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    if (!apiBaseUrl && !liveServerConfirmed) {
      embeddedMode = true;
      return runEmbedded<T>(path, method, headers, options.body, options.suppressUnauthorized);
    }
    throw new ApiError(0, 'Network temporarily unavailable. Your session remains active.', true);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!apiBaseUrl && !liveServerConfirmed) {
      embeddedMode = true;
      return runEmbedded<T>(path, method, headers, options.body, options.suppressUnauthorized);
    }
    throw new ApiError(res.status || 502, 'Temporary server error while contacting API.', res.status >= 500);
  }

  liveServerConfirmed = true;

  if (
    res.status === 401 &&
    !options.suppressUnauthorized &&
    path !== '/auth/login' &&
    path !== '/auth/bootstrap-admin' &&
    path !== '/auth/logout'
  ) {
    authToken = null;
    if (onUnauthorizedCallback) onUnauthorizedCallback();
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, (data && (data.error as string)) || `Request failed (${res.status})`);
  }
  return data as T;
}

export function exportRowsToCsv(filename: string, rows: Array<Record<string, unknown>>): void {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escapeCell = (val: unknown) => {
    const s = val === null || val === undefined ? '' : String(val);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escapeCell(r[h])).join(',')),
  ].join('\n');

  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function formatMoney(val: unknown, currency = 'EGP'): string {
  if (val === null || val === undefined) return '—';
  const num = Number(val);
  if (Number.isNaN(num)) return '—';
  return `${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}
