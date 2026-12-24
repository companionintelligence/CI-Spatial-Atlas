# Historical sky and weather

Atlas places the sun and moon using the story clock. Weather in the inspector
and in both renderers comes from the same reading. Station reports describe a
region and can include model estimates. A weather effect is an interpretation
of those conditions.

## What the sky shows

A report gives the cloud amount, the type of weather, precipitation and wind
for a region. It does not give cloud shapes or heights. The desktop and mobile
map draws a cloud deck with the reported cover at a typical height for that
type of weather, so the shapes and heights are illustrative.

- Rain and snow become denser with the reported amount.
- Fog appears for WMO codes 45 and 48. Rain and snow add a thinner haze.
- Codes 95 to 99 add lightning. A strike has two pulses, at least 6 seconds
  apart from the next strike. Reduced motion turns lightning off.
- Without a report, Atlas adds no local clouds.

The clouds seen from orbit are always illustrative. They are not a satellite
picture of that day, and they clear before the map is close enough to read.
City lights come from a 2012 NASA composite, whatever the date of the visit.

[ADR 0002](adr/0002-physical-sky.md) describes how the sky is drawn.

## The sample journey

The vacation and its journal are fictional. The viewer includes an hourly
[Meteostat station archive](https://meteostat.net/docs/data/timeseries/hourly)
for the local dates visited by the 20 chapters. Several chapters use airport
stations. The station name and distance appear in the expanded weather panel.
The archive supplies temperatures for all 300 stops. Where the station has
no sky report, Atlas leaves the condition unknown. The story's illustrative
weather metadata is a fallback for an unavailable archive hour.

The viewer does not request an external weather service to play the sample.
To regenerate the example subset and local station index, run
`python3 viewer-react/scripts/weather-stations.py` with Python 3.9+ and
the IANA timezone database. An optional directory argument caches the
downloaded source files outside the checkout. Review the generated diff
before committing updates. A revised archive can change historical values.

## Personal memories

For an attached reading, use a weather object in `media[].exif.weather` or
an item's `source.weather`. Atlas recognizes explicit Celsius and metric fields.

```json
{
  "tempC": 18,
  "code": 2,
  "cloudCoverPct": 45,
  "precipitationMm": 0,
  "snowfallCm": 0,
  "windSpeedKmh": 10,
  "shortwaveRadiationWm2": 290
}
```

`tempC` and WMO `code` identify a complete reading. Atlas keeps attached
fields at the memory hour and can show them offline. A manual station lookup
can supply missing fields and daily statistics. The daily range and total
always describe the station series, even when the memory has its own reading.

Opening or playing a personal memory never starts an external weather request.
Choose **Look up weather** to check a nearby station. Atlas selects a candidate
within 50 km using a local station index and the year of the visit. If that
station has no report for the hour, Atlas tries the next closest station
within the same radius, up to two station IDs in total. A connection error
stops the lookup. Each Meteostat request contains the station ID and UTC
year, with cookies and the referrer omitted. As with any direct request,
the provider can see the requesting IP address. The selected station and
year can reveal an approximate region and time. The weather service receives
no memory title, media link, account identifier, coordinates, exact date or
sign-in credential.

The current document can reuse up to four station years from memory. A
same-tab transition to XR or a reload can restore up to four requested
days from session storage. Each entry contains a station ID, date, hourly
records, source codes and, when different from the station, the time zone
used to group the reports. These can indicate an
approximate region and date. The app reloads its own station index to locate
them. No external weather lookup is made on restore. Browser storage denial
leaves the original document's in-memory reports available. There is no
saved permission to retrieve another archive.

Unavailable reports, estimated timestamps, missing coordinates and maps in
offline mode can limit the lookup. A missing hour never becomes a zero reading. Calendar
days use the historical time zone at the photo location, including 23- and
25-hour days. The station zone is the fallback. Atlas displays the hour
of the actual report separately from the photo's capture time. The daily
high, low and precipitation total each require complete hourly coverage for
that metric. A missing neighboring UTC year can leave New Year's Day incomplete.

### Camera time

Atlas finds the zone from the coordinates on the device. The clock uses
the offset for the date of the visit, including daylight saving time. The
sun follows the instant and location. Solar time is an approximation used
for the clock only when longitude is available without a usable zone.

Some cameras recorded local calendar fields that were later stored as UTC.
That format also represents genuine UTC instants, so Atlas preserves the
saved time by default. Open an eligible photo in connected Memory history,
choose **Adjust time** and compare the proposed date and time with the
camera clock. Select **Use camera time** for that photo, or include the
other eligible photos loaded for that camera date and time zone. Check for
photos from other cameras before choosing the whole day.

This updates the timeline, lighting and station hour in the current tab.
To undo the change, open **Camera time** and choose **Restore saved time**.
Only opaque choices for the current approval are saved in tab storage. A
scrapbook created from the corrected view uses the corrected instants.
The original Memory records stay unchanged. Atlas skips missing locations,
estimated times, explicit nonzero offsets, known GPS dates and camera offset
tags, and local times that occur twice or do not exist during a clock change.

### Choosing a different hour for one photo

A photo clock may lack timezone information. Atlas never infers a correction
from that difference. On a photo opened through an approved Memory connection,
expand the station record, slide to another reported hour on the same local
day, then choose **Use this hour for weather**. Browsing the chart alone
does not select a weather hour. **Reset to recorded hour** restores the
original reading, including weather attached to the photo.

Choosing an hour uses only station data already in the tab. It changes
neither the photo nor the timeline. The override applies to this visit at
its original hour and is marked separately in the station summary. The tab
can remember up to 32 choices using an opaque identifier for the approval
and photo. A choice travels into XR when its station day is available.
A new history approval cannot reuse an earlier approval's choices.

### Other integrations

The existing `fetchMemoryWeather` Open-Meteo adapter remains available for
noncommercial integrations. The viewer no longer automatically calls this
service. The [Open-Meteo free API](https://open-meteo.com/en/terms) is for
noncommercial use. A paid provider key belongs on a server and must never
be included in a public browser bundle.

## Source and license

Adapted from [Meteostat](https://meteostat.net/docs/license) and its data
providers under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The example series includes NOAA GHCN, METAR, Deutscher Wetterdienst
(DWD and MOSMIX) and MET Norway. The source files record the original
provider of each variable. Atlas retains the contributing provider IDs,
selects the relevant days and variables, converts cloud cover from oktas,
maps Meteostat condition numbers to WMO classes for rendering, and calculates
the displayed daily statistics from hourly rows.
