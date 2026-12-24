import { createElement, useState } from 'react';
import type * as Cesium from 'cesium';
import { afterEach, expect, it, vi } from 'vitest';
import type { AuthoringMode } from '../src/authoring/draft.js';
import { useAuthoring, type AuthoringControl } from '../src/authoring/useAuthoring.js';
import { mount } from './mount.js';

const controller = vi.hoisted(() => ({ mode: 'idle', text: '' }));
vi.mock('../src/authoring/controller.js', async () => {
  const { createHistory, summarize } = await import('../src/authoring/history.js');
  const known: Record<string, unknown> = {
    setMode(mode: string) { controller.mode = mode; },
    getMode: () => controller.mode,
    setNoteText(text: string) { controller.text = text; },
    getHistory: () => summarize(createHistory([])),
  };
  return { createAuthoringController: () => new Proxy(known, { get: (_, name: string) => known[name] ?? (() => {}) }) };
});

afterEach(() => { vi.unstubAllGlobals(); });

it('keeps the tool and the text that were chosen while the globe was loading', async () => {
  vi.stubGlobal('window', new EventTarget());
  const viewer = { isDestroyed: () => false } as Cesium.Viewer;
  let draw!: AuthoringControl;
  let ready!: (viewer: Cesium.Viewer) => void;
  const { unmount } = mount(createElement(() => {
    const [globe, setGlobe] = useState<Cesium.Viewer | null>(null);
    ready = setGlobe;
    draw = useAuthoring(globe, { enabled: true, storage: { getItem: () => null, setItem() {} } });
    return null;
  }));
  const tool: AuthoringMode = 'note';
  draw.setMode(tool);
  draw.setNoteText('Bakery at the corner');
  await vi.waitFor(() => expect(draw.mode).toBe(tool));
  ready(viewer);
  await vi.waitFor(() => expect(draw.ready).toBe(true));
  expect(controller).toEqual({ mode: tool, text: 'Bakery at the corner' });
  expect(draw).toMatchObject({ mode: tool, noteText: 'Bakery at the corner' });
  unmount();
});
