/**
 * The stdio server the way an assistant starts it: a process of its own, spoken
 * to over stdin and stdout.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { buildApi } from '../src/api.js';
import { createConnectors } from '../src/connectors.js';
import { SqliteStore } from '../src/store-sqlite.js';

const SERVER = {
  command: 'node',
  args: ['--import', 'tsx', 'src/mcp-stdio.ts'],
  cwd: fileURLToPath(new URL('..', import.meta.url)),
};
/** Starting a process takes a while on a busy computer. */
const SLOW = 60_000;

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'atlas-stdio-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

it('publishes a story that the API on the same file still serves when the assistant has ended', async () => {
  const path = join(folder, 'atlas.db');
  const store = new SqliteStore(path);
  const api = buildApi({ store, connectors: createConnectors(), viewerBaseUrl: '', apiBaseUrl: '', logger: false });

  const client = new Client({ name: 'test', version: '0' });
  // Whatever stands on stdout besides the protocol ends up here.
  const errors: Error[] = [];
  client.onerror = (error) => errors.push(error);
  const call = async (name: string, args: Record<string, unknown>) => {
    const { content } = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> };
    return JSON.parse(content[0].text);
  };
  await client.connect(new StdioClientTransport({ ...SERVER, env: { ATLAS_DB_PATH: path }, stderr: 'ignore' }));
  const { storyId } = await call('atlas_create_story', { title: 'Trip' });
  const { viewerUrl } = await call('atlas_publish_story', { storyId });
  await client.close();

  const link = new URL(viewerUrl);
  const document = new URL(link.searchParams.get('story')!);
  const answer = await api.inject({ method: 'GET', url: document.pathname });
  await api.close();
  store.close();

  expect(errors).toEqual([]);
  // The addresses that `npm run dev` starts the viewer and the API at.
  expect([link.origin, document.origin]).toEqual(['http://localhost:4174', 'http://localhost:8787']);
  expect(answer.statusCode).toBe(200);
  expect(answer.json()).toMatchObject({ id: storyId, title: 'Trip' });
}, SLOW);

it.each([
  ['in production without a file to keep stories in', () => ({ NODE_ENV: 'production' })],
  ['with a path that depends on the folder it is started in', () => ({ ATLAS_DB_PATH: relative(SERVER.cwd, join(folder, 'atlas.db')) })],
])('does not start %s, and says so on stderr', (_when, settings) => {
  const env = { ...getDefaultEnvironment(), ...settings() };
  const { status, stdout, stderr } = spawnSync(SERVER.command, SERVER.args, { cwd: SERVER.cwd, env, encoding: 'utf8' });
  expect(status).toBe(1);
  expect(stdout).toBe('');
  expect(stderr).toMatch(/ATLAS_DB_PATH/);
}, SLOW);
