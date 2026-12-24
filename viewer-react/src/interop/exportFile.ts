/**
 * Export the current story to a file the rest of the world can read.
 *
 * KML is the format that matters here: it is what Google Earth, QGIS and every
 * GIS tool will take, and being able to hand someone a `.kml` is what stops
 * Atlas being a closed island. `storyToKml` lives in `@companion-atlas/story`
 * so the server and any agent can produce the same bytes without a browser;
 * this module is only the browser's save-to-disk plumbing.
 */
import { storyToKml, type Story } from '@companion-atlas/story';
import { saveFromShell } from '../native/atlasShell.js';

/** A title as the name of a file: the letters and numbers of any language, and no accents on Latin
 *  ones. Dashes stay, or "May 1–3" would be May 13. */
export function fileStem(title: string | undefined, fallback: string): string {
  const cleaned = (title ?? '')
    .normalize('NFKD')
    .replace(/([a-z])\p{M}+/giu, '$1')
    .normalize('NFC')
    .replace(/[\p{Dash}\s]+/gu, '-')
    .replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+/, '')
    .toLowerCase();
  return [...cleaned].slice(0, 60).join('').replace(/[-.]+$/, '') || fallback;
}

/**
 * Trigger a download of `blob`, or offer it through the phone's save sheet in the native apps,
 * where a download link does nothing.
 *
 * The object URL is revoked a minute later rather than immediately: WebKit asks the
 * app whether to download before it reads the URL, and a download whose URL is gone
 * by then silently does not happen. The memory held until then is nothing next to that.
 */
export function downloadBlob(blob: Blob, fileName: string): void {
  if (saveFromShell(blob, fileName)) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadKml(story: Story): void {
  const kml = storyToKml(story);
  // The registered type. Google Earth and QGIS both sniff the extension too,
  // but a correct type is what makes it open rather than download-and-guess on
  // platforms that respect it.
  const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
  downloadBlob(blob, `${fileStem(story.title, 'atlas-story')}.kml`);
}

export function downloadStoryJson(story: Story): void {
  const blob = new Blob([JSON.stringify(story, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `${fileStem(story.title, 'atlas-story')}.story.json`);
}
