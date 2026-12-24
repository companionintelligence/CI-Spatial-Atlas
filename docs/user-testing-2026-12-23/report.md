# Companion Atlas 0.3.3: ten storytellers

Tested 2026-12-23 at commit `ac69be5`.

## Update: what has been fixed

The bugs that delete, hide or misdate stories were fixed the same day, in two commits after `ac69be5`. Independent review agents went over each, and the problems they confirmed are either fixed or listed under **Still wrong** below. The findings further down describe 0.3.3 **as tested**, before these changes.

| Finding | Now | What changed |
|---|---|---|
| 1. Import lost on reload | **Partly** | The browser asks before the page is left, and the import panel says imports aren't kept. **Scenes** and **Draw** stay available afterwards. Imports are still not saved. |
| 2. `compose` deletes scenes | Fixed | Hand-written scenes stay, in the API and the MCP tool. Only scenes an earlier `compose` made are replaced. |
| 3. Wrong dates and times | **Partly** | A date with no time shows that day and no time, and offers no hourly weather. A time with no offset, written as `2026-03-01T09:00` (a space works too), is local to the place (UTC without one). Other spellings are still wrong. |
| 4. Undated stops vanish | Fixed | Imported or uploaded places with a title or description are listed as **Date unknown**, after the dated ones, with no route line drawn to them. The guided journey shows them. The time bar's **Play** and the scrapbook's **Play journey** leave them out. |
| 5. GPX tracks invisible | Fixed | The whole route is always drawn faintly, the walked part brightly, and it stays after the last point. The straight line between points recorded along the track is gone. |
| 10. Saved story reopens wrong | **Partly** | An export of your local atlas, opened on its own, reopens with its stops and scenes. Opened together with a second file, it loses its scenes. |
| 11. Invented date | **Partly** | A scene with no time now reads **Date unknown**. The API still drops unknown fields. |

Behaviour that changed:

- A time typed in the scene editor is local to the scene's place (UTC if it has no view), not your own time zone.
- With files imported, going into the VR or AR view now raises the "leave this page?" prompt, because the imports don't come back.

Still wrong:

- `1923/03/19`, `March 19, 1923` and `1923-3-19` are read in the reader's time zone, so they can show a day early. A GPX time with no offset shows **Date unknown**.
- A GeoJSON `year` property is not read, so Harold's bakery (`year: 1926`) shows **Date unknown**. Write it as `date: "1926"` to show the year.
- Two places with the same date can swap order when one is as far east as New Zealand.
- A journey title takes a timed stop's day from UTC, so a morning in Tokyo can be titled the day before.
- One date-only place beside a GPX track cuts the time ruler down to a single date.
- The route between two stops is hidden when an unrelated recording covers the same hours.
- A tilted view with nothing attached is pinned where the camera stood, not on what it looks at. A new photo uploaded into such a scene is pinned there too.
- A hand-written time with no offset, on a tilted view from another time zone than the attached item, is read on the camera's clock.
- The scrapbook says checked scenes with no time will play, but only one is shown.
- **Clear view**, or recapturing somewhere else, would shift a time that came from a photo. Nothing in the app loads such a scene into the editor today.
- Once a story has a scene you wrote, the guided journey shows only your scenes, not the imported stops.
- Pressing **Cancel** on the leave prompt after **Disconnect** keeps the page open, but you are already signed out.
- Safari on iPhone and iPad is documented not to show the leave prompt. Not tried here.
- Bare map points with no text, drawn shapes and Companion Memory results behave as before.

Checked with automated tests (the viewer's in three time zones), then in headless Chrome with synthetic files. Not checked: a headset or its emulator, the leave prompt on the way into VR or AR, MCP calls, uploads, or Companion Memory.

Findings 6 to 9 and 12 to 22 are open.

## Version 1.0.0

1.0.0 was in the making at the same time and had solved some of the findings in its own way. It takes over the fixes above, sometimes in another form, and settles most of the rest. This table is the state of 1.0.0 before its release.

| Finding | In 1.0.0 |
|---|---|
| 1. Import lost on reload | Fixed. On your own map, files stay on the device and are there at the next start. Over a connected Memory or a linked story they are not kept, and Atlas says so. |
| 2. `compose` deletes scenes | Fixed as above. |
| 3. Wrong dates and times | Fixed, for the other spellings and for GPX files too. A time with no offset becomes the exact time at its place when the story comes in, so everyone sees the same moment. |
| 4. Undated stops vanish | Fixed, also in VR. A GeoJSON `year` is read. **Play journey** in the scrapbook visits undated stops too, slide by slide. On a map without any date, the time bar says so once. |
| 5. GPX tracks invisible | Fixed. A route beside a recording is hidden only where the recording went the same way. |
| 6. Share your own story | Open. A map leaves Atlas as a file. |
| 7. Photos as a story | Open. |
| 8. Start from nothing | Fixed: **Start my own map**. |
| 9. HTML in descriptions | Fixed. |
| 10. Saved story reopens wrong | Fixed, also beside a second file. |
| 11. Unknown fields | Fixed. The scene has no invented date, and the answer of the API lists the fields that it ignored. |
| 12. Newer files, latitude 140 | Fixed. Both get a message. |
| 13. Set-up text for visitors | Fixed. Atlas says that photos and videos can't be added here, and folds the details for the person who runs the server away. |
| 14. Keyboard and credit link | Fixed. **Play journey** comes right after the menu. |
| 15. Import errors on a phone | Fixed. |
| 16. Two speed labels | Fixed. |
| 17. Clear | Fixed: **Undo**. The choice of who may see a journey is gone. |
| 18. Seven seconds a slide | Open. |
| 19. Stops at sea | Open. |
| 20. No title | Fixed. A shared story opens with its title and all its places in view. |
| 21. Captions | Fixed. |
| 22. Note text | Fixed. |

Checked like the fixes above, and in an emulated Quest 3. Real phones and headsets, uploads and Companion Memory are not checked yet.

## Bottom line

Atlas is good at **showing** a finished story and weak at letting someone **make, keep and share** their own. Of ten sessions, two reached their goal, six got partway and two failed. The worst problems lose work or show it wrongly: imports vanish on reload, stops without a full date disappear, dates move by a day, recorded hiking tracks are mostly invisible, and one API call deletes hand-written scenes.

## How this was tested

- **Simulated users, not real people.** I scripted each persona in headless Chrome on this machine's GPU. Judgments about what would confuse someone are mine.
- Production build of the viewer plus a local API server, with no Companion Memory, map keys or object storage.
- The VR session used the IWER headset emulator, which exists only in the development build.
- All data was synthetic.

## The ten sessions

| # | User and goal | Result | Where it stopped or hurt |
|---|---|---|---|
| 1 | **Maya**, first visit: watch the sample trip, send it to a friend | Partly | The friend gets a camera position and time, with no card, title or story |
| 2 | **Harold**, grandmother's 1923 migration | Partly | Two of four stops unlisted, a date a day early, all gone on reload |
| 3 | **Priya**, phone photos from Japan | **Failed** | Every photo rejected |
| 4 | **Tom**, three-day hike from GPX | Partly | Recorded track mostly invisible |
| 5 | **Ms. Okafor**, class presentation from KML | Partly | Descriptions show raw HTML, KMZ unsupported, dates a day early |
| 6 | **Lena**, trip across the date line | Done | Times and offsets correct |
| 7 | **Sam**, keyboard and screen reader | Partly | Focus lost after opening or closing things |
| 8 | **Diego**, publish and embed a blog story | **Failed** | No way to share or publish their own story |
| 9 | **Kai**, AI agent using the API | Partly | Publishing works; photo ingest reads nothing; `compose` wipes scenes |
| 10 | **Aiko**, retell a trip in VR | Done (emulated) | Switching from the map carried the import into VR |

## Findings

"Bug" means it behaves wrongly, "gap" means something is missing, "UX" is a design judgment.

### Critical: lost or wrong stories

**1. An imported story disappears on reload, with no warning.** (Gap by design, plus a bug)
Import any file and reload: the sample trip is back. [`useImported.ts`](../../viewer-react/src/interop/useImported.ts) keeps imports in memory on purpose, but I saw nothing on screen that says so. Scenes and drawn notes *are* saved in the browser, but **Scenes** and **Draw on the globe** are hidden until some file is imported again. The scenes look lost, and a drawn note shows up **on top of the sample trip**, where there is no tool to remove it.

![A personal note left on the sample trip](shots/note-on-sample.jpg)

**2. `POST /api/stories/:id/compose` deletes hand-written scenes.** (Bug)
Create a story, add a scene by hand, ingest a photo, call `compose`: the scene list is empty. Ingest sets no location unless the caller passes one (finding 7), and the REST route ([`api.ts`](../../server/src/api.ts), line 258) has no guard. The MCP tool refuses when nothing is located, though by its code it also replaces existing scenes when something is.

**3. Dates and times come out wrong.** (Bug)
- A date with no time (`1923-03-19`) is read as midnight UTC and shown in the place's zone, so anywhere west of Greenwich it shows **the day before**: Ellis Island reads "Mar 18, 1923 · 7:00 PM". Same with a KML `<when>`. See [`geojson.ts`](../../packages/story-schema/src/geojson.ts) line 145 and `civilTime` in [`atlasModel.ts`](../../viewer-react/src/model/atlasModel.ts).
- The scene editor reads a typed time in the **author's** zone and shows it in the **place's**. From Los Angeles, typing 09:00 for Naples shows 6:00 PM. See `fromDateTimeLocal` in [`SceneEditor.tsx`](../../viewer-react/src/scenes/SceneEditor.tsx).

![Ellis Island dated a day early](shots/date-shift.jpg)

### High: core storytelling

**4. Stops without a full date vanish.** (Bug)
Four GeoJSON stops in, "2 memories · 2 places" out. The stop with only `year: 1926` and the undated one are not listed, searched or played; one shows as a dot, and clicking it (tried once) did nothing. An export still contains them. See [`atlasModel.ts`](../../viewer-react/src/model/atlasModel.ts) line 260.

![Two of four stops listed](shots/missing-stops.jpg)

**5. Recorded GPX tracks are mostly invisible.** (Bug)
A track draws only up to the playhead and only during its own recorded hours, then disappears. A straight dashed line joins the waypoints instead. The code comment says the path should stay visible at the end, but the track's availability stops at its last sample. A file with a track and no waypoints shows "0 memories · 0 places" and an empty map until Play, so it looks like the import failed. In my one try it was also framed at the bottom edge of the screen. See [`czml.ts`](../../packages/story-schema/src/czml.ts) line 154.

| After the last recorded point | Inside a recorded hour |
|---|---|
| ![No track](shots/gpx-track-gone.jpg) | ![Track visible](shots/gpx-track-in-window.jpg) |

**6. You can't share your own story.** (Gap)
After an import the Share button is removed with no explanation ([`AtlasApp.tsx`](../../viewer-react/src/AtlasApp.tsx) line 2173). Without a Companion Memory connection I found no way to publish from the viewer; only the API and MCP publish. Downloading a file is the only route.

**7. Photos can't become a story here.** (Gap)
Without Companion Memory, the "Bring data in" picker does not offer images at all, and dropping a GPS-tagged JPEG on the page gets "Not a KML, GPX, GeoJSON or Atlas story file". The separate "Add a photo or video" button needs server storage, which I did not run. The API route is no substitute: [`pipeline.ts`](../../server/src/pipeline.ts) `ingest` is a placeholder that stores the address and reads no GPS or date. It also accepted a missing image and a local file path without complaint (it stores the text, it does not read the file).

**8. You can't start a story from nothing.** (Gap)
On a first visit there is no way to add your own place, note or scene. Search flies to Naples but offers nothing to do there. The drawing and scene tools appear only after importing a file.

**9. KML descriptions show raw HTML.** (Bug)
`<b>Departure.</b> … <a href=…>` appears literally on the card and on the slide. HTML in KML descriptions is very common.

![Raw tags on a slide](shots/kml-raw-html.jpg)

**10. A saved story doesn't reopen as it was.** (Bug)
Import four stops (two are listed), write two scenes, export, reopen in a clean browser: "2 memories · 0 places", the list says "No moments with a location in this view", and the two listed stops are gone from the list. The scene text does survive.

### Medium

| # | Type | Finding |
|---|---|---|
| 11 | Bug | The API accepts unknown fields and drops them (`lat`, `date`), returning success. The viewer then lists that scene with a date nobody entered. |
| 12 | Bug | A `companion.atlas/story@2` file imports as "0 features · GEOJSON" instead of saying it is from a newer version. A latitude of 140 is accepted with no warning. |
| 13 | UX | If the viewer points at a server with no storage configured (my test setup), visitors see its setup text (`S3_SECRET_KEY`, `docker compose up minio`) in the import panel and scene editor. A build with no API address hides the upload section. |
| 14 | UX | Keyboard focus drops to the page after choosing a search result or closing a card. It takes 28 Tab presses to reach **Play journey**. The map credit link has no name. |
| 15 | UX | On a phone, import errors sit below the visible area, so choosing an unsupported file (tried with a KMZ) appears to do nothing. |
| 16 | Bug | On a phone, a one-stop story draws two speed labels on top of each other. |
| 17 | UX | **Clear** empties the scrapbook and its title at once, with no confirmation or undo. It offers Private, Household and Public with no Memory connected. |
| 18 | UX | The 300-stop sample holds each slide for at least 7 seconds: 35 minutes or more end to end. |
| 19 | UX | Slides zoom very close. A stop at sea fills the screen with flat color and no sense of where it is. |
| 20 | UX | A published story opens straight onto a card, without the story's title. |
| 21 | UX | A caption you write plays from the scrapbook's **Play journey**, but the main guided journey still shows the original text. |
| 22 | UX | The note tool shows "A note needs some text" while the box has text (seen again during re-testing, after pressing Enter; **Finish** saves it). |

![Server setup text shown to a visitor](shots/storage-message.jpg)
![The import error is off the bottom of the phone screen](shots/phone-error-below-fold.jpg)
![Overlapping speed labels](shots/phone-overlap.jpg)

## What worked

- Times with explicit offsets stayed correct across the date line, and Japanese and Arabic titles rendered.
- HTML and script placed in a title or caption showed as text on the card and the slide, and did not run.
- The embed panel gives ready-made iframe code for the sample view.
- A dead story link gives a clear message with a retry and a way to the sample.
- Broken GPX and CSV files get understandable errors, and good files in the same import still load.
- A 60,000-point track loaded in under 2 seconds and held 30 fps in headless Chrome.
- Scenes, notes and captions are stored in the browser and come back after re-importing.

## Not covered

- Real headsets, phones and screen readers (I checked names and focus in the page only).
- Connected Companion Memory and sign-in.
- Media upload with object storage, and reconstruction.
- MCP tool calls (I read the `compose` tool's code only).
- Placing the embed code on a page.
- Offline and installed-app behavior, audio narration, desktop and mobile shells, Street View and 3D buildings.

## Suggested order for what is left

1. **Finish keeping work safe:** save imports in the browser (1). It reverses a deliberate choice in `useImported.ts`, so it needs your call.
2. **Close the loop:** sharing (6), captions on slides (21), clean KML text (9).
3. **Open the front door:** photos (7) and authoring from scratch (8). These are product decisions and larger work.
