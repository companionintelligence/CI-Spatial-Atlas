# Offline imagery on a Marketplace server

Atlas can store satellite imagery on the Hub and serve it to browsers and WebXR clients over the local network. The Hub needs internet access to create an area. To browse it later, the client needs a route to the Hub. A remote Hub tunnel, cloud sign-in or external Memory service may still need the internet. This feature does not copy memories, weather records, geocoding results, street panoramas, elevation or 3D buildings.

## Set up and use

1. Use a viewer image built from this revision of `viewer-react/Dockerfile`. The download option is compiled into that image. The hosted viewer and existing Marketplace image do not gain the service through a settings change.
2. Mount the app’s own persistent data directory at `/data/maps`. The container assigns the directory to UID 10001 with mode 0700. Use a dedicated empty directory or volume. Only one container should write to it.
3. In Marketplace, set **Map operator key** to a unique random secret, 16–128 characters long, using letters, digits, hyphens and underscores. The installer maps `APP_ATLAS_MAP_ADMIN` to `ATLAS_MAP_ADMIN` at runtime. Leave it unset for read-only access. Keep the key out of build arguments, URLs and client storage.
4. Use HTTPS or localhost. Center the web map on a place. Open **Map → Offline maps**, choose a 2, 5 or 10 km radius, enter the operator key and choose **Download area**. After saving, Atlas flies to the new area. Selecting a saved area requires no key. Deletion requires the operator key and confirmation.
5. Reopen Atlas in the same browser profile or enter XR. The browser remembers the selected area's extent. Other devices select an area in their own browser. Choose another basemap to return to online imagery. In the saved view Atlas pauses online terrain, custom layers and weather lookups. The surrounding globe uses bundled imagery. Remote controller models are omitted in XR and the pointer rays remain available.

**Keep the viewer private.** Anyone who can reach it can read the saved areas, coordinates and timestamps. Gate both the proxied site and direct port. The operator key protects writes only. Mapterhorn sees the requested tile coordinates and server IP during a download. Ordinary online sources and user media have their own network requirements. Removing a pack deletes its server copy, but another browser may still remember the last area it selected.

## Storage and reliability

- The loopback service behind nginx exposes a same-origin inventory and read-only XYZ WebP tiles. The only upstream is the fixed [Mapterhorn imagery endpoint](https://mapterhorn.com/data-access/). Each explicit download uses at most four concurrent requests. Unavailable fine levels fall back to the highest complete zoom from 10 through 13. Downloaded images have 512 pixels per side. Coverage is a rectangle rounded out to tile boundaries.
- One download runs at a time. Each area is limited to 256 tiles and 32 MiB. The entire server holds up to 24 areas and 512 MiB of imagery. Coordinates outside Web Mercator, areas spanning the date line and very large high-latitude selections are rejected. A smaller radius may help.
- Atlas validates the image type and dimensions, writes a temporary directory, then renames it once complete. Interrupted downloads and corrupt responses cannot replace saved areas. Missing tiles return a local 404. No request triggers an automatic online refill. Disconnecting the browser during a download can cancel it.
- Rebuilds need no paid map credentials. Run `npm run test:ci` for the service tests and `npm test` for the viewer, server and schema suites. To check the container, save an area, restart with the same volume and no network, then request the inventory and saved tiles from the container loopback. Verify that saved areas remain readable with the operator key unset.

## Commercial use and data sources

| Component | Role and limits |
| --- | --- |
| [CesiumJS](https://cesium.com/platform/cesiumjs/) | Retain the Apache 2.0 renderer and its required notices. Commercial use is allowed. |
| [Cesium ion](https://cesium.com/legal/terms-of-service/) | Hosted assets and services have separate terms. The [plan comparison](https://cesium.com/platform/cesium-ion/pricing/) distinguishes Community from internal commercial use. Obtain written integration rights before bundling ion in a commercial offering to other organizations. Confirm any private agreement separately. |
| [Mapterhorn](https://mapterhorn.com/faq/) | Allows offline hosting and commercial use subject to its [source licenses](https://mapterhorn.com/attribution/). The viewer provides a local [credits page](../viewer-react/public/map-credits.html). Satellite mosaics have variable dates and resolution. |
| [Google Map Tiles](https://developers.google.com/maps/documentation/tile/policies) | Keep Google 3D and Street View online under their own terms. The downloader also excludes Esri, Bing and ion assets. |
| [OpenFreeMap](https://openfreemap.org/) | Promising for streets and labels. Public-service offline requests require user initiation, an identifying User-Agent, no more than four concurrent requests and both limits of 3,000 tiles and 50 MB per download. Preserve OpenFreeMap, OpenMapTiles and [OSM attribution](https://www.openstreetmap.org/copyright). |
| [Open3Dmap](https://github.com/x4dqn/Open3Dmap/blob/main/LICENSE) | The repository uses CC BY-NC 4.0. Do not incorporate its materials in a commercial build without separate permission. |
| [GIS tools](https://gisgeography.com/free-gis-software/) | QGIS is useful for inspecting and preparing source data. Map publication and distribution rights remain separate. |

The [Atlas source license](License-FAQ.md) restricts third-party commercial reuse. This work leaves it unchanged.

## Next steps for 3D

For larger offline regions, evaluate server-side [PMTiles extracts](https://docs.protomaps.com/pmtiles/cli) and a local elevation source. [Protomaps](https://docs.protomaps.com/basemaps/layers#buildings) retains separate building footprints at zoom 15. Extrude available heights, label inferred heights, and batch buildings per visible tile. This would approximate urban form without photorealistic facades.

Track camera movement, terrain refinement and route rendering separately. On a fixed route, record frame time percentiles, network bytes, GPU memory and missed frames on the target headset. The route optimization in this revision caches Earth-space geometry and compacts visible instances. Its synthetic CPU benchmark does not establish headset frame rate.
