# Travel between scrapbook stops

Collect two or more memories with places and times. Open **Scrapbook → Travel between stops** to review the connections in time order. **Auto** shows an estimate. Choose Walk, Bike, Car, Bus, Train, Ferry or Flight to label a trip you remember. Choose **Hide** to remove that connection from the map. Hiding travel leaves both stops and their timestamps in the story.

Choose **Play journey**. The dashed line and moving dot show a possible position between stops. Open the trip summary for the distance, time available, minimum speed and estimated coordinates. The target button toggles camera following in 3D. Pausing, reversing and using the time slider all use the same clock. Reduced motion disables continuous camera following. The XR globe shows static connections and leaves the viewpoint under your control.

## Start from a trip or dates

With a Companion Memory connected, the scrapbook has **Start from a trip or dates**. Pick one of the trips that Google Timeline recognized (listed by its days and title) and choose **Add trip**. Or pick a first and a last day and choose **Add days**. Every visit, photo and other memory with a place that starts in that time becomes a stop. The journey plays them in time order with the stops that were in the scrapbook already. Travel between places and Google's summary of the trip are not stops. A Memory without trips from Google Timeline lists none. A range of days works all the same.

So that a day does not turn into 80 stops, memories at one place make one stop. A memory joins the stop before it when it began during that stop's visit (a photo taken in the museum), or when it began no more than 15 minutes after the stop, at the same place (a stay that Timeline split in two, a burst of photos). The same place is the same place in Memory, or within 100 m of the stop's first memory for memories without one. Two visits with different names are different places however close they are. A visit shows the first photo taken during it.

These stops are edited, curated, played and saved like any others. The scrapbook remembers the trip or the days they came from and reads those memories from Memory again at the next start, because the globe loads only the newest ones.

## What an estimate means

Atlas uses the direct distance around the globe and the elapsed time between stops, subtracting a known duration at the first stop. For example, a 75 km separation in 65 minutes requires roughly 69 km/h on average. A car and a train could both fit. Extra stops or detours would raise the speed needed while moving. The dot follows a direct arc at constant speed and can cross water or buildings.

Walking, cycling, road or rail, and flight are broad suggestions based on speed and distance. Ambiguous cases stay uncertain. There is no road matching, timetabling or vehicle identification. The calculation runs locally without sending waypoints to a routing service. Normal map and weather services still follow the viewer settings.

Missing coordinates break the path. Imported placeholder dates, conflicting times, very long gaps, implausible speeds and stays in the same area do not get a moving dot. A known mode can still be recorded for a gap. A story with a recorded track uses that geometry in preference to an estimate.

## What gets saved

The draft remembers corrections for the ordered pair of stops. Saving or downloading the story carries explicit choices on the arriving scene in `travelFromPrevious`, including the departure ID. Adding a stop in between breaks the match. Returning to Auto clears the manual choice on export. Estimated modes and intermediate positions are never written as observations.
