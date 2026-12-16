import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StreetViewPlate, type StreetViewPlateProps } from '../src/renderers/xr/StreetViewPlate.js';
import { useStreetView } from '../src/story/useStreetView.js';

vi.mock('@react-three/fiber', () => ({ useFrame: () => {} }));
vi.mock('../src/story/useStreetView.js', () => ({
  useStreetView: vi.fn(() => ({ status: 'idle', shot: null })),
}));

const props: StreetViewPlateProps = {
  world: {} as StreetViewPlateProps['world'],
  googleReady: true,
  focusedId: 'park',
  memories: [{ id: 'park', lat: 35, lon: 136, title: 'A walk', timeMs: 0,
    whenDate: 'Jan 1, 2024', whenTime: '9:30 AM', gradient: '', tod: 'day' }],
};
const render = (changes: Partial<StreetViewPlateProps>) =>
  renderToStaticMarkup(createElement(StreetViewPlate, { ...props, ...changes }));

describe('Street View wrist control', () => {
  beforeEach(() => vi.clearAllMocks());

  it('cannot mount the control while Google imagery is loading or absent', () => {
    expect(render({ googleReady: false })).toBe('');
    expect(useStreetView).not.toHaveBeenCalled();
  });
  it('skips idle, off-route and unlocated memories', () => {
    render({ focusedId: null });
    render({ focusedId: 'other' });
    render({ memories: [{ ...props.memories[0]!, lon: 200 }] });
    expect(useStreetView).not.toHaveBeenCalled();
  });
  it('selecting a pin does not make a Street View request', () => {
    render({});
    expect(useStreetView).toHaveBeenCalledWith(null, { width: 640, height: 400 });
  });
});
