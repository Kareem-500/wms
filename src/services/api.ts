/**
 * APT ERP + WMS — Authenticated REST API Client
 * Keeps Bearer token strictly in JavaScript memory (never localStorage/sessionStorage).
 */

let authToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').replace(/\/api(\/v1)?$/i, '');
}

function resolveInitialApiBase(): string {
  if (typeof window !== 'undefined') {
    const paramUrl = new URLSearchParams(window.location.search).get('api');
    if (paramUrl && /^https?:\/\//i.test(paramUrl.trim())) {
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
      if (stored && /^https?:\/\//i.test(stored.trim())) {
        return normalizeBaseUrl(stored);
      }
    } catch {
      // ignore
    }
  }
  const envBase = (import.meta.env?.VITE_API_BASE_URL as string | undefined) || '';
  return envBase ? normalizeBaseUrl(envBase) : '';
}

let apiBaseUrl: string = resolveInitialApiBase();

export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

export function setApiBaseUrl(url: string): void {
  const cleaned = url.trim() ? normalizeBaseUrl(url) : '';
  apiBaseUrl = cleaned;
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
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T = unknown>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const endpoint = `${apiBaseUrl}/api/v1${path}`;
  const res = await fetch(endpoint, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/bootstrap-admin') {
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
