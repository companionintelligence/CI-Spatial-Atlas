/**
 * The maps, photographs and data in Atlas are licensed on condition of a credit, and much of Atlas
 * works without a connection. So the credits are part of the app, and must match the web pages.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { AboutAtlas } from '../src/ui/AboutAtlas.js';
import { Lightbox } from '../src/ui/Lightbox.js';
import { PHOTO_CREDITS, photoCredit } from '../src/ui/photoCredits.js';

const publicFile = (path: string) => readFileSync(new URL('../public' + path, import.meta.url), 'utf8');
/** What a person reads, without the tags. */
const words = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const items = (html: string) => [...html.matchAll(/<li>(.*?)<\/li>/gs)].map((match) => match[1]!);
const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!);

const about = renderToStaticMarkup(createElement(AboutAtlas, { onClose: () => {} }));

describe('About Atlas', () => {
  it('carries the map credits of the web page', () => {
    const page = publicFile('/map-credits.html');
    const credits = items(about).filter((item) => !item.includes('commons.wikimedia.org'));
    expect(credits.length).toBeGreaterThan(9);
    expect(items(page).map(words)).toEqual(credits.map(words));
    for (const link of credits.flatMap(links)) expect(page).toContain(`href="${link}"`);
  });

  it('names whoever has to be credited for what Atlas shows without an account', () => {
    for (const name of [
      'Sentinel-2 cloudless 2016', 'EOX IT Services GmbH', 'OpenStreetMap', 'NASA EOSDIS', 'Reto Stöckli',
      'Photon', 'Meteostat', 'Wikipedia', 'Manrope', 'CesiumJS',
    ]) expect(words(about)).toContain(name);
  });

  it('keeps its links to the policy, support and the web pages', () => {
    expect(links(about)).toEqual(expect.arrayContaining([
      'https://ci.computer/privacy/companion-atlas', 'https://ci.computer/support/companion-atlas', 'mailto:hello@ci.computer',
      '/map-credits.html', '/stories/credits.html',
    ]));
  });
});

describe('the sample photographs', () => {
  const page = publicFile('/stories/credits.html');

  it('have the same credit in the app and on the web page', () => {
    const figures = [...page.matchAll(/<figure id="([^"]+)">.*?<\/strong>\s*(.*?)\s*<\/figcaption>/gs)];
    expect(PHOTO_CREDITS.map(({ photo }) => photo)).toEqual(figures.map(([, id]) => id));
    for (const [, photo, caption] of figures) {
      const { title, author, licence, href, licenceHref } = PHOTO_CREDITS.find((credit) => credit.photo === photo)!;
      expect(words(caption!)).toBe(`${title} by ${author} · ${licence}`);
      expect(links(caption!)).toEqual(licenceHref ? [href, licenceHref] : [href]);
    }
  });

  it('all have one', () => {
    const files = readdirSync(new URL('../public/stories', import.meta.url)).filter((name) => name.endsWith('.jpg'));
    expect(files.sort()).toEqual(PHOTO_CREDITS.map(({ photo }) => photo + '.jpg').sort());
  });

  it('show it under the enlarged picture, linked to the original', () => {
    const memory = {
      id: 'a', title: 'Ferry Building clock', timeMs: 0, whenDate: '', whenTime: '', tod: 'day', gradient: '',
      media: { kind: 'image', url: '/stories/ferry-building.jpg' },
    } as AtlasMemory;
    const show = (media: AtlasMemory['media']) => renderToStaticMarkup(createElement(Lightbox, { memory: { ...memory, media }, onClose: () => {} }));
    const html = show(memory.media);
    expect(words(html)).toContain('Photo: Daniel Lu (User:dllu), cropped, CC BY-SA 4.0');
    expect(html).toContain(`href="${photoCredit('/stories/ferry-building.jpg')!.href}"`);
    // Somebody's own picture is not ours to credit, whatever its file is called.
    expect(show({ kind: 'image', url: 'https://photos.example.test/stories/arc.jpg' })).not.toContain('Photo:');
  });
});
