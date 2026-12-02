function apiBase(): string {
  return (import.meta.env.VITE_API_BASE ?? '').trim();
}

function normalizePath(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

export function appBase(): string {
  const base = import.meta.env.BASE_URL || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

export function appPath(path: string): string {
  const base = appBase().replace(/\/+$/, '');
  return `${base}${normalizePath(path)}`;
}

export function roomPath(roomId: string, secret: string): string {
  return appPath(`/r/${roomId}.${secret}`);
}

export function stripBase(path: string, base: string): string {
  const trimmedBase = base.replace(/\/+$/, '');
  if (trimmedBase && (path === trimmedBase || path.startsWith(`${trimmedBase}/`))) {
    return path.slice(trimmedBase.length) || '/';
  }
  return path;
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
