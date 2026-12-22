import type { NearbyPlace } from '../../memory/nearbyPlaces.js';
import { displayPlaceName } from '../../model/browse.js';
import { mediaThumb, type AtlasMemory } from '../../model/atlasModel.js';
import type { SamplePlaceContext } from '../../story/samplePlaces.js';
import { useWeather } from '../../story/useWeather.js';
import { CaptionEditor } from '../../ui/CaptionEditor.js';
import { DayWeather } from '../../ui/DayWeather.js';
import { photoCredit } from '../../ui/photoCredits.js';
import { PlaceContext } from '../../ui/PlaceContext.js';
import '../../ui/MemoryInspector.css';
import { photoLine } from './memoryPhoto.js';

/** The DOM is only available before entering the immersive session. Keep
 * external lookups and editing explicit, then draw the result in the scene. */
export function VisitDetails({ memory, offline, context, description, caption, nearby, onSave, onDismiss }: {
  memory: AtlasMemory;
  offline: boolean;
  context?: SamplePlaceContext;
  description?: string;
  caption?: string;
  nearby?: NearbyPlace[] | null;
  onSave?: (text: string) => void;
  onDismiss: () => void;
}) {
  const weather = useWeather(memory);
  const place = displayPlaceName(memory.place);
  const credit = photoCredit(mediaThumb(memory));
  return <aside id="xr-visit-details" className="memory-detail" aria-label="Memory details" tabIndex={-1}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        // The first Escape leaves the text, and the next one has to be heard here too. A button must not have
        // the focus: somebody who writes on would press it with a space, and the text would be gone.
        if (event.target instanceof HTMLTextAreaElement) event.currentTarget.focus();
        else onDismiss();
      }
    }}>
    <header>
      <h2>{memory.title}</h2>
      <button type="button" aria-label="Close details" onClick={onDismiss}>×</button>
    </header>
    <div className="xr-visit-body">
      <div className="xr-visit-when">{memory.whenDate} · {memory.timeEstimated ? 'Time estimated' : memory.whenTime + ' ' + (memory.zoneLabel ?? 'solar')}
        {place && place !== memory.title && <div>{place}</div>}
      </div>
      {memory.narrative && memory.narrative !== memory.title && <p>{memory.narrative}</p>}
      {credit && <a className="info-source" href={credit.href} target="_blank" rel="noopener noreferrer">{photoLine(memory)} ↗</a>}
      <DayWeather memory={memory} weather={weather} offline={offline}/>
      <PlaceContext context={context} description={description} placeName={place}
        lat={memory.lat} lon={memory.lon} offline={offline}/>
      {onSave && <CaptionEditor memory={memory} weather={weather} nearby={nearby} saved={caption} onSave={onSave}/>}
    </div>
  </aside>;
}
