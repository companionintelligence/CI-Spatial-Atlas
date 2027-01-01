import { useId, useState } from 'react';
import type { TravelLeg } from '../story/travel.js';
import { canTrace, estimatedPosition, legMetrics, travelExplanation, travelLabel } from '../story/travelDisplay.js';
import { ClockIcon, LocateIcon, PlaneIcon } from './icons.js';
import './travel-readout.css';

interface TravelReadoutProps {
  title: string;
  leg?: TravelLeg;
  ms: number;
  playing: boolean;
  following: boolean;
  toggleFollow?: () => void;
  exit?: () => void;
}

export function TravelReadout({ title, leg, ms, playing, following, toggleFollow, exit }: TravelReadoutProps) {
  const [more, setMore] = useState(false);
  const details = useId();
  const position = estimatedPosition(leg, ms);
  const ends = leg && [leg.from, leg.to].map(m => m.place || m.title);
  const label = leg ? travelLabel(leg) : 'Scrapbook';
  const heading = ends?.[0] === ends?.[1] && leg ? leg.from.title + ' → ' + leg.to.title : ends?.join(' → ');
  const progress = leg && position ? (ms - leg.startMs) / (leg.endMs - leg.startMs) : null;
  return <section className="atlas-journey-chip travel-readout" aria-label="Journey progress" data-playing={playing}>
    <div className="travel-main">
      <button type="button" className="travel-summary" aria-expanded={more && !!leg}
        aria-controls={details} disabled={!leg} onClick={() => setMore(!more)}>
        <span className="travel-summary-title">{heading || title}</span>
        <span className="travel-summary-sub">
          {label.includes('flight') || label.startsWith('Flight') ? <PlaneIcon /> : <ClockIcon />}
          <strong>{label}</strong>
          {leg && <span>{legMetrics(leg).split(' · ').slice(0, 2).join(' · ')}</span>}
          {leg && <span aria-hidden="true">{more ? '−' : '+'}</span>}
        </span>
      </button>
      {toggleFollow && leg && canTrace(leg) &&
        <button className="travel-follow" aria-label="Follow estimated position" aria-pressed={following}
          title={following ? 'Stop following the estimate' : 'Follow estimated position'} onClick={toggleFollow}>
          <LocateIcon />
        </button>}
      {exit && <button className="travel-close" aria-label="Back to all memories" title="Back to all memories"
        onClick={exit}>×</button>}
    </div>
    <div className="travel-details" id={details} hidden={!leg || !more}>
      {leg && <>
        <div>{legMetrics(leg)}</div>
        {position && <div>{leg.path ? 'On the recorded way' : 'Estimated position'} · {position.lat.toFixed(3)}°, {position.lon.toFixed(3)}°</div>}
        <p>{travelExplanation(leg)}</p>
      </>}
    </div>
    {progress !== null && <span className="travel-rule" aria-hidden="true" style={{ transform: 'scaleX(' + progress + ')' }} />}
  </section>;
}
