import { describe, expect, it } from 'vitest';
import { apiHeaders, contentSecurityPolicy, securityHeaders } from '../deploy/securityHeaders';
import { CONTENT_SECURITY_POLICY, ROUTE_BOOT_HASH, cloudflareAssetsIgnore, cloudflareHeaders, cloudflareRedirects } from '../deploy/headers';

function directives(policy: string): Map<string, string[]> {
  return new Map(policy.split(';').map((part) => part.trim().split(/\s+/)).map(([name = '', ...values]) => [name, values]));
}

describe('the security headers (D-094, D-187)', () => {
  const csp = directives(contentSecurityPolicy("sha256-abc"));

  it('lets the app do what it does: workers, blobs, WebAssembly, data and blob pictures, IndexedDB', () => {
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(expect.arrayContaining(["'self'", "'wasm-unsafe-eval'", "'sha256-abc'"]));
    expect(csp.get('worker-src')).toEqual(["'self'", 'blob:']);
    expect(csp.get('img-src')).toEqual(["'self'", 'blob:', 'data:']);
    expect(csp.get('media-src')).toEqual(["'self'", 'blob:']);
    expect(csp.get('connect-src')).toEqual(["'self'", 'blob:', 'data:']);
  });

  it('allows Turnstile and nothing else from elsewhere, and no eval', () => {
    expect(csp.get('script-src')).toContain('https://challenges.cloudflare.com');
    expect(csp.get('frame-src')).toEqual(['https://challenges.cloudflare.com']);
    const others = [...csp.values()].flat().filter((value) => value.startsWith('https://') && value !== 'https://challenges.cloudflare.com');
    expect(others).toEqual([]);
    expect(csp.get('script-src')).not.toContain("'unsafe-eval'");
    expect(csp.get('script-src')).not.toContain("'unsafe-inline'");
  });

  it('cannot be framed, and keeps plugins and other bases out', () => {
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
  });

  it('sends HSTS, nosniff, a referrer policy, a permissions policy and DENY', () => {
    const headers = securityHeaders('sha256-abc');
    expect(headers['Strict-Transport-Security']).toMatch(/^max-age=\d{8,}; includeSubDomains$/);
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['Permissions-Policy']).toContain('camera=()');
    // The microphone for voice-overs, from this site only (D-240).
    expect(headers['Permissions-Policy']).toContain('microphone=(self)');
    expect(headers['Permissions-Policy']).not.toContain('microphone=()');
    expect(headers['Permissions-Policy']).not.toMatch(/microphone=\*/);
    expect(headers['X-Frame-Options']).toBe('DENY');
  });

  it('gives the API the strictest policy and no caching', () => {
    const headers = apiHeaders();
    expect(headers['Content-Security-Policy']).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(headers['Cache-Control']).toBe('no-store');
    expect(headers['Strict-Transport-Security']).toBeDefined();
  });

  it('writes the same policy, with the boot script’s real hash, into the build’s _headers', () => {
    expect(CONTENT_SECURITY_POLICY).toContain(`'${ROUTE_BOOT_HASH}'`);
    expect(cloudflareHeaders()).toContain(`Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`);
    expect(cloudflareHeaders()).toContain('Strict-Transport-Security:');
    // The studio is rewritten to /, which Workers' asset layer serves as the page itself.
    expect(cloudflareRedirects()).toContain('/studio / 200');
    expect(cloudflareAssetsIgnore()).toContain('.htaccess');
  });
});
