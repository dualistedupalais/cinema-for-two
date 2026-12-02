function apiBase(): string {
  return (import.meta.env.VITE_API_BASE ?? '').trim();
}

function normalizePath(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

export function apiUrl(path: string): string {
  const base = apiBase();
  if (!base) return normalizePath(path);
  return `${base.replace(/\/+$/, '')}${normalizePath(path)}`;
}

export function wsUrl(path: string): string {
  const base = apiBase();
  const normalized = normalizePath(path);
  const url = base
    ? new URL(`${base.replace(/\/+$/, '')}${normalized}`)
    : new URL(normalized, location.origin);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';
  return url.toString();
}
