/**
 * The response headers of the viewer's files: public/_headers for the hosted site, which
 * Cloudflare reads, and docker/viewer-headers.conf for the container image, which nginx reads.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const [everyFile, rest] = read('../public/_headers').split('\n/assets/*\n');
const site = Object.fromEntries([...everyFile.matchAll(/^ {2}([\w-]+): (.+)$/gm)].map(([, name, value]) => [name, value]));
const image = Object.fromEntries(
  [...read('../../docker/viewer-headers.conf').matchAll(/^add_header ([\w-]+) (?:"(.+)"|(\S+)) always;$/gm)].map(
    ([, name, quoted, word]) => [name, quoted ?? word],
  ),
);

describe('response headers', () => {
  it('differ between the site and the image only where the image speaks plain http', () => {
    const { 'Strict-Transport-Security': https, ...rest } = site;
    expect(https).toBeDefined();
    const withoutPlainHttp = (headers: Record<string, string>) =>
      Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, value.replace(/ (?:http|ws):[^ ;]*/g, '')]));
    expect(withoutPlainHttp(image)).toEqual(withoutPlainHttp(rest));
    // A Hub at home reads Memory over http and ws, at any address.
    expect(image['Content-Security-Policy-Report-Only']).toMatch(/connect-src [^;]*\bhttp: [^;]*\bws:(;| )/);
  });

  it('let any site embed a story, and the search in VR listen', () => {
    for (const headers of [site, image]) {
      expect(Object.keys(headers)).not.toContain('X-Frame-Options');
      expect(Object.values(headers).join('; ')).not.toContain('frame-ancestors');
      expect(headers['Permissions-Policy']).not.toContain('microphone');
    }
  });

  it('keep Cloudflare from adding its measurement script to a page', () => {
    // https://developers.cloudflare.com/web-analytics/faq/: it leaves a page with no-transform as it is.
    const unchanged = [...rest!.matchAll(/^(\/\S*)\n  Cache-Control: public, [^\n]*no-transform$/gm)].map(([, path]) => path);
    const inPublic = readdirSync(new URL('../public', import.meta.url), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.html')).map((file) => `/${file.replaceAll('\\', '/').replace(/(index)?\.html$/, '')}`);
    expect(unchanged.sort()).toEqual(['/', '/headset/', ...inPublic].sort());
  });
});
