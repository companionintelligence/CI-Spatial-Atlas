# Travel between scrapbook stops

Collect two or more memories with places and times. Open **Scrapbook → Travel between stops** to review the connections in time order. **Auto** shows an estimate. Choose Walk, Bike, Car, Bus, Train, Ferry or Flight to label a trip you remember. Choose **Hide** to remove that connection from the map. Hiding travel leaves both stops and their timestamps in the story.

Choose **Play journey**. The dashed line and moving dot show a possible position between stops. Open the trip summary for the distance, time available, minimum speed and estimated coordinates. The target button toggles camera following in 3D. Pausing, reversing and using the time slider all use the same clock. Reduced motion disables continuous camera following. The XR globe shows static connections and leaves the viewpoint under your control.

## Start from a trip or dates

With a Companion Memory connected, the scrapbook has **Start from a trip or dates**. Pick one of the trips that Google Timeline recognized (listed by its days and title) and choose **Add trip**. Or pick a first and a last day and choose **Add days**. Every visit, photo and other memory with a place that starts in that time becomes a stop. The journey plays them in time order with the stops that were in the scrapbook already. Travel between places and Google's summary of the trip are not stops. A Memory without trips from Google Timeline lists none. A range of days works all the same.

So that a day does not turn into 80 stops, memories at one place make one stop. A memory joins the stop before it when it began during that stop's visit (a photo taken in the museum), or when it began no more than 15 minutes after the stop, at the same place (a stay that Timeline split in two, a burst of photos). The same place is the same place in Memory, or within 100 m of the stop's first memory for memories without one. Two visits with different names are different places however close they are. A visit shows the first photo taken during it.

These stops are edited, curated, played and saved like any others. The scrapbook remembers the trip or the days they came from with the memories in each stop. It reads them from Memory again at the next start, because the globe loads only the newest ones. While it reads, what the scrapbook has already stays in the list and can be saved. A read that fails, or that Memory leaves unanswered for a minute, says so with **Try again**. A stop that has one of its memories in the scrapbook already is not added again, also when another trip or range makes a different memory stand for it. Once the last stop of a trip is taken out, the scrapbook forgets that trip.

A trip that the import named only "Trip" is listed by its days and its place. A visit named only "Visit" is called after its place. Photos keep the camera clock that you chose for them.

A link that opens Atlas with a selection of Memory (its dates, area and number of memories) is never gone past. Trips and days are read only within it. The extra GPS fixes used to reconstruct a route also stay inside its date and area limits. If a recorded route cannot be used within those limits, Atlas shows an estimate. The scrapbook says when part of a trip or of the days is outside it.

## What an estimate means

Atlas uses the direct distance around the globe and the elapsed time between stops, subtracting a known duration at the first stop. For example, a 75 km separation in 65 minutes requires roughly 69 km/h on average. A car and a train could both fit. Extra stops or detours would raise the speed needed while moving. The dot follows a direct arc at constant speed and can cross water or buildings.

Walking, cycling, road or rail, and flight are broad suggestions based on speed and distance. Ambiguous cases stay uncertain. There is no road matching, timetabling or vehicle identification. The calculation runs locally without sending waypoints to a routing service. Normal map and weather services still follow the viewer settings.

Missing coordinates break the path. Imported placeholder dates, conflicting times, very long gaps, implausible speeds and stays in the same area do not get a moving dot. A known mode can still be recorded for a gap. A story with a recorded track uses that geometry in preference to an estimate.

## The way your location history recorded

When both stops of a leg come from Companion Memory, Atlas asks Memory for the location history between their times and ten minutes past each (its `positionTrack` query). With at least three points between the stops that start near the first stop and end near the second, the line and the dot follow those points instead of the arc. A phone that records every few minutes can have its last fix before a photo taken on the train kilometres back down the line. So a stop also counts as reached when the trail came near it at the stop's time, on the straight line between the fixes on either side of it. Those two fixes may be at most ten minutes apart. The way then runs on to the point where the trail was at that time. The trip summary says **On the recorded way**. In XR the way lies on the ground.

If the points carry an activity, as a Google Timeline import writes one for each part of a trip, the leg reads for example **Train · Recorded**. That is the mode that covers most of the time between the stops:

| Activity in the history | Mode |
|---|---|
| `WALKING`, `RUNNING`, `HIKING`, `ON_FOOT` | Walk |
| `CYCLING`, `ON_BICYCLE` | Bike |
| `IN_PASSENGER_VEHICLE`, `IN_VEHICLE`, `IN_TAXI`, `MOTORCYCLING` | Car |
| `IN_BUS` | Bus |
| `IN_TRAIN`, `IN_SUBWAY`, `IN_TRAM` | Train |
| `IN_FERRY`, `BOATING`, `SAILING` | Ferry |
| `FLYING` | Flight |

Lower case and spaces count the same (`in passenger vehicle`, `walking`). `STILL`, `UNKNOWN_ACTIVITY_TYPE` and anything else give no mode. A mode you choose for the leg wins over the recorded one. **Auto** goes back to it.

Atlas asks for ten legs in one request and for each leg once, so a journey of 200 stops takes 20 requests. A leg with no points, too few or points that end far from a stop keeps its estimate. So does every leg when Memory has no `positionTrack` or does not answer. Atlas then stops asking until the connection changes.

## What gets saved

The draft remembers corrections for the ordered pair of stops. Saving or downloading the story carries explicit choices on the arriving scene in `travelFromPrevious`, including the departure ID. Adding a stop in between breaks the match. Returning to Auto clears the manual choice on export. Estimated modes and intermediate positions are never written as observations.

A recorded mode is saved in `travelFromPrevious` with `source: "recorded"`, so a story never passes it off as your choice. A recorded way is saved as a `track` item with the ID `sb-route:` followed by the arriving stop's ID. It holds the points Memory recorded and, where a stop fell between two fixes, the point on the line between them at the stop's time. A downloaded or shared journey therefore holds those points. A hidden connection saves no way. A story opened later draws each such track as its leg and estimates the others. A leg whose way a shared copy left out reads as an estimate, even when the copy kept its recorded mode. A new journey made from its scenes keeps the way between two scenes that follow each other, with its recorded mode. Without the way, the recorded mode goes too. A story with any other track shows it as before, with no estimates.
