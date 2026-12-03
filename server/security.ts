import type { IncomingMessage, ServerResponse } from 'node:http';

/** Content-Security-Policy (report-only, §14) for a given host. */
export function csp(host: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com",
    'frame-src https://vkvideo.ru https://*.vkvideo.ru https://vk.ru https://*.vk.ru https://vk.com https://www.youtube.com',
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    `connect-src 'self' wss://${host} ws://${host}`,
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** §14: reported, not enforced, for the first 7 days. */
export function secure(request: Request, response: Response): Response {
  const host = new URL(request.url).host;
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy-Report-Only', csp(host));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'autoplay=*, picture-in-picture=*');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Express middleware applying the same security headers. */
export function securityHeaders(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  const host = req.headers.host ?? 'localhost';
  res.setHeader('Content-Security-Policy-Report-Only', csp(host));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'autoplay=*, picture-in-picture=*');
  next();
}

/** §14: same host and scheme plus explicitly allowed origins; localhost is only valid when the target itself is local. */
export function isAllowedOrigin(origin: string, url: URL, allowedOrigins = ''): boolean {
  try {
    const parsed = new URL(origin);
    if (!origin || origin === 'null') return false;
    // Dev: http://localhost ↔ https://localhost with the same port.
    const local = (host: string): boolean =>
      host === 'localhost' || host === '127.0.0.1';
    const sameOrigin =
      parsed.host === url.host &&
      (parsed.protocol === url.protocol ||
        (local(parsed.hostname) && local(url.hostname) && parsed.port === url.port));
    if (sameOrigin) return true;
    return allowedOrigins
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .some((value) => {
        try {
          return new URL(value).origin === parsed.origin;
        } catch {
          return false;
        }
      });
  } catch {
    return false;
  }
}
