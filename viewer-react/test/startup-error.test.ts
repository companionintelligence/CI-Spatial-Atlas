import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StartupError } from '../src/StartupError.js';

const words = (online: boolean) => renderToStaticMarkup(createElement(StartupError, { online }));

describe('StartupError', () => {
  it('blames the connection only when there is none', () => {
    expect(words(false)).toMatch(/offline/i);
    expect(words(true)).not.toMatch(/offline|connect|internet/i);
  });

  it('is announced, and offers another try, whatever the cause', () => {
    for (const online of [true, false]) {
      expect(words(online)).toContain('role="alert"');
      expect(words(online)).toMatch(/<button[^>]*>Reload Atlas<\/button>/);
    }
  });
});
