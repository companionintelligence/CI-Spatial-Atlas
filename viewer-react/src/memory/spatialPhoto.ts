import type { AtlasMemory } from '../model/atlasModel.js';

/** Only runtime-connected Memory media can start a handoff. The story never sets the destination. */
export function spatialPhotoLink(
  memory: Pick<AtlasMemory, 'sourceKind' | 'id' | 'itemType'>,
  endpoint?: string,
  portal = 'https://hub.ci.computer',
): string | undefined {
  if (!endpoint || memory.sourceKind !== 'ci-memory' || !memory.id.startsWith('mem:') ||
      (memory.itemType !== 'photo' && memory.itemType !== 'video')) return;
  try {
    const server = new URL(endpoint);
    const local = server.hostname === '127.0.0.1' && server.protocol === 'http:';
    if ((!local && server.protocol !== 'https:') || server.username || server.password ||
        !/^\/(?:api\/graphql\/?|graphql\/?)?$/.test(server.pathname)) return;
    const base = new URL(portal);
    if (base.protocol !== 'https:' || base.origin !== portal) return;
    const gid = memory.id.slice(4);
    if (gid.length !== 56) return;
    const decoded = atob(gid);
    const event = /^event:([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.exec(decoded)?.[1];
    if (event && btoa(decoded) === gid) {
      return base.origin + '/spatial-photo#' + new URLSearchParams({ memory: server.origin, event });
    }
  } catch {
    return;
  }
}
