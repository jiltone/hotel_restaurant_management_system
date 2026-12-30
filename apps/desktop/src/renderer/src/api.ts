import type { ApiRequest } from '../../preload/api';

export class ApiFailure extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

/** Calls the API through the main process. Throws ApiFailure on error. */
export async function api<T>(req: ApiRequest): Promise<T> {
  const res = await window.tev.api<T>(req);
  if (!res.ok) throw new ApiFailure(res.status, res.message, res.details);
  return res.data;
}

export const get = <T,>(path: string, query?: ApiRequest['query']) => api<T>({ method: 'GET', path, query });

/** Mutations get a stable idempotency key per call so the main process can retry safely. */
export const send = <T,>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown) =>
  api<T>({ method, path, body, idempotencyKey: crypto.randomUUID() });

export function errorText(e: unknown): string {
  if (e instanceof ApiFailure) {
    const details = Array.isArray(e.details)
      ? (e.details as { path: string; message: string }[]).map((d) => `${d.path}: ${d.message}`).join('; ')
      : '';
    return details ? `${e.message} — ${details}` : e.message;
  }
  return e instanceof Error ? e.message : String(e);
}
