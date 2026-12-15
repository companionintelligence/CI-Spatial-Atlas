# Change and release evidence

In a PR, link the issue or brief, the checked commit, and the evidence for the
part of Atlas that changed. Use synthetic accounts and stories for screenshots,
recordings, and persistence tests.

| Change | Evidence |
| --- | --- |
| Story schema, viewer, or API logic | Run the relevant workspace tests or `npm test`, then run `npm run build` for viewer changes. The [build workflow](../.github/workflows/build.yml) checks the emitted schema and verifies the viewer bundle and Cesium assets. |
| Viewer navigation, authentication, or saved data | Link a browser check using a synthetic account. For persistence changes, create a record, restart the service against the same volume, and read it back. Link the route, preview or image digest used, and result. |
| Viewer or API image | Use the [image workflow](../.github/workflows/publish-image.yml) with publishing off for build and smoke evidence. Record the digest for each image promoted and the target environment. |

Before promotion, record the previous viewer and API image digests and check
whether the data schema or backing store changed. A rollback that affects data
needs a recovery plan and a check against a disposable copy.
