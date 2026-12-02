import { describe, expect, it } from 'vitest';
import { isAllowedOrigin, secure } from '../src/worker/index';

function makeRequest(url = 'https://cinema.example/r/abc.def'): Request {
  return new Request(url);
}

function csp(response: Response): string {
  return response.headers.get('Content-Security-Policy-Report-Only') ?? '';
}

describe('worker secure() headers', () => {
  it('sets Content-Security-Policy-Report-Only with required directives', () => {
    const response = secure(makeRequest(), new Response('ok'));

    const value = csp(response);
    expect(value).toContain("default-src 'self'");
    expect(value).toContain("script-src 'self' https://www.youtube.com");
    expect(value).toContain('frame-src https://vkvideo.ru https://*.vkvideo.ru https://vk.ru https://*.vk.ru https://vk.com https://www.youtube.com');
    expect(value).toContain("connect-src 'self' wss://cinema.example ws://cinema.example");
    expect(value).toContain("base-uri 'none'");
    expect(value).toContain("frame-ancestors 'none'");
  });

  it('does not set enforcing Content-Security-Policy', () => {
    const response = secure(makeRequest(), new Response('ok'));

    expect(response.headers.get('Content-Security-Policy')).toBeNull();
    expect(response.headers.get('Content-Security-Policy-Report-Only')).not.toBeNull();
  });

  it('sets required security and permissions headers', () => {
    const response = secure(makeRequest(), new Response('ok'));

    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(response.headers.get('Permissions-Policy')).toBe('autoplay=*, picture-in-picture=*');
  });

  it('preserves original response status, statusText, and body', async () => {

    const original = new Response(JSON.stringify({ ok: true }), {
      status: 418,
      statusText: "I'm a teapot",
      headers: { 'Content-Type': 'application/json', 'X-Test': 'kept' },
    });

    const response = secure(makeRequest(), original);

    expect(response.status).toBe(418);
    expect(response.statusText).toBe("I'm a teapot");
    expect(response.headers.get('Content-Type')).toBe('application/json');
    expect(response.headers.get('X-Test')).toBe('kept');
    await expect(response.json()).resolves.toEqual({ ok: true });
  });
});

describe('WebSocket Origin check (§14)', () => {
  it('accepts the same host and scheme', () => {
    expect(isAllowedOrigin('https://cinema.example', new URL('https://cinema.example/ws/r/abc.def'))).toBe(true);
  });

  it('rejects a foreign localhost on a production host', () => {
    expect(isAllowedOrigin('http://localhost:8787', new URL('https://cinema.example/ws/r/abc.def'))).toBe(false);
  });

  it('accepts local dev with an http/https scheme difference on the same port', () => {
    expect(isAllowedOrigin('http://localhost:8787', new URL('https://localhost:8787/ws/r/abc.def'))).toBe(true);
  });

  it('rejects a different port and malformed origins', () => {
    expect(isAllowedOrigin('https://cinema.example:8443', new URL('https://cinema.example/ws/r/abc.def'))).toBe(false);
    expect(isAllowedOrigin('null', new URL('https://cinema.example/ws/r/abc.def'))).toBe(false);
  });

  it('accepts explicitly allowed origins in ALLOWED_ORIGINS', () => {
    expect(
      isAllowedOrigin(
        'https://dualistedupalais.github.io',
        new URL('https://cinema.example/ws/r/abc.def'),
        'https://dualistedupalais.github.io, https://other.example',
      ),
    ).toBe(true);
  });

  it('rejects foreign origins not in ALLOWED_ORIGINS', () => {
    expect(
      isAllowedOrigin(
        'https://evil.example',
        new URL('https://cinema.example/ws/r/abc.def'),
        'https://dualistedupalais.github.io',
      ),
    ).toBe(false);
  });

  it('rejects empty Origin', () => {
    expect(isAllowedOrigin('', new URL('https://cinema.example/ws/r/abc.def'))).toBe(false);
  });

  it('keeps same-origin allowed when ALLOWED_ORIGINS is set', () => {
    expect(
      isAllowedOrigin(
        'https://cinema.example',
        new URL('https://cinema.example/ws/r/abc.def'),
        'https://dualistedupalais.github.io',
      ),
    ).toBe(true);
  });
});
