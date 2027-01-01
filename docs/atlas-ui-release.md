# Release the Atlas map controls

Use [this manual workflow](../.github/workflows/release-atlas-ui.yml) for the
map control update to [the shared viewer](https://github.com/companionintelligence/CI-Spatial-Atlas/pull/190)
served at [atlas.ci.computer](https://atlas.ci.computer/). The regular production
workflow also migrates D1 and ships the API at the selected revision.

## Review and dry run

1. Check the [original deployment](https://github.com/companionintelligence/CI-Spatial-Atlas/actions/runs/53058149902).
   The expected starting point is Worker `ci-atlas-prod`, version
   `7d11d886-4940-4b42-bf0c-30338b4a2375`, serving all traffic.
2. Run **Release Atlas viewer on the existing Worker** from main with
   **deploy** unchecked. This uses the dry-run environment without production
   credentials. Inspect the build, notices, Chrome startup and bundle checks.
3. The workflow applies only the viewer, root package and lockfile diff from
   `52e72fa150917dbfb08e1ed718dfd228febe7f92` to the deployed commit
   `0814c092b90619ea4aa1b8a59a6772c82fd385bb`. The expected Git tree is
   `502796727c07008cc71707ec965e08b6c3fcb85b`.
4. Only the five reviewed map control files are copied from the dispatch
   revision. The resulting tree must be `f351dfc42ea66a38704da418f4fe2a7e6abf116b`.
   The server and shared packages must match the deployed commit.
   The local `worker.js` SHA-256
   must match the module served by Cloudflare's Worker content API.

## Screenshot regression checks

Run `npm run build` followed by
`node viewer-react/scripts/check-map-controls.mjs "${TMPDIR:-/tmp}/map-controls"`
with a writable temporary directory and Chrome installed. The browser uses the
bundled sample and offline globe, keeps the attribution visible and focuses
the first marker. It verifies 44-pixel map controls, pointer hits around the
marker, and the [reviewed screenshots](screenshots/map-controls) at widths
320, 390 and 1440. The comparison measures only the stationary toolbars,
excluding GPU-rendered imagery and the map-provider-specific view label.
For an intentional change, review the generated PNGs before updating the
corresponding references. The PR checks also attach the generated files.

## Production

Keep the production environment restricted to approved main deployments.
Dispatch from main with **deploy** checked only after reviewing the dry run.
Coordinate with operators to avoid manual deployments while the job runs.
The workflow shares the production deployment concurrency group.

The build uses the existing imagery configuration and Room Memory origin.
The Cloudflare credentials are scoped to the last step. Cloudflare associates
static assets with a Worker version, so the release uploads the rebuilt
viewer with the unchanged Worker. Upload alone keeps the previous version
live. Before sending traffic, the script verifies both Worker code ETags,
all bindings and runtime settings, then rechecks the original deployment ID
and its full traffic share. A mismatch stops promotion. There is no migration,
route update or write to application data.

After activation, record the workflow URL and new version ID. The workflow
checks the traffic share and compares the live entry scripts, map bundle and
stylesheets byte for byte with the build. It checks Quest analytics exclusion,
manifest, Android links and health response. Review the map in a fresh
browser session and on a phone.

## Recovery

If the job stops before activation, confirm the original version still serves
all traffic. For an error during or after activation, first check the actual
deployment in Cloudflare. If the candidate is active and needs reverting,
use **Rollback** on `ci-atlas-prod` to return traffic to the original version
above. Verify the map, headset and health response again. If a newer release
has intervened, coordinate with its owner before making changes.
