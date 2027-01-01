# Changelog

Notable changes to Companion Atlas. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/); dates are UTC. This project
follows [Semantic Versioning](https://semver.org/) from 0.2.0 on. Each release is a
git tag `vX.Y.Z` (`v0.1.0` and `v0.1.1` predate this policy) and sets the same
version in every `package.json`, in `viewer-react/desktop`, in
`viewer-react/mobile/ios/version.xcconfig`, in `viewer-react/quest/twa-manifest.json`
and in `server/src/version.ts`. A test compares them.

## 1.0.0 — unreleased

The first version for the app stores: iPhone, iPad, Android, Meta Quest, macOS and Windows, with downloads for Linux, next to the web.

### Added
- **A realistic sky.** Blue air and haze from orbit down to the street, clouds with depth, sunlight on open water, and city lights on the night side. Clouds, fog, rain, snow and lightning follow the weather report for a visit. In VR the globe has city lights, light on the water and the shadows of clouds. **Realistic sky and clouds** in Map > Display switches it off, and the device remembers that. A device that cannot draw it keeps the older sky, and reduced motion leaves out lightning.
- **Your own map.** "Start my own map" opens an empty map. Its notes, drawings, scenes and files stay on the device and are there at the next start. The phone apps keep a second copy, except of files over 5 MB, because a phone can clear a web page's storage.
- **Several files on one map.** A story file keeps its title, its scenes and the scrapbook you made from it when you add map files beside it. The scenes of several story files come together on one map, called "My map". Your map has one scrapbook. What you collected, and what your scenes show, stays with its place when you open a newer version of its file or a copy that you exported. While its file is not open, the scrapbook lists it with your words, and you can remove it there. What you collected with an earlier version is in it once its file is open.
- **KMZ files.** Atlas opens what Google Earth and My Maps export, without unzipping it first.
- **Places without a date**, as most map files have them, show their names on the map. A press on a pin, line, area or track opens what the file says about it, and Memories and the search list them.
- **Saved journeys open again.** After an import from Companion Memory, Import & export offers every journey that you saved there.
- **Undo** after you delete a scene, clear the scrapbook or take a memory out of it.
- **Files, sharing and Back in the apps.** Exports go through the share sheet on iPhone and iPad and the file picker on Android, links through the system's share sheet, and KML, KMZ, GPX and GeoJSON files open in Atlas from other apps. Android's Back closes the top panel.
- **About Atlas**, with the privacy policy, support, map, weather and photo credits, software licenses and the version.
- **Delete everything on this device**, in About Atlas. An account on a Companion Memory can be deleted from the connected view, and its only administrator is asked who takes over.
- **Report this story**, for a story that somebody shared.
- **Straight into VR.** `/headset/` opens Atlas in VR on a Quest 3 or 3S, and the new Quest app shows that page. Waiting, an empty Memory and a lost connection are said inside VR, each with something to do next.
- **Every control in VR is also a row** in the list on your other hand: recenter, next and previous stop, play, route, comfort settings and leaving. The list works with controllers, with hands, and by looking and pinching. The comfort settings let you choose the hand that points. The way out is also in view beside the globe, and on every message with something to choose.
- The installed web app opens KML, KMZ, GPX and GeoJSON files in Chrome and Edge on a computer, and the window that installs it shows pictures of Atlas.
- The desktop app opens map files from the file manager, has a menu bar and remembers its window. On the Mac it asks where to save an export. On Windows the installers make it the default app for these files. There are ARM64 builds for Windows and Linux.
- **A credit for your own layers.** The form that adds a layer has a field for it, and the map shows it.
- The Atlas server can delete an uploaded file, a story with its files, and everything it keeps for an account.
- **The way you went between scrapbook stops.** When both stops come from Companion Memory and its location history has the points between them, the journey follows those points instead of a straight line. The leg shows the mode that the history recorded, such as Train from a Google Timeline import. What you choose for a leg still wins.

### Changed
- **The maps come from EOX.** Satellite, streets and terrain need no key now. Esri asks for an account, which an app from a store cannot carry; set `VITE_ARCGIS_API_KEY` to use Esri's pictures. OpenStreetMap's own tile server and CARTO's dark layer are gone. The satellite map ends at ten meters a pixel, so journeys and searches stop a little higher, where it is sharp.
- For nearby places, Wikipedia learns the place of the memory to about a kilometer instead of 100 meters. Each article comes with a short description.
- **Places are looked up only when you ask.** Typing in the search box looks through the memories on the device. "Look up … on the map" and "Find the address" say where they send it. With **Places** chosen, words are looked up as you type.
- **"Connect with Companion" loads up to 2,000 memories** instead of 200, the newest first. When a Memory has more, Atlas says how many.
- The choice between Private, Household and Public is gone from the scrapbook. Companion Memory shows what Atlas saves only to you, whatever you chose.
- **Signing in from a phone lasts.** The Companion approval opens over the app and stays for as long as you open Atlas at least once a week. It needs Companion Memory v2026.12.15 or later. After a password sign-in, a Memory from v2026.12.1 on gives the phone a key of its own. "Disconnect" ends it on the server too, and so does a new sign-in. Atlas says so when it could not.
- "Show my location" takes the map to you once. After that only the dot moves.
- On Android 12 and later, Atlas asks for an approximate position. Only nearby alerts ask for a precise one, when you turn them on.
- The map draws 8 times a second while nothing moves and 30 times while clouds drift, which saves battery. Any touch, key or movement brings back full speed at once. When a moving map runs slowly, Atlas gives up detail in the clouds first and sharpness second.
- When the map stops with an error it says so and offers to reload, or to open without the files you added. It then lists those files, to remove or to put back. "Remove all" asks before it takes several files off your map.
- Keyboard shortcuts can be switched off in Map > Display.
- The iPhone and Android apps have the same icon as the web app.
- The headset view no longer downloads the map's engine, which was three quarters of its code. Controller models come from Atlas and not from another site, and the emulated headset for developers is out of every build.
- The desktop app has a new identity, `com.companionintelligence.atlas`, so it starts empty, and it replaces an earlier pre-release. On Windows and Linux, open the old one and save your scrapbook with **Export story JSON** before you install this one. On a Mac the old version cannot save a file. Rename it in Applications before you copy this one there, and keep it as long as you need the map you made in it.
- The website needs Safari 16.4, Firefox 121, or Chrome or Edge 111. iPhone and iPad need iOS 16.4, Android needs Android System WebView 111, and the Mac app needs macOS 13.3.
- The Android test builds had a throwaway key. Uninstall one before you install this version, and connect once more. That deletes what you made in it.
- **For servers.** Compose stores uploads in RustFS instead of MinIO, whose free images stopped getting fixes, and needs a login that you choose. Files in an old MinIO volume stay there, so copy them yourself. The API image runs as its own user. The MCP server on stdio keeps its stories in the file that `ATLAS_DB_PATH` names, where the API can open them. It needs Node.js 22.13. `hub/` is gone: Hubs install Atlas from the Marketplace. The hosted API keeps up to 1 GB of uploads per account and limits how often an account can change something.

### Fixed
#### Journeys and scenes
- "Play journey" stopped the map on iPhones, and on other phones whose graphics lack one kind of blending, as soon as a stop had clouds.
- A guided journey over a map without scenes flies as near to each stop as the next one allows. Every stop was seen from 90 km up, so the places of one city looked alike.
- What you export while a journey plays holds each of your scenes once, and a guided journey started from it keeps to the scenes chosen for it. The drawing tools close when a guided journey starts, and the scrapbook no longer counts a scene that you deleted.
- The guided journey plays a map that holds only scenes of your own. The time bar reaches the dates of a file that you open over a Memory.
- The scrapbook that you make from a linked story stays with that link.
- A scene made from a memory has its pin at that place. It could be thousands of kilometers away.
- A journey that you save or download has the pictures of all your scenes. Those of scenes that are no stops in it were missing.
- A very long scene text no longer stops the guided journey.
- A guided journey that you start from the last memory begins at the first one. It showed the last scene and stayed there.
- A story opened from a link begins with its title, its first stop and all its places in view. It opened on the card of the last stop, and its title was nowhere to be seen.
- A journey with a stop that has no date, or with a single date, plays from slide to slide and leaves no stop out.
- The guided journey shows the caption that you wrote for a stop. Only the scrapbook's own journey did.
- A photo that you add to a scene lands at the place in view. It could land where the camera stood, far outside the picture.
- Every layout of a scene fits every screen. On phones the cards of "Card below" and "Split" lay under the clock, and on all devices a box cut off the words of a full-screen scene.
- The name of a journey has the dates of its cards. An evening in California counted as the next day.
- You type the "Moment" of a scene in the local time of its place, and the field says which time that is. It used the clock of your device. The hour stays when you frame the view somewhere else.
- When the sound of a scene has ended, its button plays it again. It went on offering a pause.
- Two windows with the same scene both show what you wrote last. The next letter in the other window brought the old text back.
- A caption that you have not saved is still there when you open the memory again.
- When this device has no room for what you draw, write or collect, Atlas says so, and how to save it. It was gone at the next start, without a word.

#### The map
- The view of all places of a trip around the world faces the stop on the time bar, and shows as many of the others as it can with it. It could face an empty ocean at night.
- Seen at a slant, the land no longer falls into lighter and darker squares.
- After a slow start, the globe gets its offline map as soon as that has loaded. It stayed without one until the next start. On a device that is busy with the first drawing, Atlas no longer gives up on satellite pictures that have arrived.
- What you open or choose before the globe is there stays, and the map goes to it: a memory, a photo, a place, a list, a panel, a time on the time bar, a speed, a flat map or a guided journey. What you close by then stays closed. On a slow device it was gone again once the globe came up, and a file chosen at that moment was lost.
- A nearby alert that starts Atlas opens its memory. Atlas used to open as always, somewhere else.
- **Fit all** keeps every place clear of the menu, the title, an open card, the bars and the header of an embedded map, in all three projections. The end of a route from north to south used to lie under the time bar, and on a phone the flat map of a journey around the world stood to one side. It also goes closer to a small map, which was never shown from less than 35 km.
- Hundreds of memories in one town no longer melt into a black spot. Pins that have no room come out as you go closer. In such a town the route leaves out the ways from stop to stop, and a way that you took often is drawn once. A scrapbook keeps every connection.
- Clouds look like clouds. They were ellipses full of fine lines.
- The line of a journey and the dot that travels along it stand out on a light map too.
- On the flat map with height, Fit all, "Point north" and "Tilt" keep the place that you look at. Changing the projection keeps the title and the photo cards, and shows the whole map again. A journey that reaches a stop in the meantime goes there afterwards.
- Photo cards on the globe no longer slip under the title of the journey, the map's buttons or the notice that the satellite picture is unavailable, and cards within one city say what each photo shows.
- The North Pole no longer looks like a hole in the map.
- "Earth today" was empty for every day after November 2, when the satellite behind it stopped sending pictures. It now uses the next one.
- NASA's daily pictures, in "Earth today" and in the daily layer, show the day at the memory's own place. One stop in ten of the sample journey had the day before or after.
- A layer from the catalog that you added with an earlier version gets today's dates, sharpness and credit.
- A layer that does not load says so, with what to check.
- The address and credit that you typed for a layer are still there after a look at the catalog.
- The map's credits are easier to read over light ground, and a place search no longer lists a city twice. It also finds postcodes and house numbers, and says when it could not ask.
- The switches for notes, pins, outlines and areas also work for what a file brought. Layers that you hid stay hidden while a journey plays, and a 3D layer from a file can be removed.
- A pin, line or area drawn from far away was saved more than a kilometer below the ground.
- A click on a note opens all of it without the drawing tools.
- A note whose place you choose first waits there for its words, and Enter or **Place note** puts it down. Atlas went on asking for words that you had already written.
- A line between places on opposite sides of the Earth, such as Spain and New Zealand, is drawn. It never appeared, and neither did any line after it.
- Numbers that cannot be right no longer stop the map: a height of 1e15 meters, a view from absurdly far away, a picture overlay whose north lies below its south, or a story with its places in meters instead of degrees.
- When the map cannot run, as in a browser without WebGL, you can carry on without it. The lists, the search, the scrapbook and the slides still work, and a layer that stops the map can be turned off there. A layer that is off is not loaded.
- Names in Arabic, Hebrew, Persian and Urdu run from right to left on the globe, and the letters of Arabic, Hindi, Khmer and Burmese join as they should. They stood backwards or came apart.
- The name of the memory that you chose is cut after 40 characters on the globe, or after 20 in Chinese, Japanese and Korean, whose characters are twice as wide. A longer one ran off both sides of a phone. The card has all of it.
- Opening a second file no longer makes the lines and areas of the first one disappear.
- Areas from files and shared stories have their outline, in its color and width, and around their holes too. It was missing or as thin as a hair.
- The dot of a long flight stays on its line. It cut through the Earth.
- Shapes across the date line or around a pole are measured and labeled correctly.
- Maps with many routes and trails, or with a detailed coast, take far less memory.

#### Map files and exports
- A recorded walk, ride or flight shows its whole way as soon as its file is open, and in full color the part already traveled. It opened as a single dot. No straight dashed line runs beside it between stops that it passed, also when it was paused on the way.
- Walks, routes and places whose file gives elevations lie on the map. In the mountains they hung high above it. Flights keep their height.
- What you drew no longer appears twice when you open an export of your own map, play a journey or open a story that holds it.
- A file that you open while a journey plays ends the journey and shows on the map, and so does an import from Companion Memory. Both seemed to do nothing.
- An export made while a journey plays keeps the photos that are stored inside it. For a story made only of scenes, Atlas says that KML can't hold them, instead of saving an empty file.
- Notes from two maps no longer replace each other when you bring one map into another, and two open windows of Atlas keep each other's notes, scenes and layers.
- Two files no longer hide each other when their names are dates or in a script such as Japanese or Cyrillic, when they have the same name, or when their places carry the same ids.
- A map that you exported with a saved view opens with all its places, not only that view. A view that you saved also has a place on the map and in VR.
- A very long track, such as a day and a half with a point for each second, no longer stops Atlas, and recordings of a few hours no longer slow the map.
- A story opened from a link stays apart from your own map. It showed your notes and scenes, and what you drew on it went into your map.
- When one of several files cannot be opened, Atlas says which. KML files whose tags have a prefix open.
- Files that you open over a connected Companion Memory or a linked story go when you close or reload Atlas. The map and Import & export now say so. Import & export also names your files right under the button. With a Memory connected, a long form stood in between, so choosing a file that Atlas can't read seemed to do nothing.
- A file that is no map, and a story from a newer version of Atlas, get a message that says so. They came in as an empty map. A story with a place that is not on the globe names that place.
- Descriptions in KML, GPX and GeoJSON files show as words, with their line breaks and the addresses of their links. They showed as HTML code.
- A KML recording with pauses opens, with a track for each part. It was left out. A KML file whose descriptions hold unescaped tags came in empty.
- A file whose places all share one id opens quickly. It could take minutes.
- Words with `<` or `&` in them show correctly in Google Earth after an export, and a photo's caption keeps its line breaks.
- An exported journey of May 1–3 is no longer called "may-13", and the name of a file keeps the letters of every script.
- A GeoJSON file in meters no longer scatters its places over the globe. When none of the places in a file is on the globe, Atlas says how to export the file again.
- KML files with spaces beside the commas of their coordinates, or with one place on each line, show in the right spot. Their places were on the equator. GPX points with a longitude above 180 degrees are on the map.
- Map files from older programs keep their letters, such as München and São João. KML files in UTF-16 came in empty.
- A GPX recording whose times have no time zone plays as a recording. KML recordings without times, and closed rings, show as lines.
- KML files keep more of their look: the colors of projects from Google Earth on the web, a shared style beside a small one of the place, areas without a fill, and lines beside a hidden outline.
- Saved places from Google Takeout have their names, and those without a location are no longer pins in the sea off Africa.
- Areas in GeoJSON files with elevations lie on the ground, and a height that means "no data", such as -32768, counts as none.
- `1200` beside a date in a GeoJSON file no longer makes it the year 1200. The place has its day, without the hour.
- A story with an area from a GeoJSON file that gives its opacity in percent opens again after an export.
- An exported KML file keeps a day a day, without an hour that nobody wrote. A time span without an end stays open, and an area without colors of its own keeps its white outline.

#### Dates
- A map whose places and recordings share one time zone shows their local time in every view. Without an open memory, the time bar showed UTC.
- A date before the year 1000 or after 9999 no longer stops Atlas. One such place in a file, a linked story or a connected Memory was enough, at every start. Now you see "Aug 24, 79" and "Mar 15, 45 BC".
- A date that only means that there is none, such as 0001-01-01, 0000-00-00 or 12/31/9999, no longer puts a place in the year 1, 2001 or 9999.
- A date without an hour is that day everywhere. In the Americas it was shown on the day before, with an hour that nobody knew.
- Photos and named places without a date are on the map, in Memories, in the guided journey and in VR, after the dated ones and marked "Date unknown". They were left out without a word. A map without a single date says so on the time bar, where **Previous** and **Next** go from place to place.
- A time without a time zone, as cameras and many files write it, is the local time of its place. It was read in the time zone of whoever opened the file.
- A map with thousands of dated places no longer freezes Atlas when you open it.
- 01.05.2024 is May 1. It was January 5, and 13.05.2024 was lost. Dates that ArcGIS and lists of earthquakes write as numbers are read. "Pier 39" is no date any more, and neither is a day that does not exist, such as 2023-02-29, with which a story could fail to open in Safari.
- Something from a file that is dated to a single day shows on the map on that day, and the last day, month or year of a span counts. So does the last day of a layer that is only there for some days.
- The date picker has a day without an hour on that day, and reaches it. With a memory from the other side of the world open, it could offer the day before and then refuse to go there.

#### Companion Memory
- Photos and videos from a private Memory stopped opening after five minutes. Atlas now asks the Memory for a new link, in VR too. Photos imported from a Memory open again too.
- **Saving a journey again updates it in Companion Memory**, and so does exporting a map again. Memory kept the first version while Atlas said that it had saved. What you deleted in Memory comes back when you save it again, and what you changed there stays as you changed it. A journey with places from a file is added once more if you saved it with an earlier version, or if one of those places has changed in the file since.
- **Files no longer mix up each other's places in Companion Memory.** Two files with the same name did, and so did two stories whose places have the same ids. A file with the same name counts as a newer version of the first one: for a place that both have, its text replaces the earlier text.
- An export to Companion Memory has everything from the files you opened. It left out a friend's first note when you had drawn one yourself, because version 0.3 gave both the same id.
- A journey keeps the photos stored inside an opened story file when you save it to Companion Memory, and also when you save it again without that file. When they are too large to send, Atlas saves the journey or map without them and says so. An export that is too large altogether says that too. It blamed the connection.
- Pins and notes without a date have none in Companion Memory either. "Export to Memory" gave them the day of your oldest memory, or January 1, 1970, and after an import they were missing from the map.
- A note reaches Companion Memory with its words. Journeys made only of scenes no longer replace each other there, and a saved journey no longer lies on the map as a pin without a name.
- Atlas offered sign-ins that could not work. "Sign in with Companion" is gone from atlas.ci.computer, because it never opened a Memory. "Connect with Companion" shows only where Companion answers, which a copy of Atlas on a Hub is not yet, and it says why a Memory did not let Atlas in.
- "Import from Memory" brings places as you corrected them in Companion Memory. It brought them as Atlas had sent them. A journey still opens as it was saved.
- After "Export to Memory", the places of a file stay on the map when you remove the file, now from your Memory, as long as they are among its newest 2,000. A map with more than 499 things takes several exports. While Atlas stays open, each one goes on where the last one stopped. Every export sent the same first 499.
- "Import from Memory" goes by the days on the cards. From and To counted days in UTC, so the last dinner of a trip to California was missing.
- A place with only a day goes to Companion Memory as that day, and one on the date line stays there. It was saved near Greenwich.
- When one thing that Atlas saved in Companion Memory can't be read, an import brings all the others and names that one.
- Open a file whose places are already in your Companion Memory, and each place is on the map once. They were all there twice. A place that is the same in two versions of a file is on the map only once, too.
- A time without a time zone reaches Companion Memory as the hour at its place. Each Memory read it in a time zone of its own.

#### Phones and tablets
- On a phone held sideways, a guided journey keeps clear of the camera. "Use offline map" no longer hides behind an open memory.
- On a touch screen, a tap close to a pin opens it. The cards of places and notes are as wide on a phone as their text needs.
- Map credits show in full on phones, and the controls keep clear of them.
- On an iPhone or iPad, one tap is enough to go from the Map panel to another button. Buttons no longer stay lit after a tap.
- The date and time fields no longer overlap on an iPhone.
- The keyboard closes when you sign in, add a layer or search for an address. It covered the answer, such as a wrong password.
- On a phone, your location and what Atlas says about it stay in sight. They could lie behind an open card or panel.
- Drawing works on a phone: the panel is smaller, "Finish" stays in sight, and closing the panel keeps a pin, line or area that is complete.
- Exports did nothing on iPhone, iPad, Android and the Mac.
- Fields and buttons are large enough for a finger, and a phone on its side keeps its title and controls. That includes older Android devices whose screen also takes a pen: Atlas took them for a computer with a mouse.
- The scene editor and the "Add a note" tool work on a phone.
- When Android ends the globe to free memory, Atlas opens it again instead of closing, with the file you opened in the meantime.
- Nearby alerts come as one, which counts the memories around you and opens the nearest. Every memory used to send its own.
- "Show my location" notices when you switch Location on for the phone afterwards. The phone apps also stop reading your location when Atlas loads its page again, which could go on until you closed the app.
- Saving a photo with a long press no longer closes the iPhone app.
- A map file opened from another app is added once. GeoJSON opens on iOS 16 and 17, and GPX and GeoJSON shared from other Android apps reach Atlas.
- Android phones and tablets could open the headset view instead of the map.
- The phone apps follow the text size set on the device, up to 200 percent on Android and 160 percent on an iPhone or iPad. They stop earlier where the page would run out of room. Titles, buttons and messages no longer lie over each other or out of reach.
- The phone's clock and the name Atlas can be read over snow, sand and light maps.
- Messages about missing pictures, an import, a flight or your location no longer cover the title, the menu or an open memory.
- With a finger, the handles of a chosen shape and "Measure between: Pins" also respond right next to the spot.

#### Desktop, search and sharing
- Captions from your own Ollama work in the desktop app. On Windows, Ollama first has to allow it: set `OLLAMA_ORIGINS` to `http://tauri.localhost` and restart Ollama. Only one copy of the app runs, so two can no longer overwrite each other.
- "Nearby memory alerts" can be turned on in the Windows app.
- Links and embeds copied in an app opened nothing on another device.
- Place search failed in every language but English, German and French.
- Place search goes to the United States, New Zealand, Fiji, Norway and Tokyo themselves. It ended on the other side of the globe or out at sea. A continent or an ocean shows as a whole, and a far city is found while a memory is open.
- In the search box, the Enter key that accepts a word in Japanese or Chinese no longer opens the first result. The box stays quick on a map with thousands of memories.
- With the keyboard or a screen reader, you stay where you were when a panel closes, a lookup ends or something is removed, and "Show more" takes you to the first new row. The focus went back to the top of the page. Escape closes one thing at a time, and now also the scrapbook, People, Scenes and Import & export. A line or area that you are drawing keeps its points until nothing else is open, and Enter presses the button that you are on. The Tab key reaches "Play journey" right after the menu, no longer behind the whole map.
- An address that does not exist answers 404 instead of the viewer.
- When Atlas cannot start, it blames the connection only when there is none.
- The size fields of Share > Embed take what you type. They jumped to 320 at the first digit. The Share panel stays on the screen with the largest text.
- An empty check box in Map > Display no longer looks filled, and the photo viewer keeps the line breaks of a caption.

#### VR
- The globe turns in time when a journey is about to leave the side you see. The sample trip began behind it, and flights across an ocean went out of sight. Turn the globe by hand, and it stays where you put it.
- A short trigger press in VR counted twice, so switches flipped back. A pinch on the list also turned the globe, and a list that had faded out still took presses.
- The headset's own recenter button brings the globe and its cards back. A journey, a flight and its sound wait while the headset's menu is open.
- In VR, the card of a sample photo names its photographer and license. The headset page links to the photo credits, the map credits and the open source licenses.
- When a story or the map does not load in VR, Atlas says so and offers **Try again**. It asks for missing map pictures again once the connection is back.
- In VR, a name at a pin no longer hides behind the cards beside the globe.
- After you leave VR or AR, the globe is in front of the page again, at the same stop and time, whichever way you faced. It could be out of sight, and no button brought it back. When the headset ends the session by itself, a journey stops where it was.
- Street View inside VR was black after a visit to a city, until you came close to the ground again.
- A long history no longer slows VR down with thousands of arcs. The arcs of the newest memories are drawn, and a town with many memories is one stop, as on the map.
- Files that you open over a linked story or a connected Memory are still on the map when you come back from VR, also with the browser's Back button. They were gone without a word.
- When this device has no room for the map that VR needs, **View in VR** says so. It seemed to do nothing.
- On the VR page, the keyboard focus stays in place when you close Controls, Connect memories or a caption, and while Atlas waits for the headset.

#### Servers and assistants
- Videos uploaded to Atlas play on Apple devices, and two changes made to a story at the same moment are both kept.
- `ATLAS_CORS_ORIGINS` matches the phone and desktop apps, and no longer accepts `Origin: null`.
- Layers, photos and clock changes that an assistant sends at the same time are all kept. Some replaced each other, and two photos could share one id. A server without `ATLAS_VIEWER_BASE_URL` links to the viewer at port 4174, where it runs.
- An assistant can make a map from Companion Memory. It passes the memories on as it found them, and their places, dates, captions and previews stay. Composing such a map always failed.
- Publishing a story saves a copy to Companion Memory, and the answer says whether that worked (`savedToMemory`, `memoryError`). It saved nothing and did not say so. Atlas cannot send the link to anybody yet, and the answer says that too (`"notified": false`).
- `atlas_query_memory` uses the words it is given and finds up to 500 memories instead of 100. A search until a day, month or year includes all of it.
- The server refuses a time, a place or a visibility that would make a story unreadable. One scene with a time in words closed the whole story to everybody.
- Composing a story again, over the API or through an assistant, keeps the scenes that you wrote. It deleted them. Only the scenes that it made itself are made again.
- A scene that an assistant adds with a photo, and without a camera, has its pin where the photo was taken. It was nowhere on the map.
- The answer of the API names the fields that it does not know (`ignored`). A scene sent with `lat` and `date` lost its place and its date without a word.
- When a server takes no photos or videos, Atlas says just that. It showed the instructions meant for the person who sets up the server.
- WebM videos, and videos with a signed address, are added to a story as videos.
- `docker compose up viewer` passes the `NODE_AUTH_TOKEN` of your shell on to the build, which failed without it. `VITE_MEMORY_TOKEN` and `VITE_MEMORY_API_KEY` are gone from Compose, because a build with either one always stopped. The development stack starts from a fresh clone.
- The viewer reads `viewer-react/.env`, and Docker Compose reads `.env` in the root of the repository. The README named only the second. In `.env.default`, no comment stands behind an empty setting any more, because Compose took it as the value.

### Security
- A token or API key leaves the address bar once Atlas has read it, and share links and embed code never carry one.
- A photo loses its place and camera details before it is uploaded.
- A phone's sign-in stays on that phone, and an app that was deleted and installed again does not have it. On Android it is never saved without encryption.
- A page that another site frames is treated as an embed: it opens the shared story and nothing else.
- Credits that come with a story, a layer or a 3D model are shown as plain text, links and small pictures.
- A shared story cannot name a map layer that has Atlas prepare millions of squares and stops it.
- Unlisted stories no longer show in other people's lists, and a shared story no longer says whose account it is, for photos uploaded from now on.
- An Atlas server that has a Memory key of its own (`CI_MEMORY_API_KEY`) no longer uses it for the requests of people who signed in. Without a sign-in service set, the server answers only the computer it runs on, unless `HOST` says otherwise.
- After "Show my location", Atlas does not remember a map view near you.
- The pages run only the scripts that come with Atlas. The website sends security headers on every page, and asks Cloudflare not to add its measurement script.
- A KML layer that comes with a story or a file is not told where you look. Only one that you add yourself learns which part of the map you see when it loads.
- Cesium 1.148.1 (DOMPurify 3.5.1) and Vite 7.3.8. Capacitor 8.7.2 in the phone apps, and Fastify 5.12.10, Hono 4.13.28 and ExifTool 13.69 in the server, all with security fixes.

### Releases
- Signing, uploading, publishing and deploying run only from `main`, never with a throwaway Android key, and `:latest` moves only for the newest release. An image is published only under the version it contains. Every action is pinned to a commit.
- Every app and the website carry the licenses of the software in them, and name the sources of the photographs, the globe picture and the weather data. The Quest app opens the website, which lists the software of that package too.

## 0.3.4 — 2026-12-23

### Changed
- The Atlas server accepts only post-quantum (ML-DSA-65) Companion tokens, and asks Portal for one at every sign-in. Someone already signed in signs in once more. For a Portal without an ML-DSA-65 key, set `PORTAL_ML_DSA_REQUIRED=off`.
- Sign-in no longer asks the Memory which kind of token it takes, or falls back to the older kind. Companion Memory requires ML-DSA-65 from Atlas since 2026.12.22.

## 0.3.3 — 2026-12-21

### Changed
- Sign in with post-quantum (ML-DSA-65) Companion tokens when your Memory accepts them. Atlas reads the Memory's `/api/health` before sign-in and asks for one only when it is listed; otherwise sign-in is unchanged. If the Memory refuses one, Atlas uses the older kind of token for that Memory for 24 hours.
- The Atlas server checks ML-DSA-65 Companion tokens as well as Ed25519 ones.

## 0.3.2 — 2026-12-17

### Added
- Explore a 300-stop trip around the world with a calendar, photo search and sourced place descriptions.
- Check hourly station reports for a visit and draft a caption from the photo and place details. Personal weather and nearby place lookups are optional.
- In connected Memory history, use **Adjust time** to preview a camera clock correction for one photo or a day. The original records stay unchanged.

### Fixed
- Keep the map zoomed in when stepping between nearby photos at the same scale in XR. Recenter without losing the current visit, and show when the headset is waiting for permission.
- Show the historical local time at each stop and keep sunlight and weather aligned with the photo across the map, scrapbook and WebXR.
- Restore the selected photo when returning from VR, even when two photos share a timestamp. Enable playback once the globe is ready.
- Hide pins behind the globe and keep visit controls within reach on smaller screens.

## 0.3.1 — 2026-12-16

### Added
- Choose Install Atlas from More tools or XR Controls for the browser install prompt or instructions for your device.

### Fixed
- Return to the map from an empty XR history or renew an expired Companion approval.
- Keep photos, the selected stop and the timeline aligned when switching between the map and WebXR. XR playback now follows the journey clock.
- Account for recorded time at a stop when estimating travel. Give short journeys enough time to play.
- Load signed Memory photos through the gateway, preserving their signatures.

## 0.3.0 — 2026-12-16

### Added
- Scrapbook playback estimates travel between dated stops. Follow the route in 3D,
  scrub in either direction and correct or hide an estimate in the editor. Saved
  stories carry explicit choices. The XR overview respects hidden connections.
- Marketplace servers can save satellite imagery for local use in the browser
  and WebXR. Downloads and deletion require a map operator key. See
  [Offline maps](docs/OFFLINE-MAPS.md) for coverage and access limits.
- **Store builds from CI.** `mobile-release.yml` (manual) builds an App Store IPA and a Google
  Play app bundle: unsigned by default, signed with `mode=sign`, and sent to TestFlight and
  Play's internal testing track with `mode=upload`. The Xcode version is an input, so a run can
  use the iOS 27 SDK.
- **Signed desktop releases.** `native-release.yml` takes `sign`: Windows installers and app
  signed with Azure Artifact Signing, the macOS app and `.dmg` signed with Developer ID and
  notarized, and the APK signed with the upload key. Unsigned Windows and macOS files end in
  `_unsigned`.
- **Release checks.** App bundles and APKs are checked for 16 KB page alignment, and the helper
  scripts under `scripts/ci` have tests (`npm run test:ci`, also run by `build.yml`).

### Changed
- **Publishing is asked for.** `native-release.yml` creates a tag and pre-release only with
  `publish=true`, `deploy-cloudflare.yml` migrates and deploys only with `deploy=true`, and
  `publish-image.yml` pushes only with `publish=true`. Without them each run builds and reports.
- The image jobs of `publish-image.yml` run on `ubuntu-24.04`.

## 0.2.2 — 2026-11-22

Supersedes 0.2.1, which was merged to `main` but never tagged, built or deployed. Its six
accepted production advisories are fixed here, so nothing is accepted for this release.

### Changed
- **Version 0.2.2** in every package manifest, the desktop app (`tauri.conf.json`, `Cargo.toml`),
  the iOS and Android builds (`MARKETING_VERSION` 0.2.2, build 4), the Hub manifest
  (`hub/config.json`) and the server's `/healthz` and MCP version strings.
- **The Node API's object store uses the AWS S3 SDK** (`@aws-sdk/client-s3`, path-style) in place
  of the MinIO JavaScript client. The `S3_*` variables are unchanged. The store has a unit test
  against an S3-shaped endpoint (`server/test/object-store-s3.test.ts`), and was checked against an
  S3 emulator during release QA.
- **zod 4.6.7** in `packages/story-schema` and `server` (was zod 3). `z.record` now takes its key schema.
- **fast-xml-parser 5.12.1** in `packages/story-schema`, for KML parsing (was 4.x).
- **The Hub manifests match CI-Hub's schemas.** The app declares `available`. The agent intents are
  named `atlas.createStory` and `atlas.publishStory`, because CI-Hub's action names take no hyphen.
  The compose file is `schemaVersion` 2 with environment as a list, and no longer sets
  `VITE_ATLAS_API`: the viewer reads it only at build time.
- **`publish-image.yml` publishes the API image as well as the viewer.** `companion-atlas-api` is the
  image `hub/docker-compose.json` names, and no workflow published it before. Both images are built,
  smoke-tested and pushed.

### Fixed
- **The production dependency audit is clean.** `npm audit --omit=dev` reports no advisories. The
  six accepted in 0.2.1 (`zod`, `minio`, `query-string`, `decode-uri-component`, `stream-json` and
  `fast-xml-parser`) are gone: the MinIO client, with its query-string 7 and stream-json 1 tree, is
  no longer in the server.
- **The production build refuses Companion Memory credentials.** `VITE_MEMORY_TOKEN` and
  `VITE_MEMORY_API_KEY` are inlined into the public bundle, so the build now fails if either is set,
  unless `ATLAS_BUNDLE_MEMORY_CREDENTIALS=1` says so on purpose (`viewer-react/vite.config.ts`).
- **The root `npm test` runs the story-schema tests**, which it did not before.
- **Stale status in the docs.** `docs/INTEGRATION.md` said nothing calls the SPA sign-in (the load
  screen does) and that `vite build` cannot run from a checkout (the CI-Common submodule resolves
  it). The store checklist now records the avatar as removed and the camera, microphone and
  location strings as present.

### Known issues
- Companion Memory connected mode has not been run against a live CI-Portal and CI-Server.
- The Hub install has not been run. The manifests validate, and the API image boots and answers
  `/healthz`. Uploads are off in a Hub install, because the viewer image is built without `VITE_ATLAS_API`.
- Store submission still needs the owner's privacy policy and support URLs, the permanent bundle
  identifier, signing and notarization, and the iPad decision (`viewer-react/mobile/STORE_SUBMISSION.md`).

## 0.2.1 — 2026-11-22

### Changed
- **Version 0.2.1** in every package manifest (`package.json`, `viewer-react`, `server`,
  `packages/story-schema`, `viewer-react/mobile`, `viewer-react/desktop`), the desktop app
  (`tauri.conf.json`, `Cargo.toml`), the iOS and Android builds (`MARKETING_VERSION` 0.2.1,
  build 3), the Hub manifest (`hub/config.json`) and the server's `/healthz` and MCP version strings.

### Fixed
- **Nearby alerts keep memory names off the screen.** A nearby alert can show on a locked
  screen, so its text named the memory. The body now says only that a memory is within the
  radius, and the title no longer reaches the notification (`viewer-react/src/location/logic.ts`).
- **The viewer image build passes the npm token.** The image job ran `docker build` without the
  token that `viewer-react/Dockerfile` reads as a BuildKit secret, so `npm ci` got a 401 for the
  `@companionintelligence/*` packages. The step now passes `GITHUB_TOKEN` through `--secret`
  (`.github/workflows/build.yml`).

### Known issues
- The production dependency audit (`npm audit --omit=dev`) reports six advisories with no fix inside their current version ranges: `zod`, `minio`, `query-string`, `decode-uri-component`, `stream-json` and `fast-xml-parser`. They are accepted for this release and tracked for the next one.

## 0.2.0 — 2026-11-15

### Added
- **Desktop and Android pre-releases.** `.github/workflows/native-release.yml` (manual
  dispatch, tag input) builds the desktop installers and a release APK from one commit and
  publishes them as a GitHub pre-release with `LICENSE.md`, `THIRD-PARTY-NOTICES.txt` and
  `SHA256SUMS.txt`: Windows NSIS and MSI (unsigned), one universal macOS DMG (ad-hoc signed,
  not notarized), and Linux `.deb` and `.rpm` built on Ubuntu 22.04 (no AppImage, which would
  bundle LGPL libraries). The APK is not debuggable and is signed with the upload keystore when
  the `ATLAS_UPLOAD_*` secrets are set, otherwise with a throwaway key (`android_signing`).
  No build carries a `VITE_*` key. Desktop Build gains the Linux job and the universal macOS
  build. Versions: desktop 0.2.0, Android 0.2.0 (build 2). The desktop shell now resolves at
  all (its tauri-build pin named a release that does not exist), sends new-tab and off-site
  links to the system browser, keeps inline styles allowed under its CSP and skips the service
  worker. It is demo only for now: no Companion Memory connection and no sign-in.
  `scripts/third-party-notices.mjs` lists what the apps carry from the lockfiles (npm, Cargo,
  Gradle; for the desktop app, the crates `cargo tree` resolves into each target's executable,
  without the ones only build scripts and proc macros use), regenerates `THIRD_PARTY.md` and
  `NOTICE.md` (including the MPL-2.0 crate `option-ext` and where its source is, and
  Microsoft's WebView2 loader, which the Windows app links in), and writes the notices into
  each app. The bundled sample journey no longer points at the placeholder host
  `tiles.example.com`.
- **Device location and nearby memories (foreground only).** Two toggles in the top bar.
  "Show my location" tracks the device position while the app is in the foreground and
  draws it on the globe. "Nearby memories" raises a local notification, once per memory per
  session, when a located memory is within 300 m. Positions stay in memory and are never sent
  to a server. Permission is asked only from these toggles. The native shells use
  `@capacitor/geolocation` and `@capacitor/local-notifications` (Capacitor 8), with the iOS
  location usage string and the Android coarse and fine location permissions. There is no
  background location. Logic: `viewer-react/src/location/logic.ts`, tested in
  `viewer-react/test/device-location.test.ts`. Store notes: `viewer-react/mobile/STORE_SUBMISSION.md`.
- **PWA build check and kill switch.** `npm run build` (so the image build and the deploy
  workflow too) now fails when the service worker's files drift: a precached file that is
  missing or outside `/offline/`, a `CACHE` name that no longer matches the fingerprint of the
  precached files (the message names the value to use), or a bundle that no longer registers
  `/sw.js`. `viewer-react/scripts/check-pwa.mjs` does it, from a Vite plugin, and the unit
  tests import the same fingerprint. `docs/service-worker-kill-switch.js` retires the worker
  from the browsers that installed it: copy it over `viewer-react/public/sw.js`, delete the
  `registerServiceWorker()` call, deploy. Its first line tells the build and the tests to stop
  requiring what it has none of — see "Install as a web app (PWA)" in the README.
- **Installable web app (PWA).** `viewer-react` ships a web app manifest
  (standalone, `#041620`, 192 / 512 / maskable icons copied from
  `@companionintelligence/assets` 1.5.1), the head tags that point at it, and a
  small service worker (`viewer-react/public/sw.js`) that shows a static
  `/offline/` page when a page load cannot reach the network. The worker caches
  nothing but that page, its stylesheet and the mark, once at install; the app,
  Cesium, imagery, stories and every Memory or API request go straight to the
  network. It is registered from the bundle in production builds only, and
  skipped in the Capacitor shells and in iframes. The container image's nginx
  config gains `no-cache` for `/sw.js` and `application/manifest+json` for
  `/manifest.webmanifest`. An installed copy starts at `/`, so it loses
  `?memory=` and `?token=` — see "Install as a web app (PWA)" in the README.
  Checked in desktop Chrome only.
- **iOS + Android shell (Capacitor).** `viewer-react/mobile/` wraps the
  viewer-react production build for iOS and Android
  (`com.companionintelligence.atlas`, Capacitor 7). It is a standalone npm
  project, not a root workspace, and is excluded from the Docker context.
  `.github/workflows/mobile-build.yml` (manual dispatch only) builds an unsigned
  debug APK and an unsigned iOS Simulator `.app`. Not store-ready: placeholder
  icons and splash, no signing, no privacy declarations — see
  `viewer-react/mobile/README.md`.
- **Cloudflare deployment (prod).** A single Cloudflare Worker
  (`server/wrangler.toml`, `ci-atlas-prod`) serves the `viewer-react`
  production build as static assets and a REST API shim
  (`server/src/worker.ts`) at `/api/*`, backed by D1 (`store-d1.ts`, in place
  of Postgres) and R2 (`object-store-r2.ts`, in place of MinIO) instead of
  the containerized stack's Postgres/Redis/MinIO. Deploys from
  `.github/workflows/deploy-cloudflare.yml` on push to `main`. Out of scope,
  deliberately: the MCP tool surface (agents keep using the containerized
  Fastify server's `/mcp`) and real 3D reconstruction (COLMAP/OpenDroneMap/
  Nerfstudio need a GPU worker container Workers cannot run) — see
  `server/wrangler.toml` and `server/src/worker.ts` for the full scope note,
  and `server/README.md` for the manual custom-domain step this needs.
- **`.claude/hooks/session-start.sh`** — a Claude Code on the web SessionStart
  hook that inits the `third_party/ci-common` submodule and runs `npm
  install`, so a cloud dev session is immediately buildable/testable. Degrades
  to an actionable warning (never a failed session start) when
  `NODE_AUTH_TOKEN` isn't configured for the private `@companionintelligence/*`
  GitHub Packages.

### Removed
- **The vanilla-TS viewer.** `viewer-react/` is now the only viewer;
  `src/` (the three.js + Cesium control deck), the root `index.html`,
  `vite.config.ts`, `tsconfig.json`, and `Dockerfile` are gone, along with the
  texture pipeline (`scripts/generate-textures.ts`, `materials/`,
  `public/textures`, `public/basis`), the Cesium asset copy
  (`scripts/copy-cesium-assets.ts`), and the doc-screenshot capture
  (`scripts/capture-doc-screenshots.ts`). This completes the
  [`docs/CONSOLIDATION.md`](docs/CONSOLIDATION.md) Phase-1 item that kept the
  vanilla viewer shipping until Resium reached parity.
  - Root `npm run dev` / `build` / `preview` / `test` / `typecheck` (and their
    `deno task` twins) now drive `viewer-react` + `packages/story-schema` +
    `server`. The `vibe:*` scripts, `textures:build`, `cesium:assets`, and
    `docs:screenshots` are gone.
  - `docker-compose.yml`'s `viewer` service is now built from
    `viewer-react/Dockerfile`, which serves on **8080** to match the port
    `hub/config.json` and `hub/docker-compose.json` advertise to CI-Hub. The
    separate `viewer-react` service is gone; host port is 4174.
  - **The pixel-diff visual regression suite went with it.** `tests/visual/*`
    and its baselines only ever covered the removed renderer's deterministic
    `?static=1` path — Resium was never given baselines. Re-establishing them
    is open work. `viewer-react/tests/*.capture.ts` (Playwright *capture*, not
    assertions) is the remaining harness.
  - `docs/ui-guide.md`, `docs/CESIUM-TESTING.md`, and `docs/screenshots/*`
    documented the removed UI and were removed; `docs/architecture.md` was
    rewritten around the one viewer.
  - **CI no longer builds any image.** The root `viewer` and `image` jobs are
    gone with the Dockerfile they built. `viewer-react`'s image cannot build in
    a single-repo checkout because `@companionintelligence/tokens` resolves to
    a path outside this repository, so `hub/docker-compose.json` currently
    names an image nothing here produces. Publishing that package to GitHub
    Packages is what unblocks it.

### Changed
- **Capacitor shell moved from 7.6.10 to 8.6.0** (`viewer-react/mobile`; 7.x loses extended
  support on 2026-12-08). The iOS project builds with Swift Package Manager instead of
  CocoaPods and uses Capacitor's own UIScene delegate in place of the hand-written one; the
  Android project is on AGP 8.13.0 and Gradle 8.14.3. Pinch-zoom is on for both platforms
  (`zoomEnabled`, WCAG 1.4.4). On Android the page now pads itself for the system bars with
  Capacitor's `--safe-area-inset-*` variables (`atlas.css`, `embed.css`), because Capacitor 8
  has no `adjustMarginsForEdgeToEdge`; nothing moves in a browser or in the iOS app.
  `mobile-build.yml` builds the SPM project on `macos-26`. The shell README no longer tells
  operators to add the shell's origins to `CORS_ALLOWED_ORIGINS`: Companion-Memory already
  allows them.
- `3d-tiles-renderer` is now declared by `viewer-react` (it is imported by
  `src/renderers/xr/worldTransform.ts`) instead of being picked up by hoisting
  from the root viewer's dependencies.
- `.env.default`'s viewer block is the `VITE_*` set the React viewer actually
  reads; `ATLAS_VIEWER_BASE_URL` defaults to `http://localhost:4174`.


### Added
- **Consolidation with CI-Earth-2** — Companion Atlas is now the single home for
  the product; the parallel CI-Earth-2 build is superseded and slated for archive.
  See [`docs/CONSOLIDATION.md`](docs/CONSOLIDATION.md) and
  [`docs/adr/0001-resium-viewer-r3f-xr.md`](docs/adr/0001-resium-viewer-r3f-xr.md).
  - **`@companion-atlas/story`** (`packages/story-schema`) — the unified, canonical
    4D `Story` schema (Zod source of truth → generated JSON Schema), consolidating
    this repo's `Story` and CI-Earth-2's `Scrapbook`. Includes normalizers that
    load **either** legacy document shape, the ported **CZML converter**
    (`storyToCzml`, real Cesium `Clock` playback), and `mediaItemsFromMemory`
    (CI-Server Companion Memory → `MediaItem`, ported from CI-Earth-2 PR #8).
    Verified: `tsc` clean + 13 Vitest tests (both historical samples round-trip).
  - **`viewer-react/`** — scaffold of the consolidated viewer (Resium/Cesium for
    desktop+mobile, React-Three-Fiber + `@react-three/xr` for WebXR), consuming the
    unified schema. Not yet built; the vanilla-TS viewer keeps shipping until parity.
  - Root **npm workspaces** (`packages/*`, `viewer-react`).
- **Cesium renderer** (`src/cesium/`) — real Cesium ion World Imagery, World
  Terrain, and OSM 3D Buildings, now the default live-mode renderer behind
  `?renderer=cesium|classic` (see [`docs/architecture.md` §11](docs/architecture.md#11-cesium-renderer)).
  Pins render as proper map-pin icons with a glowing journey route; real
  meters/heading replace the classic renderer's approximated altitude and a
  scripted day/night cycle. Each ion resource (imagery/terrain/buildings)
  degrades independently, with imagery falling back to Cesium's bundled
  offline Natural Earth II raster rather than leaving the globe unpickable.
  `journeyController.ts` extracts the shared journey-playback logic so both
  renderers stay in sync. `cesium.spec.ts` covers it with status-based
  (not pixel-diff) smoke tests, since real ion imagery isn't deterministic.
- Comprehensive documentation set: [`docs/ui-guide.md`](docs/ui-guide.md)
  (every screen/panel/button, with screenshots), [`docs/architecture.md`](docs/architecture.md)
  (mermaid diagrams + reference tables), and a [`docs/README.md`](docs/README.md) index.
- `scripts/capture-doc-screenshots.ts` (`npm run docs:screenshots`) — regenerates
  the documentation screenshot set against the running dev server.
- `LICENSE.md` reference and an accurate, non-open-source license section in
  the root `README.md`.

### Fixed
- The sidebar Environment card's time/weather no longer freeze between pin
  events — the 200ms HUD tick now updates them, matching the environment bar.
- The lat/lon HUD readout now clears on pointer-leave instead of showing a
  stale coordinate after the pointer leaves the globe (fixed on both renderers).
- `?static=1` no longer lets a configured `CESIUM_ION_TOKEN` trigger network
  calls into the classic renderer's `tilesSystem.ts` — deterministic test runs
  must not depend on network access, token validity, or ion quota.
- 14 accuracy/completeness issues found by an independent documentation audit
  (wrong diagram precedence, mislabeled file paths, incorrect ER cardinality,
  misattributed sequence-diagram participants, and an understated auth gap)
  were corrected in `docs/ui-guide.md` and `docs/architecture.md`.
- The two file pickers in the Import & export panel (KML/GeoJSON/story files,
  and photos/video) were unnamed, focusable inputs: axe `label` (critical) and
  two redundant tab stops, one ahead of each picker button (Chromium named them
  "Choose File" from its own default text, so a screen reader heard a duplicate
  of the real button). The hidden inputs now carry `tabindex="-1"` and
  `aria-hidden="true"`; the buttons that open them are the controls.

### Changed
- Product renamed from **Companion Earth** to **Companion Atlas** throughout
  the viewer (page title, sidebar header), package metadata, and agent-facing
  docs. The GitHub repository itself was renamed from `CI-Earth` to
  `Companion-Atlas`. Visual regression baselines were regenerated to match.

## 2026-06-15 — Reimagining: Companion Atlas direction

### Added
- [`REIMAGINE.md`](REIMAGINE.md) — the product direction: turn any image, image
  set, or video into a shareable 4D (3D + time) scrapbook map, created manually
  or automatically via an MCP API, wired into the Companion Intelligence suite.
  Includes a sourced survey of open web GIS viewers recommending CesiumJS as
  the eventual renderer.
- The viewer-agnostic 4D `Story` schema ([`src/atlas/schema.ts`](src/atlas/schema.ts),
  mirrored at [`server/src/schema.ts`](server/src/schema.ts)) and a
  backward-compatible `?story=<url>` loader that renders one on the existing
  globe (`src/atlas/story.ts`, `scrapbookSystem.loadPins()`).
- `server/` — the **Companion Atlas processing server**: an MCP API
  (`atlas_create_story`, `atlas_query_memory`, `atlas_ingest_media`,
  `atlas_auto_compose`, `atlas_publish_story`, and more — see
  [`docs/mcp-api.md`](docs/mcp-api.md)) with REST parity, an image/video → 3D
  reconstruction pipeline scaffold, and connectors for CI-Server memory,
  OpenClaw, and Hermes, authenticated via Companion OIDC.
- Containerization: `Dockerfile` (viewer), `server/Dockerfile` (API),
  `docker/Dockerfile.worker` (GPU reconstruction), and `docker-compose.yml`
  wiring the full stack together with MinIO, Postgres, and Redis.

## Earlier

The repository began as **Companion Earth**, a browser-native three.js globe
built through an iterative "vibe coding" loop (see `WORKFLOW.md`,
`ARCHITECTURE.md`, `GDD.md`): procedural + KTX2-backed Earth rendering, live
imagery layers (hillshade, borders, clouds, weather), optional Google/Cesium
3D Tiles streaming, WebXR support, and the spatial scrapbook system (pin
drops, journeys, account-scoped local persistence) that Companion Atlas's 4D
`Story` model generalizes.
