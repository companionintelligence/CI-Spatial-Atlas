/**
 * The script policy of the built page (scripts/content-security-policy.mjs).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTENT_SECURITY_POLICY, contentSecurityPolicy } from '../scripts/content-security-policy.mjs';

const tags = () => {
  const hook = contentSecurityPolicy().transformIndexHtml as unknown as { handler: () => { attrs: Record<string, string>; injectTo: string }[] };
  return hook.handler();
};

describe('the built page', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('runs no inline script and no script from another host', () => {
    const scripts = CONTENT_SECURITY_POLICY.split('; ').find((d) => d.startsWith('script-src '))!;
    expect(scripts).not.toMatch(/unsafe-inline|unsafe-hashes|https?:|data:|\*/);
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
  });

  it('carries the policy ahead of everything else, and only in a build', () => {
    vi.stubEnv('TAURI_ENV_PLATFORM', '');
    expect(contentSecurityPolicy().apply).toBe('build');
    expect(tags()).toMatchObject([{ injectTo: 'head-prepend', attrs: { content: CONTENT_SECURITY_POLICY } }]);
  });

  it('leaves the desktop build to the shell\'s own policy, which is no looser about scripts', async () => {
    vi.stubEnv('TAURI_ENV_PLATFORM', 'linux');
    expect(tags()).toEqual([]);
    const { readFileSync } = await import('node:fs');
    const shell = JSON.parse(readFileSync(new URL('../desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
    const scripts = String(shell.app.security.csp).split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src '))!;
    expect(scripts).not.toMatch(/unsafe-inline|https?:|data:|\*/);
  });
});
