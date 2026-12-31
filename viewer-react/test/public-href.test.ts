/**
 * Links made inside a native shell. The page's own address there opens nothing
 * on another device, so a copied link and an embed snippet must not carry it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SharePanel } from '../src/embed/SharePanel.js';
import { InteropPanel, type InteropPanelProps } from '../src/interop/InteropPanel.js';
import { ownPageHref, publicHref } from '../src/native/publicHref.js';

describe('publicHref', () => {
  it.each([
    ['iOS', 'capacitor://localhost/?story=%2Fstories%2Fsample.json'],
    ['Android', 'https://localhost/?story=%2Fstories%2Fsample.json'],
    ['macOS and Linux', 'tauri://localhost/?story=%2Fstories%2Fsample.json'],
    ['Windows', 'http://tauri.localhost/?story=%2Fstories%2Fsample.json'],
  ])('moves the %s shell address to hosted Atlas and keeps the query', (_shell, href) => {
    expect(publicHref(href)).toBe('https://atlas.ci.computer/?story=%2Fstories%2Fsample.json');
  });

  it('copes with a shell address that has no path', () => {
    expect(publicHref('capacitor://localhost')).toBe('https://atlas.ci.computer/');
  });

  it.each([
    'https://atlas.ci.computer/?t=1',
    'https://atlas.example/deck?story=%2Fs.json#a',
    'http://localhost:4174/?t=1',
    'https://localhost:8443/?t=1',
    'not a url',
  ])('leaves %s alone', (href) => {
    expect(publicHref(href)).toBe(href);
  });
});

// The licences ask for these pages to be reachable. In the phone apps a link to the app's own
// address opens nothing (iOS) or replaces the app with the page (Android).
describe('ownPageHref', () => {
  it.each([
    'capacitor://localhost/', 'https://localhost/?t=1', 'tauri://localhost', 'http://tauri.localhost/',
  ])('opens the page from hosted Atlas when the app is at %s', (base) => {
    expect(ownPageHref('/map-credits.html', base)).toBe('https://atlas.ci.computer/map-credits.html');
  });

  it.each(['https://atlas.example/deck?t=1', 'http://localhost:4174/', ''])('stays on this site at "%s"', (base) => {
    expect(ownPageHref('/map-credits.html', base)).toBe('/map-credits.html');
  });
});

describe('the share panel inside a native shell', () => {
  it('puts neither the shell address nor its scheme in the link or the snippet', () => {
    const html = renderToStaticMarkup(createElement(SharePanel, {
      open: true, onClose: () => {}, href: 'capacitor://localhost/?story=%2Fstories%2Fsample.json',
    }));
    expect(html).not.toContain('capacitor:');
    expect(html).not.toContain('localhost');
    expect(html).toContain('https://atlas.ci.computer/?story=%2Fstories%2Fsample.json');
  });
});

describe('the way to the room visits from the import panel', () => {
  const href = (page: string) => {
    vi.stubGlobal('location', new URL(page));
    const html = renderToStaticMarkup(createElement(InteropPanel, { open: true, files: [], story: null } as unknown as InteropPanelProps));
    return /href="([^"]*)"[^>]*>Explore two room visits/.exec(html)![1];
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    'capacitor://localhost/', 'https://localhost/', 'tauri://localhost', 'http://tauri.localhost/',
  ])('opens from hosted Atlas when the app is at %s', (page) => {
    expect(href(page)).toBe('https://atlas.ci.computer/?roomReplay=1');
  });

  it.each(['https://atlas.ci.computer/?t=1', 'http://localhost:4174/'])('stays on this site at %s', (page) => {
    expect(href(page)).toBe('?roomReplay=1');
  });
});
