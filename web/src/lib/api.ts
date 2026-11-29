import { QueryClient, useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: any) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Portal-Client': '1' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (res.status === 401 && data?.code === 'UNAUTHENTICATED') window.dispatchEvent(new Event('portal:unauthenticated'));
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status, data);
  return data as T;
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: 1 } },
});

export function qs(params: Record<string, any>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function useApi<T = any>(key: any[], path: string | null, opts: Partial<UseQueryOptions<T>> = {}) {
  return useQuery<T>({ queryKey: key, queryFn: () => api<T>(path!), enabled: !!path, ...(opts as any) });
}

/** Mutation that invalidates everything afterwards (simple and always consistent for a local single-user app). */
export function useAction<V = any, R = any>(fn: (v: V) => Promise<R>, opts: { onSuccess?: (r: R, v: V) => void; success?: string | ((r: R) => string) } = {}) {
  const qc = useQueryClient();
  return useMutation<R, ApiError, V>({
    mutationFn: fn,
    onSuccess: (r, v) => {
      qc.invalidateQueries();
      if (opts.success) toast(typeof opts.success === 'function' ? opts.success(r) : opts.success, 'success');
      opts.onSuccess?.(r, v);
    },
    onError: (e) => toast(e.message, 'error'),
  });
}

// ---------------------------------------------------------------- tiny toast bus
type Toast = { id: number; text: string; kind: 'success' | 'error' | 'info' };
let listeners: ((t: Toast[]) => void)[] = [];
let toasts: Toast[] = [];
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const t = { id: Date.now() + Math.random(), text, kind };
  toasts = [...toasts, t];
  listeners.forEach((l) => l(toasts));
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== t.id); listeners.forEach((l) => l(toasts)); }, kind === 'error' ? 7000 : 3500);
}
export function subscribeToasts(l: (t: Toast[]) => void) {
  listeners.push(l);
  return () => { listeners = listeners.filter((x) => x !== l); };
}

// ---------------------------------------------------------------- formatting
export const fmtDate = (d?: string | null) => {
  if (!d) return '—';
  const dt = new Date(d.length === 10 ? d + 'T00:00:00' : d);
  if (isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
export const fmtDateTime = (d?: string | null) => (d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const daysUntil = (d?: string | null) => {
  if (!d) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(d.slice(0, 10) + 'T00:00:00').getTime() - t.getTime()) / 86400000);
};
export const money = (amount?: number | null, cur?: string | null) => {
  if (amount === null || amount === undefined) return '—';
  if (amount === 0) return 'Free';
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'USD', maximumFractionDigits: 0 }).format(amount); } catch { return `${cur ?? ''} ${amount}`; }
};
export const relTime = (d?: string | null) => {
  if (!d) return '—';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < -60) {
    const f = -s;
    if (f < 3600) return `in ${Math.round(f / 60)}m`;
    if (f < 86400) return `in ${Math.round(f / 3600)}h`;
    return `in ${Math.round(f / 86400)}d`;
  }
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(d);
};

export function download(path: string) {
  const a = document.createElement('a');
  a.href = `/api${path}`;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
