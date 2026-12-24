import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Every rule of a style sheet as `[selector, declarations]`, the ones inside `@media` included. */
function rules(file: string): [string, string][] {
  const css = readFileSync(new URL(`../src/theme/${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) =>
    // A comma inside `:is(…)` separates no selectors.
    selectors.split(/,(?![^()]*\))/).map((selector): [string, string] => [selector.trim(), body]));
}

describe('the five layouts of a guided journey', () => {
  /**
   * A rule for the cards of all layouts at once wins over each layout's own place and look: "Card
   * below" and "Split" ended under a phone's clock, and the words of a full-screen slide in a box.
   */
  it('are placed and colored one by one', () => {
    const all = [...rules('presenter.css'), ...rules('clarity.css')].filter(([selector]) =>
      /\.pr-card$/.test(selector) && !selector.includes('.pr-layout-'));
    expect(all.map(([selector]) => selector)).toContain('.pr-card');
    const wrong = all.filter(([selector, body]) =>
      /(^|[;\s])(inset|top|right|bottom|left)\s*:/.test(body) || (selector !== '.pr-card' && /(^|[;\s])(background|border|border-radius)\s*:/.test(body)));
    expect(wrong).toEqual([]);
  });

  it('keep every card clear of a phone’s clock', () => {
    const phone = rules('presenter.css').filter(([selector, body]) => selector.endsWith('.pr-card') && /inset:/.test(body));
    for (const layout of ['card-left', 'card-right', 'split']) {
      expect(phone.find(([selector]) => selector === `.pr-layout-${layout} .pr-card`)?.[1]).toContain('--atlas-inset-top');
    }
  });
});
