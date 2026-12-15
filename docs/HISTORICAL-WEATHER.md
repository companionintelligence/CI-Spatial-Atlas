# Historical sky and weather

Atlas places the sun and moon from the Story clock. For a focused, located
memory, it first reads weather attached to the Story; then it requests an hourly
estimate from [Open-Meteo's Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api)
to fill missing fields. The archive is **modeled reanalysis**, not a recording
of the exact clouds over a street. Its historical coverage begins in 1940;
resolution and model choice vary by place and year. Recent dates can lag the
archive. If neither source has a valid reading, Atlas leaves the weather effect
off rather than inventing conditions.

## Story data takes priority

Put a weather object in `media[].exif.weather` for a located media item, or in
an item's `source.weather`. Atlas recognizes explicit Celsius and metric fields:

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

`tempC` and `code` are needed to show a local weather reading by itself.
An attached reading appears immediately and remains available offline. If some
fields are absent, the archive can fill them; attached fields always win. The
weather result identifies its source as `embedded`, `open-meteo-reanalysis`, or
`mixed`, so the interface can distinguish a supplied record from an estimate.

## Archive lookup and visuals

The browser asks for one UTC day using epoch timestamps. It selects the exact
hour for the memory and caches that day's rows in memory, so memories at the
same place share a request. The request includes temperature, WMO weather code,
cloud cover, precipitation, snowfall, wind speed and shortwave radiation.
[Open-Meteo's variable definitions](https://open-meteo.com/en/docs/historical-weather-api)
say precipitation and snowfall are totals for the preceding hour, while cloud
cover and wind are instantaneous at the indicated hour. The archive does not
list a historical visibility field, so Atlas does not infer visibility.

`weatherScenePreset()` turns a reading into restrained sky brightness,
saturation, visual fog, cloud, precipitation and directional sunlight settings.
It never changes Cesium's terrain tile-culling fog density. A `null` reading
means restore the renderer's normal settings. The preset is an interpretation
of weather data for a navigable map, not a claim of photoreal reconstruction.

## Access and credit

The [free Open-Meteo API](https://open-meteo.com/en/terms) is keyless for
noncommercial use, with daily, hourly and minute rate limits. Open-Meteo's
[pricing page](https://open-meteo.com/en/pricing) says a commercial historical
API deployment needs a Professional plan or higher and a customer API key.
The API data requires [CC BY 4.0 attribution](https://open-meteo.com/en/pricing).
Any commercial key belongs on a server or proxy, never in a public `VITE_*`
bundle. Attached Story weather needs no external account or API request.
