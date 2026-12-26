// Talks to the FastAPI back end. The JWT token is kept in sessionStorage for this browser tab.
const KEY = 'skillmatch-token';
export const getToken = () => { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } };
export const setToken = (t: string) => { try { t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY); } catch { /* ignore */ } };

export class ApiError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s; } }

export async function api(path: string, opts: { method?: string; body?: any; signal?: AbortSignal } = {}) {
  const r = await fetch('/api' + path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });
  let data: any = null;
  try { data = await r.json(); } catch { /* empty */ }
  if (!r.ok) {
    let msg = 'Saving failed. Please try again.';
    if (data?.detail) msg = Array.isArray(data.detail) ? 'Please check the form: ' + data.detail.map((d: any) => d.msg).join('; ') : data.detail;
    throw new ApiError(msg, r.status);
  }
  return data;
}
