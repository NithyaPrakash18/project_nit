const TOKEN_KEY = 'cauvery_auth_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  payload: any;
  constructor(message: string, status: number, payload?: any) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    let payload: any = null;
    try {
      payload = await res.json();
    } catch {
      payload = { error: res.statusText };
    }
    const msg =
      typeof payload?.error === 'string'
        ? payload.error
        : JSON.stringify(payload?.error || res.statusText);
    throw new ApiError(msg, res.status, payload);
  }
  return (await res.json()) as T;
}

export function formatInr(paisa: number): string {
  const neg = paisa < 0;
  const val = (Math.abs(paisa) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${neg ? '-' : ''}₹${val}`;
}

export function formatQtyFromMilli(
  qtyMilli: number,
  unitFamily: 'mass' | 'volume' | 'count',
  defaultUnit: string
): string {
  const div = unitFamily === 'count' ? 1000 : 1000000;
  const v = qtyMilli / div;
  const numStr = Number.isInteger(v) ? String(v) : Number(v.toFixed(3)).toString();
  return `${numStr} ${defaultUnit}`;
}

export function getAuthDownloadUrl(path: string): string {
  const token = getStoredToken();
  const sep = path.includes('?') ? '&' : '?';
  return token ? `${path}${sep}token=${encodeURIComponent(token)}` : path;
}
