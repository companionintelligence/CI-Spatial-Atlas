# Travel between scrapbook stops

Collect two or more memories with places and times. Open **Scrapbook → Travel between stops** to review the connections in time order. **Auto** shows an estimate. Choose Walk, Bike, Car, Bus, Train, Ferry or Flight to label a trip you remember. Choose **Hide** to remove that connection from the map. Hiding travel leaves both stops and their timestamps in the story.

Choose **Play journey**. The dashed line and moving dot show a possible position between stops. Open the trip summary for the distance, time available, minimum speed and estimated coordinates. The target button toggles camera following in 3D. Pausing, reversing and using the time slider all use the same clock. Reduced motion disables continuous camera following. The XR globe shows static connections and leaves the viewpoint under your control.

## What an estimate means

Atlas uses the direct distance around the globe and the elapsed time between stops, subtracting a known duration at the first stop. For example, a 75 km separation in 65 minutes requires roughly 69 km/h on average. A car and a train could both fit. Extra stops or detours would raise the speed needed while moving. The dot follows a direct arc at constant speed and can cross water or buildings.

Walking, cycling, road or rail, and flight are broad suggestions based on speed and distance. Ambiguous cases stay uncertain. There is no road matching, timetabling or vehicle identification. The calculation runs locally without sending waypoints to a routing service. Normal map and weather services still follow the viewer settings.

Missing coordinates break the path. Imported placeholder dates, conflicting times, very long gaps, implausible speeds and stays in the same area do not get a moving dot. A known mode can still be recorded for a gap. A story with a recorded track uses that geometry in preference to an estimate.

## What gets saved

The draft remembers corrections for the ordered pair of stops. Saving or downloading the story carries explicit choices on the arriving scene in `travelFromPrevious`, including the departure ID. Adding a stop in between breaks the match. Returning to Auto clears the manual choice on export. Estimated modes and intermediate positions are never written as observations.
