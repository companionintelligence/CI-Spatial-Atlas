/** `/mcp` over HTTP, as the client of an assistant uses it. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { buildApi } from '../src/api.js';
import { createConnectors } from '../src/connectors.js';
import { registerMcpRoute } from '../src/mcp-http.js';
import { InMemoryStore } from '../src/store.js';

let app: FastifyInstance;
let url: URL;

beforeEach(async () => {
  const deps = { store: new InMemoryStore(), connectors: createConnectors(), viewerBaseUrl: '', apiBaseUrl: '' };
  app = buildApi({ ...deps, logger: false });
  registerMcpRoute(app, deps);
  await app.listen({ port: 0, host: '127.0.0.1' });
  url = new URL(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}/mcp`);
});

afterEach(() => app.close());

it('a client connects, asks for the tools and leaves without an error', async () => {
  const errors: Error[] = [];
  const client = new Client({ name: 'test', version: '0' });
  client.onerror = (error) => errors.push(error);
  await client.connect(new StreamableHTTPClientTransport(url));
  expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  // The client asks for a stream to listen on without waiting for it.
  await new Promise((done) => setTimeout(done, 200));
  await client.close();
  expect(errors).toEqual([]);
});

it.each(['GET', 'DELETE'])('%s answers that only POST is allowed', async (method) => {
  const answer = await fetch(url, { method, headers: { accept: 'text/event-stream' } });
  expect(answer.status).toBe(405);
  expect(answer.headers.get('allow')).toBe('POST');
  expect(await answer.json()).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32000 } });
});
