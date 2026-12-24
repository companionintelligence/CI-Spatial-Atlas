/**
 * The stdio server the way an assistant starts it: a process of its own, spoken
 * to over stdin and stdout.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { buildApi } from '../src/api.js';
import { createConnectors } from '../src/connectors.js';
import { SqliteStore } from '../src/store-sqlite.js';
import { fakeMemory } from './fake-memory.js';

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

it('searches the Companion Memory that its settings name, with their key', async () => {
  const memory = fakeMemory([{ id: '1', title: 'Geyser', startTime: '2026-03-11T09:00:00Z', at: [-20.3, 64.31] }]);
  const http = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const answer = await memory.fetch(req.url!, { body, headers: req.headers as Record<string, string> });
    res.setHeader('content-type', 'application/json').end(await answer.text());
  });
  await new Promise<void>((ready) => http.listen(0, '127.0.0.1', ready));
  const env = { CI_MEMORY_URL: `http://127.0.0.1:${(http.address() as AddressInfo).port}/graphql`, CI_MEMORY_API_KEY: 'key-1' };
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ ...SERVER, env, stderr: 'ignore' }));
  const { content } = (await client.callTool({ name: 'atlas_query_memory', arguments: {} })) as { content: Array<{ text: string }> };
  await client.close();
  http.close();

  expect(JSON.parse(content[0].text)).toMatchObject({ count: 1, configured: true, memories: [{ caption: 'Geyser' }] });
  expect(memory.searches).toMatchObject([{ headers: { 'x-api-key': 'key-1' } }]);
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
