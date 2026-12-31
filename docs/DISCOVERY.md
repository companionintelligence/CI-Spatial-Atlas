# Finding a Companion Memory and signing in

How the viewer chooses the Memory it reads, the ways to sign in to one, and how to try this on your own computer. [`INTEGRATION.md`](INTEGRATION.md) covers the settings on the other side, in the Portal and in Memory.

**Status (2026-12-21).** Everything here is built and has tests that use stand-in servers. Companion Portal knows both Atlas clients: `companion-atlas`, whose tokens may only send captures, and `companion-atlas-history`, the approval behind **Connect with Companion**, which reads the history of the one Memory the person picks. What is still missing or unproven is [at the end](#not-done-yet).

## Which Memory the viewer opens

The first match wins:

1. `?story=<url>` opens that story and no Memory.
2. `?memory=<url>`. It is ignored in an embed and in a page that another site frames, because that site wrote the address.
3. `VITE_MEMORY_URL`, set when the viewer was built.
4. A Companion approval on this device, unless the phone app is signed in with a Memory address and password.
5. A Memory address the person entered and that has answered since, saved in this browser.
6. The Memory that the Companion Hub names, when the build sets `VITE_COMPANION_HUB_URL` and nothing above matched.
7. The Memory the phone app is signed in to.
8. The bundled sample trip, labelled as one.

Build credentials (`VITE_MEMORY_TOKEN`, `VITE_MEMORY_API_KEY`) go only to the Memory named in the build. Every other Memory gets only what the person signed in with for that exact server. A production build refuses those two variables unless `ATLAS_BUNDLE_MEMORY_CREDENTIALS=1` is set, because the bundle is public ([`viewer-react/vite.config.ts`](../viewer-react/vite.config.ts)).

## Ways to connect

| Way | What Atlas may do | How long it lasts |
|---|---|---|
| **Connect with Companion** | Read the photos and places of one Memory | As long as the person opens Atlas at least once a week, until they disconnect or remove it in Companion. A browser keeps it for the tab |
| A Memory address, email and password | Read and save | In the phone apps until the person disconnects. In a browser, a few minutes |
| **Sign in with Companion** on the load screen, if the build sets `VITE_OIDC_*` and `VITE_MEMORY_URL` | Nothing yet: a Memory takes this token only for captures, and Atlas sends none | The tab |
| `?memory=<url>#token=<jwt>` or `#apiKey=<key>` | What the token or key allows | The tab. The token or key leaves the address bar once read, and never goes into a share link or embed code. Older links with `&token=` or `&apiKey=` still work, but the server that Atlas comes from can log those |

**Disconnect** ends the approval or the device's key on the server and removes it from the device. If the server cannot be reached, it is still removed here, and Atlas says where to end it. A new connection ends the one it replaces in the same way. An approval in the review of room visits replaces nothing: the app keeps its own sign-in, and the review reads with the approval. **Delete everything on this device**, in About Atlas, also deletes maps, drafts and settings.

The drawings, scenes, map layers and scrapbook draft that a person makes here for a Memory belong to their account on it ([`account.ts`](../viewer-react/src/memory/account.ts)). Another account on the same Memory sees none of them in Atlas. Disconnect asks whether they stay on the device or are deleted. While Atlas does not know the account, it asks nothing and the work stays on the device: in a browser tab without a sign-in, and in the phone apps until the Memory has answered once. An API key and a browser session name no account, so all who connect with one to the same address share one set. A person who signs in with a password and also has a Companion approval has two accounts here, because the two sign-ins name them differently.

Version 1.0.0 and earlier kept this work under the address alone, so nothing says whose it is. It stays where it was, out of sight, until somebody who connects answers "Yes, it's mine" ([`EarlierWork.tsx`](../viewer-react/src/ui/EarlierWork.tsx)). The page `/headset/` cannot ask.

A build with `VITE_ATLAS_CONNECT=off` offers no connection at all, and neither does the desktop app.

### Connect with Companion

[`historyGrant.ts`](../viewer-react/src/auth/historyGrant.ts) asks the Portal for a code and shows the page where the person approves it and picks a Memory. The phone apps open that page over the app. Atlas then asks the Portal which Memory was picked and sends the token only there, over HTTPS. An address that was pasted, built in or found through a Hub never receives it.

It needs Companion Memory v2026.12.15 or later and an account on that Memory; otherwise the Memory refuses the token. A Memory that answers only on its own computer, such as the desktop app's, cannot be opened this way. The Portal answers only the phone apps, `https://atlas.ci.computer` and port 4174 of this computer, so on any other address Atlas offers just the form for a Memory's address.

The query leaves out descriptions and the ids of people.

Version 1.0.0 and earlier kept a scrapbook under the random id of one approval, so the next approval could not open it. After an approval, Atlas looks for those scrapbooks ([`lostDrafts.ts`](../viewer-react/src/scrapbook/lostDrafts.ts)). When this person's Memory has just returned a memory that is in one, Atlas takes that one as theirs and adds it to the scrapbook they have now. All others stay on the device, out of sight, until **Delete everything on this device**.

Versions 0.3.1 to 0.3.4 did not note which places in a scrapbook came from a file, so there the Memory must have returned all the memories in it. In one rare case such a scrapbook still opens for the wrong person: when it has no memory of its writer's own, only places from a journey that somebody else exported, and that person approves on the same device. They then see its title and texts.

A browser keeps the approval in the tab's `sessionStorage`. Its refresh token works once, so a duplicated tab asks the others for newer tokens before it renews. The phone apps also keep it in secure storage, with a code that still waits for approval, so closing the app during the approval loses nothing.

### An address, an email and a password

The password goes to that Memory and is never kept. In the phone apps the Memory then makes a key for the device, which [`deviceKey.ts`](../viewer-react/src/auth/deviceKey.ts) keeps in secure storage and trades for tokens that last five minutes. Beside its other settings the app notes a fingerprint of the account, so that it knows whose work is here when the Memory is out of reach. The key is listed in Memory under API keys as "Companion Atlas (iOS)" or "Companion Atlas (Android)". This needs Companion Memory v2026.12.1. An older one gives only the short login token, and the app says that it will ask again.

Atlas accepts the address of a Memory page (`/memory?view=list`) or of its API (`/api`, or port 3030 directly) and refuses one with a password or token in it.

### Sign in with Companion

With all three `VITE_OIDC_*` variables set, the load screen offers this when the Memory named in `VITE_MEMORY_URL` asks for a sign-in ([`portalReturn.ts`](../viewer-react/src/auth/portalReturn.ts)). No other Memory gets the token, because it is valid at more than one and a link can name any address. It is an authorization code with PKCE. The Atlas server trades the code (`POST /api/oidc/token`), so the page never calls the Portal's token address. A Memory takes this token only for captures, so today it opens no history and saves no story. Leave the variables unset on a site for people's own Memories, such as the hosted one, and in phone and desktop builds, which have no address the Portal can return to.

## Letting a Memory answer

A browser asks the Memory first whether this Atlas may read from it. An Atlas on the web, the hosted one included, must be listed in that Memory's `CORS_ALLOWED_ORIGINS`. On a Companion Hub the setting is **Companion Atlas browser origin**, in the settings of Companion Memory. It is empty at first and takes only `https://atlas.ci.computer`, so the copy of Atlas on a Hub cannot connect yet. The phone apps' addresses are built in to Memory.

## Finding a Memory through a Hub

| Build setting | Purpose |
|---|---|
| `VITE_COMPANION_HUB_URL` | The Hub to ask. Without it Atlas asks none |
| `VITE_OIDC_ISSUER` | The Portal, `<portal>/api/auth` |
| `VITE_OIDC_CLIENT_ID` | `companion-atlas` |
| `VITE_OIDC_REDIRECT_URI` | The viewer's own address, which the Portal must accept |

These are public in the bundle, so put no secret in them.

The viewer asks for `GET <hub>/.well-known/companion-resources`:

```json
{
  "memory": { "url": "https://memory.example.com" },
  "llm": {
    "url": "https://llm.example.com/v1",
    "provider": "example",
    "models": ["example-model"]
  }
}
```

Both entries are optional. Each address must be `https://`, or `http://` on `localhost`, `127.0.0.1`, `[::1]`, `*.localhost` or `*.test`, without a username or password (`safeServiceUrl` in [`companion.ts`](../viewer-react/src/discovery/companion.ts)). The request sends no credentials and gives up after 5 seconds. Any failure means "nothing found". Atlas records the model entry and never calls it.

## Part of a Memory

Atlas asks only for memories with a place and reads the newest 2,000 of them. When there are more, it says how many. These parameters narrow that down on the server:

| Parameter | Meaning |
|---|---|
| `memoryStart=2025-05-01` | The start of that day in UTC, or a full UTC time |
| `memoryEnd=2025-05-07` | The end of that day in UTC, or a full UTC time |
| `memoryZone=America/Los_Angeles` | Interpret calendar dates in this time zone instead of UTC. An exact timestamp ending in Z stays in UTC. |
| `memoryBbox=-123,32,-116,38` | West, south, east and north in degrees |
| `memoryLimit=120` | At most this many, from 1 to 2,000 |

With a filtered link and no connection, Atlas shows the requested dates and asks for access before loading a map. Choosing the sample is optional. In the connection panel, **Choose a day** lets you pick a calendar day and its time zone. The beginning and end of that day follow local clock changes. A change of day keeps the area and limit in the link.

A value that makes no sense stops the load with an error. It never loads everything instead.

## Caption models

Atlas drafts a caption from the visit, the weather and a nearby place. The caption is saved in the scrapbook on this device. Opening the editor sends nothing and downloads nothing.

- **Polish with on-device AI** appears in a browser that has a language model of its own.
- **Polish with local AI** and **Describe photo with local AI** need [Ollama](https://ollama.com) with a model on the same computer, for example `gemma3:1b` for text and `gemma4:e4b` for pictures. A phone or headset cannot use the Ollama of another computer.

Ollama answers pages of the same computer and the desktop app on macOS and Linux. To let the hosted site use yours, start it with the site's exact address. For the desktop app on Windows that is `http://tauri.localhost`.

```sh
OLLAMA_HOST=127.0.0.1:11434 OLLAMA_ORIGINS=https://atlas.ci.computer OLLAMA_NO_CLOUD=1 ollama serve
```

Allow access to the local network if the browser asks. Atlas looks for models only after you press one of the buttons. Text editing sends the note. Describing a photo sends a smaller copy made from its pixels, without its address, hidden details or sign-in. Check a suggestion against the photo before you save it.

## Trying it with a Memory on your computer

```sh
cd viewer-react
VITE_DEV_MEMORY_PROXY=http://127.0.0.1:8642 npm run dev
```

Open `http://127.0.0.1:4174/?memory=/memory/api` and sign in on the load screen. The proxy makes the Memory part of the same site, so it needs no `CORS_ALLOWED_ORIGINS`. For a Memory somewhere else, give the address at which you open it instead.

## Not done yet

- No run of the approval, the device key or an account deletion against a live Memory has been recorded.
- The live Hub answers `/.well-known/companion-resources` with a web page, so nothing is found through it.
- The desktop app connects to no Memory. A Memory has to accept its addresses first.
- The Atlas API gets no Portal token. The upload code takes one from its caller, and the app passes none. So an API that asks for a sign-in refuses the viewer's uploads.

## Tests

In [`viewer-react/test`](../viewer-react/test): `story-source` (which Memory, and credentials in the address), `companion-discovery`, `history-grant`, `device-key`, `portal-return`, `portal-auth`, `native-memory`, `memory-screens` and `memory-account-deletion`.
