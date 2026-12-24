/**
 * Stdio entry for the Atlas MCP server — for local agents and editors.
 *
 * Register with Claude Code, giving it the file that the API is started with:
 *   claude mcp add companion-atlas -e ATLAS_DB_PATH=/path/to/atlas.db -- node /path/to/server/dist/mcp-stdio.js
 * or during development:
 *   npm run mcp:stdio   (inside server/)
 *
 * stdout carries the protocol. Everything else goes to stderr.
 */

import { isAbsolute } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { devSubjectContext } from './auth.js';
import { createConnectors } from './connectors.js';
import { createAtlasMcpServer } from './mcp.js';
import { apiStoreFromEnv } from './store-sqlite.js';

function openStore() {
  try {
    const path = process.env.ATLAS_DB_PATH;
    // An assistant starts this server in whatever folder it works in, where a relative path is another
    // file each time. A `~` is no better: zsh leaves it as it is in `-e ATLAS_DB_PATH=~/atlas.db`.
    if (path && !isAbsolute(path)) {
      throw new Error(`ATLAS_DB_PATH is "${path}". It has to be the full path of the file the API uses, such as /home/you/atlas.db.`);
    }
    return apiStoreFromEnv();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

const store = openStore();
if (!process.env.ATLAS_DB_PATH) {
  console.error('Stories last only while this server runs, and their links do not open. Set ATLAS_DB_PATH to the full path of the file the API uses.');
}

const server = createAtlasMcpServer({
  store,
  connectors: createConnectors(),
  viewerBaseUrl: process.env.ATLAS_VIEWER_BASE_URL ?? 'http://localhost:4174',
  apiBaseUrl: process.env.ATLAS_API_BASE_URL ?? 'http://localhost:8787/api',
  // No HTTP request, so no bearer token: over stdio the local process *is* the
  // trust boundary (whoever can spawn this can already read the store, a file of
  // their own). Tools run as the fully-scoped dev subject.
  //
  // This is why `assertAuthSafeToBoot()` (see auth.ts, called from index.ts)
  // is deliberately NOT invoked here. That guard exists because the HTTP entry
  // point is reachable by anonymous callers over the network; nothing about
  // this transport is. Adding it here would only break local agents.
  auth: devSubjectContext()
});

await server.connect(new StdioServerTransport());
