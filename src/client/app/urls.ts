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

/** Same-origin API path; no external backend host. */
export function apiUrl(path: string): string {
  return normalizePath(path);
}

/** WebSocket URL on the current host (wss: for https:, ws: for http:). */
export function wsUrl(path: string): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${normalizePath(path)}`;
}
