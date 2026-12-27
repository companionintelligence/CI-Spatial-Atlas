import { memoryConnectAvailable } from '../memory/available.js';

/** A separate private surface, with no replay of story, key or endpoint parameters. */
export function OpenRoomVisits() {
  if (!memoryConnectAvailable() || window.top !== window) return null;
  return <button className="mc-secondary" type="button" onClick={() => {
    history.pushState(null, '', location.pathname + '#spatial');
    location.reload();
  }}>Review room visits</button>;
}
