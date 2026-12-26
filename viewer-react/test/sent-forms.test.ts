import { afterEach, describe, expect, it, vi } from 'vitest';

import { closeKeyboardWhenSent } from '../src/ui/sentForms.js';

function page(touch: boolean, isField = true) {
  const field = { blur: vi.fn(), matches: () => isField };
  const document = Object.assign(new EventTarget(), { activeElement: field as unknown });
  vi.stubGlobal('document', document);
  vi.stubGlobal('matchMedia', () => ({ matches: touch }));
  closeKeyboardWhenSent();
  return { document, field };
}

afterEach(() => vi.unstubAllGlobals());

describe('sending a form', () => {
  it('closes the keyboard of a phone, which would hide the answer', () => {
    const { document, field } = page(true);
    document.dispatchEvent(new Event('submit'));
    expect(field.blur).toHaveBeenCalledOnce();
  });

  it('leaves the field alone on a computer', () => {
    const { document, field } = page(false);
    document.dispatchEvent(new Event('submit'));
    expect(field.blur).not.toHaveBeenCalled();
  });

  it('leaves the focus on a button, where a form that closes puts it', () => {
    const { document, field } = page(true, false);
    document.dispatchEvent(new Event('submit'));
    expect(field.blur).not.toHaveBeenCalled();
  });

  it('does nothing where no field has the keyboard', () => {
    const { document } = page(true);
    document.activeElement = null;
    expect(() => document.dispatchEvent(new Event('submit'))).not.toThrow();
  });
});
