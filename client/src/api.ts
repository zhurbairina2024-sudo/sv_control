// Тонкий клиент HTTP API SV Control.

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function parse(res: Response): Promise<any> {
  const ct = res.headers.get('content-type') || '';
  let data: any = null;
  if (ct.includes('application/json')) {
    data = await res.json().catch(() => null);
  } else {
    data = await res.text().catch(() => '');
  }
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && data.error) || `Ошибка запроса (${res.status})`;
    throw new ApiError(String(msg), res.status);
  }
  return data;
}

export function apiGet<T = any>(path: string): Promise<T> {
  return fetch(path, { headers: { Accept: 'application/json' } }).then(parse);
}

export function apiSend<T = any>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: any): Promise<T> {
  return fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(parse);
}

export function apiUpload<T = any>(path: string, form: FormData): Promise<T> {
  return fetch(path, { method: 'POST', body: form, headers: { Accept: 'application/json' } }).then(parse);
}

export function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

// Базовый путь с периодом и версией данных (обновляется после импортов/настроек).
export function periodPath(path: string, period: string, version = 0, extra: Record<string, string | number | undefined | null> = {}): string {
  return `${path}${buildQuery({ period, _v: version, ...extra })}`;
}
