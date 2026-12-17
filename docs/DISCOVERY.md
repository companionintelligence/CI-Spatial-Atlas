# Companion discovery and sign-on

How the Companion Atlas viewer finds its Companion Memory server, and how a person signs in to that server with their Companion account.

**Status (2026-12-14).** The viewer side is built and tested. The live Hub's
`/.well-known/companion-resources` currently serves HTML instead of a resource
document, so automatic Memory discovery finds nothing. Current CI-Portal source
registers `https://atlas.ci.computer/` as an exact redirect and issues JWT access
tokens for `companion-atlas`; current CI-Memory source accepts that client, but
limits it to capture/write scope. A Portal sign-in therefore cannot read the
located memories that the globe needs. Deployment versions were not verified.
An authenticated CI-Memory browser session showed located map pins and Places.
Atlas has not yet read that account: the hosted Memory
API rejects cross-origin browser preflight from Atlas, and the Portal Atlas
client has no history-read authority. A separate, person-approved history grant
is implemented in the viewer and in draft Portal/Memory PRs; a Marketplace
draft adds the exact Atlas CORS setting. None of these changes is deployed.
See [Hosted CI-Memory connection](#hosted-ci-memory-connection).

## Build settings

Set these when the viewer is built. Vite inlines them, so they are public in the bundle. Put no secret in them.

| Variable | Purpose |
|---|---|
| `VITE_COMPANION_HUB_URL` | The Companion Hub to ask for resources. Discovery is off when unset. |
| `VITE_OIDC_ISSUER` | The Portal issuer, `<portal-origin>/api/auth`. |
| `VITE_OIDC_CLIENT_ID` | The Portal client, `companion-atlas`. |
| `VITE_OIDC_REDIRECT_URI` | The viewer's own URL. The Portal must accept it. |

The Hub URL comes from the build only. The page address cannot set it. In the web app and installed PWA, a Memory address entered in **Connect your memories** is saved on that device. Atlas stores only the address, never a token or API key; **Forget saved address** clears it.

A Hub-discovered service URL must be `https://…`, or plain `http://` for `localhost`, `127.0.0.1`, `[::1]`, `*.localhost` or `*.test`. A URL with a username or password is refused. The check is `safeServiceUrl` in `viewer-react/src/discovery/companion.ts`. The Connect sheet accepts a Memory API base or a copied hosted `/memory?view=…` page and stores its normalized API address. It rejects credentials, fragments, and other query parameters.

## The resource document

The Hub serves this document:

```
GET <hub>/.well-known/companion-resources
Accept: application/json
```

```json
{
  "memory": { "url": "https://memory.example.com" },
  "llm": {
    "url": "https://llm.example.com/v1",
    "provider": "anthropic",
    "models": ["claude-haiku-5-5"]
  }
}
```

- Both entries are optional. A document with neither counts as no resources.
- The viewer reads `memory.url`, `llm.url`, `llm.provider` (up to 64 characters) and `llm.models` (up to 20 names of up to 100 characters each). It drops every other field.
- Each URL must pass the rule above.
- The request sends no credentials and gives up after 5 seconds. A failed request, a body that is not JSON, or a document with nothing usable all mean "no resources". The viewer then behaves as if discovery were off.

## Which Memory server the viewer uses

The first match wins:

1. `?story=<url>` is an explicit choice. Discovery is skipped and the story loads from that URL.
2. An explicit `?memory=` (outside embed mode), then `VITE_MEMORY_URL`. Discovery is skipped.
3. A previously approved `companion-atlas-history` grant in this tab, if there is no explicit/build/native Memory choice and the viewer is not embedded. It takes priority over a remembered browser address. Portal returns its one addressed Memory; Atlas uses only that returned address.
4. A Memory address the person entered and saved in this browser. Following a link with `?memory=` does not overwrite the saved address.
5. If none of those applies and `VITE_COMPANION_HUB_URL` is set, the viewer asks the Hub.
6. A native shell's saved Keychain connection, if present; otherwise the bundled sample story opens, labelled as demo data.

A Memory server found through the Hub gets only the access token this tab holds for that exact server. It never gets the build's `VITE_MEMORY_TOKEN` or `VITE_MEMORY_API_KEY`. A Memory server named in the build keeps those build credentials, as before. A production build refuses `VITE_MEMORY_TOKEN` and `VITE_MEMORY_API_KEY` unless `ATLAS_BUNDLE_MEMORY_CREDENTIALS=1` is set, because the bundle is public (`viewer-react/vite.config.ts`).

`useStory()` returns the discovery result as `companion`: the Hub, whether it named a Memory server, and the LLM it named. Atlas records the Hub model information without sending it prompts. The scrapbook's **Curate** action uses a local template (`curateJourney` in `packages/story-schema`).

### Caption models

Atlas drafts a caption from the visit and any selected weather and nearby place. A saved caption belongs to the scrapbook on this device. Opening the editor does not send a prompt or start a download. A browser with an available language model can offer **Polish with on-device AI**.

**Polish with local AI** and **Describe photo with local AI** require a running local Ollama server and installed model on the viewing device. For example, use `gemma3:1b` for editing and `gemma4:e4b` for images. Use only installed local weights. A phone or headset cannot use a desktop server through its own loopback address. Without model support you can still draft, edit, save and view captions, including in VR.

To opt in on a computer with those models installed, configure the origin for the site you use. For the hosted site, start Ollama with the following environment if no instance is already bound to that port.

```sh
OLLAMA_HOST=127.0.0.1:11434 OLLAMA_ORIGINS=https://atlas.ci.computer OLLAMA_NO_CLOUD=1 ollama serve
```

Allow local network access in your browser if prompted. Use the exact trusted origin and keep the service on loopback. The editor checks the installed models only after an explicit action. Text editing passes the note or a set of candidate phrasings. Photo description passes a scaled JPEG re-encoded from pixels, without the signed URL, EXIF or account credentials. Review AI suggestions against the photo and undo any mistakes before saving.

The Hub URL is a build setting, so an embedding page cannot change it. Like `VITE_MEMORY_URL`, it applies in embed mode too. An embed cannot use the browser's saved Memory address.

## Sign-on through the Portal

When the Memory server answers with an authentication error, the load screen offers **Sign in with Companion**, provided the build sets all three `VITE_OIDC_*` variables. The email and password form stays as the fallback.

1. The button records the Memory URL in `sessionStorage` and sends the browser to `<issuer>/oauth2/authorize`. The request carries a PKCE S256 challenge and a `state` value. The verifier and the state stay in `sessionStorage` until the return.
2. The Portal sends the browser back to the viewer with `code` and `state`. If it refuses the request, it sends `error` and `state` instead.
3. On that page load, `finishPortalSignIn` checks `state` and posts the `code` with its verifier to the Atlas server (`POST /api/oidc/token`). The server redeems them at `<issuer>/oauth2/token`, as CI-Server does, so the page never calls the Portal. The page removes `code`, `state` and `iss` from the address bar. The verifier is single-use.
4. The access token is filed under the Memory URL that started the sign-in (`viewer-react/src/memory/auth.ts`). The Memory request then carries it.

A refusal is shown in the Portal's own words, for example `Portal login: authorization failed — invalid_client — …`. The token never goes into the URL. The tab keeps it only in `sessionStorage`.

Code: `viewer-react/src/auth/portalReturn.ts` (the flow), `viewer-react/src/auth/portal.ts` (the PKCE protocol), `viewer-react/src/ui/StoryLoadError.tsx` (the button), `viewer-react/src/story/useStory.ts` (discovery and the return).

## Connect a known Memory

Find the URL of the Companion Memory that holds your data in your Hub's installed
apps. In the Atlas web viewer, choose **Connect your memories** and paste the
Memory app's `/memory?view=list` URL. Atlas converts that UI URL to its `/api`
base, which serves `/api/graphql`. You can also enter the `/api` base directly.
For a direct API server on port 3030, enter its root URL instead. The viewer keeps its short-lived
access token in this tab's `sessionStorage`. The Memory must allow the viewer's
origin with credentialed CORS; for the hosted viewer, that origin is
`https://atlas.ci.computer`. Do not put a Memory token or API key in a `VITE_*`
build variable or a shareable URL.

For local development, the Vite proxy avoids cross-origin requests. With a
reachable local Memory, run this from `viewer-react/`:

```sh
VITE_DEV_MEMORY_PROXY=http://127.0.0.1:3030 npm run dev
```

Open `http://127.0.0.1:4174/?memory=/memory` and sign in on the load screen.
If the Memory is behind a proxy that exposes the API under `/api`, set
`VITE_DEV_MEMORY_PROXY` to that HTTPS origin plus `/api`. The proxy is a development setting;
it is not a credential. CI-Memory's GraphQL and sign-in endpoints must be
reachable from the machine running Vite. If Docker or the Memory host is down,
start or reconnect that service first.

### Bounded journeys

Atlas's Memory query selects located events only (`hasLocation: true`) and
never requests the entire record archive. It pages at most 2,000 located items
by default. A large Memory can have many more located events, so a useful first
journey should select a date range or area. Add these optional parameters
to the Atlas URL:

| Parameter | Meaning |
|---|---|
| `memoryStart=2025-05-01` | Start of that UTC date; a full UTC timestamp also works. |
| `memoryEnd=2025-05-07` | End of that UTC date; a full UTC timestamp also works. |
| `memoryBbox=-123,32,-116,38` | West, south, east, north in degrees. |
| `memoryLimit=120` | Maximum returned items, from 1 to 2,000. |

The parameters become server-side GraphQL filters, so the browser receives only
the chosen slice. The approved history connection defaults to the newest 200
located items; an explicit `memoryLimit` can request up to 2,000. Other direct
Memory connections retain their 2,000-item cap. Invalid filters stop the load
with an error; they never cause an unfiltered fallback. To see another journey,
change the URL filters and reload. Do not put a token or API key in that URL.

### Hosted CI-Memory connection

The authenticated Memory web UI works through Hub SSO. Its production gateway
exposes GraphQL at `/api/graphql`; `/graphql` is not the public API path.
Read-only OPTIONS probes of `/api/graphql` from `https://atlas.ci.computer`
and `http://localhost:4174` returned 204 with no `Access-Control-Allow-Origin`,
so neither browser origin can call it directly today. Its web app sends a
Memory bearer JWT to the API; a Hub SSO session in the Memory tab does not
give Atlas a token on its different origin. A local Vite proxy does not transfer
the Memory site's cookies to localhost.

The Memory UI currently offers an account-wide NDJSON export. Its server streams
every user table and the bytes of attached files; it has no bounded located
slice export. Atlas does not use that potentially large archive as a connection
workaround. A direct Atlas smoke with `memoryLimit=1` reached the load screen
and reported the CORS failure above, before receiving a record.

For a hosted direct connection, the Memory operator must allow the exact Atlas
origin in `CORS_ALLOWED_ORIGINS` and keep credentialed CORS enabled. Then Atlas
still needs a **person-approved history-read credential addressed to this
Memory**. The current `companion-atlas` Portal client is in
`PORTAL_OIDC_CAPTURE_CLIENTS`, whose token can write captures but cannot read
history. Moving it to `PORTAL_OIDC_DEVICE_READ_CLIENTS` alone is insufficient:
that path rejects an unaddressed token, and Atlas's current web PKCE sign-in
does not ask the person to select a Memory appliance. Direct Memory sign-in can
return a bearer JWT after the person enters their credentials into Atlas, if
the gateway and CORS permit those endpoints. The production operator should
first establish the intended read grant and test it with one bounded query;
the viewer must not bundle an account key or broaden the Memory API to the
public internet.

Atlas has a `historyScope` connector mode for an addressed grant. It
uses `LOCATED_HISTORY_QUERY`, which omits description, participant IDs, and the
free-text `query` argument that CI-Memory's `history` guard disallows. The mode
now obtains a separate grant through Portal's device approval flow. The person
selects exactly one Memory. Atlas then calls Portal's bearer-only
`GET /api/users/me/apps?slug=ci-memory` and sends the resulting token only to
the returned HTTPS Memory app origin at `/api/graphql`. A pasted `?memory=`
address, build setting, Hub discovery, or saved native address never receives
this history token. A missing or multiple-app response fails closed. The token
and rotating refresh token stay in this tab's `sessionStorage`, never a URL or
Vite bundle. It is a read-only connection: Places, bulk import and save-back
need a separate Memory sign-in. The existing capture/PKCE sign-in remains
separate and unchanged.

The Portal, Memory, and catalog support for this flow are in draft PRs
([Portal #1148](https://github.com/companionintelligence/CI-Portal/pull/1148),
[Memory #3925](https://github.com/companionintelligence/Companion-Memory/pull/3925),
[Marketplace #1965](https://github.com/companionintelligence/CI-Marketplace/pull/1965)).
They have not been deployed or granted to an account. The Portal draft allows
the hosted Atlas origin and local port 4174 for the device and app lookup
routes. The Marketplace draft exposes an optional, blank-by-default
`Companion Atlas browser origin` field for one Memory installation. After
review and release, the operator must update demo-2's `ci-memory` on core-2 to
catalog revision 19, enter exactly `https://atlas.ci.computer`, and apply the
change through Hub. Hub generates the Memory API's `CORS_ALLOWED_ORIGINS`;
editing its `app.env` directly would be overwritten. A local browser test
needs a separately approved local origin in Memory's runtime CORS settings.
No account token or API key belongs in `VITE_*` settings.

## Not done yet

- The Companion Hub does not publish `/.well-known/companion-resources`. Until it does, discovery finds nothing.
- The Portal redirect and JWT token code are present in current source, but the live Portal and Atlas token exchange have not been tested together.
- CI-Memory's default `companion-atlas` authority is capture/write only. The separate `companion-atlas-history` approval and read scope are in draft PRs, pending review and deployment. Direct Memory sign-in remains available for a known server.
- Demo-2's Memory has no Atlas CORS origin yet. Marketplace #1965 adds an optional setting; an operator must apply it on core-2 after release.
- The Portal token is not sent to the Atlas API. The upload client takes a `token` only from its caller, and the app passes none.
- The LLM resource is recorded and never called.
- A store build has no redirect the app can receive, so keep `VITE_OIDC_*` unset there (see `viewer-react/mobile/README.md`).

## Tests

- `viewer-react/test/companion-discovery.test.ts`: the URL rules, the document parser, and the fetch behaviour (credentials, failures, timeout).
- `viewer-react/test/portal-return.test.ts`: when the sign-in is offered, a return this tab did not start, the token exchange, the StrictMode double call, and the Portal's refusal.
- `viewer-react/test/portal-auth.test.ts`: the PKCE failure paths.
- `viewer-react/test/history-grant.test.ts`: device approval, single approved app resolution, URL and source precedence, rotating refresh, and history-only transport.
