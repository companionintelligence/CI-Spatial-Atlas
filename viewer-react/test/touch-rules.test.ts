import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byTouch, PHONE, TOUCH } from '../src/ui/touch.js';

const src = fileURLToPath(new URL('../src/', import.meta.url));

describe('a touch screen', () => {
  afterEach(() => vi.unstubAllGlobals());

  // An Android phone whose screen also takes a pen: "fine" and nothing else, but nothing can hover.
  const PEN = ['(hover: none)', '(pointer: fine)', '(max-width: 760px)'];
  const LAPTOP = ['(hover: hover)', '(pointer: fine)'];
  const device = (facts: string[]) => (query: string) => ({
    matches: query.split(', ').some((part) => part.split(' and ').every((fact) => facts.includes(fact))),
  });

  it.each([
    ['an ordinary phone', ['(hover: none)', '(pointer: coarse)', '(max-width: 760px)'], true],
    ['a phone that also takes a pen', PEN, true],
    ['a laptop', LAPTOP, false],
  ])('is found on %s', (_, facts, touch) => {
    vi.stubGlobal('matchMedia', device(facts));
    expect(byTouch()).toBe(touch);
    expect(matchMedia(PHONE).matches).toBe(touch);
  });

  it('is asked for in the same way by every stylesheet', () => {
    const queries = globSync('**/*.css', { cwd: src }).flatMap((name) =>
      [...readFileSync(src + name, 'utf8').matchAll(/@media ([^{]*pointer: coarse[^{]*)\{/g)].map(([, query]) => ({ name, parts: query!.trim().split(', ') })));
    expect(queries.length).toBeGreaterThan(9);
    for (const { name, parts } of queries) {
      for (const part of parts.filter((one) => one.includes('(pointer: coarse)'))) {
        expect(parts, name).toContain(part.replace('(pointer: coarse)', '(hover: none)'));
      }
    }
  });

  it('is asked for nowhere else', () => {
    const scripts = globSync('**/*.{ts,tsx}', { cwd: src }).filter((name) => readFileSync(src + name, 'utf8').includes('pointer: coarse'));
    expect(scripts.map((name) => name.replaceAll('\\', '/'))).toEqual(['ui/touch.ts']);
    expect(TOUCH).toBe('(pointer: coarse), (hover: none)');
  });
});
