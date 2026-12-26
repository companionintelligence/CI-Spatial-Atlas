import { civilTime, photoZone } from '../model/civilTime.js';
import { clockFace, clockStamp, clockTarget, dayOf, daysWithMemories, solarShift } from '../model/clockPicker.js';
import { storyFraction, storyTimeAt } from '../model/storyClock.js';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowIcon, PlayIcon, PauseIcon, PrevIcon, NextIcon, SunIcon, MoonIcon } from './icons.js';
import { activeMemoryAt, solarLocal, type AtlasMemory, type AtlasModel } from '../model/atlasModel.js';
import { canLocate } from '../story/resume.js';
import { byMouse } from './keyboardPlace.js';
import { usePressOutside } from './pressOutside.js';
import { groupStops, nearestStop, rulerLabels, seekAt, stepTime, timeStops } from './timeScale.js';
import { anniversaries, availableScales, timeWindow } from './timeWindow.js';
import './TimeMachine.css';

interface Props {
  model: AtlasModel;
  beats?: readonly number[];
  activeMemory: AtlasMemory | null;
  searchedPlace?: { label: string; lon: number; lat?: number } | null;
  currentMs: number;
  playing: boolean;
  sunLighting: boolean;
  playbackRate?: number;
  onPlaybackRate?: (rate: number) => void;
  onTogglePlay: () => void;
  onToggleSun: () => void;
  onScrub: (ms: number) => void;
  onScrubEnd: (ms: number) => void;
  onStep: (dir: -1 | 1) => void;
  onPlayDay?: (memories: AtlasMemory[], title: string) => void;
  onInspect?: (memory: AtlasMemory) => void;
}

const knownDay = (m: AtlasMemory) => !m.timeEstimated || /^\d{4}-\d\d-\d\d$/.test(m.day ?? '');

const position = (fraction: number) => `${100 * fraction}%`;

function DateJump({ id, start, stop, ms, lon, timeZone, zoneAtMoment, stops, onChoose, onClose, onPlayDay }: {
  id: string;
  start: number;
  stop: number;
  ms: number;
  lon?: number;
  timeZone?: string;
  zoneAtMoment?: string;
  stops: AtlasMemory[];
  onChoose: (ms: number, memory?: AtlasMemory) => void;
  onClose: () => void;
  onPlayDay?: Props['onPlayDay'];
}) {
  // A map of days has them all right in UTC, whichever place is open.
  const [offset] = useState(() => (stops.length > 0 && stops.every((m) => m.timeEstimated && m.day) ? 0 : timeZone ?? solarShift(lon)));
  // A multi-zone overview opens on UTC. It can still replay a local day
  // around its current stop without first making the reader find that pin.
  const [local] = useState(() => offset || (stops.some(m => !m.timeEstimated) && zoneAtMoment) || 0);
  const [shift, setShift] = useState(offset);
  const [typed, setTyped] = useState(() => clockStamp(ms, offset));
  // The place that was chosen by its day. Its moment can be on another day on this clock, where another place stands.
  const [chosen, setChosen] = useState<AtlasMemory>();
  const value = chosen ? `${dayOf(chosen, shift)}T${clockStamp(chosen.timeMs, shift).split('T')[1]}` : typed;
  const setValue = (stamp: string) => { setChosen(undefined); setTyped(stamp); };
  const date = value.split('T')[0] ?? '';
  const time = value.split('T')[1] ?? '';
  const days = useMemo(() => daysWithMemories(stops, shift), [stops, shift]);
  const dates = useMemo(() => Array.from(days.keys()), [days]);
  // Use the same clock as the date field. Only a known calendar day makes
  // an anniversary. The placeholder for a whole month or year does not.
  const exactDays = useMemo(() => dates.filter(day => days.get(day)?.some(knownDay)), [dates, days]);
  const today = clockStamp(Date.now(), shift).slice(0, 10);
  const sameDate = anniversaries(exactDays, date);
  const anniversary = sameDate.length > 1 ? date : today;
  const years = anniversary === date ? sameDate : anniversaries(exactDays, today);
  const dayLabel = (day: string) => clockFace(Date.parse(day + 'T12:00:00Z'), 0).whenDate;
  const previous = dates.filter(day => day < date).at(-1);
  const next = dates.find(day => day > date);
  const group = days.get(date) ?? [];
  // On the clock of the open place, the last day of the journey can begin after the journey has ended.
  const destination = chosen?.timeMs ?? clockTarget(value, shift, start, stop) ?? group.find((m) => m.timeEstimated)?.timeMs ?? null;
  const from = clockStamp(start, shift).slice(0, 10);
  const until = clockStamp(stop, shift).slice(0, 10);
  const closest = nearestStop(group, destination ?? ms);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const el = list.current;
    const row = el?.querySelector<HTMLElement>('[aria-current="true"]');
    if (el && row) el.scrollTop = Math.max(0, row.offsetTop - el.clientHeight / 2);
  }, [date, closest]);
  const chooseDay = (day?: string) => {
    const entry = day ? days.get(day)?.[0] : undefined;
    if (entry) setChosen(entry);
    else setValue((day || '') + 'T' + (time || '12:00'));
  };
  const zone = typeof shift === 'string' ? civilTime(destination ?? ms, shift).zoneLabel : shift ? 'solar' : 'UTC';
  return (
    <div className="time-jump" id={id} role="dialog" aria-label="Jump to date and time">
      <div className="time-jump-heading">
        <h2 tabIndex={-1} ref={heading}>Jump to date and time</h2>
        <button type="button" onClick={onClose} aria-label="Close date picker">×</button>
      </div>
      <div className="jump-range">
        <button type="button" aria-label="First moment" onClick={() => onChoose(start, stops[0]?.timeMs === start ? stops[0] : undefined)}>
          {clockFace(start, shift).whenDate}
        </button>
        <span>→</span>
        <button type="button" aria-label="Last moment" onClick={() => onChoose(stop, stops.at(-1)?.timeMs === stop ? stops.at(-1) : undefined)}>
          {clockFace(stop, shift).whenDate}
        </button>
      </div>
      <form onSubmit={event => {
        event.preventDefault();
        if (destination !== null) onChoose(destination);
      }}>
        <label htmlFor={id + '-day'}>Date</label>
        <label htmlFor={id + '-time'}>Time · {zone}</label>
        <input type="date" id={id + '-day'} value={date} required
          min={(dates[0] ?? from) < from ? dates[0] : from} max={(dates.at(-1) ?? until) > until ? dates.at(-1) : until}
          onChange={event => chooseDay(event.target.value)} />
        <input type="time" required id={id + '-time'} value={time}
          onChange={event => setValue(date + 'T' + event.target.value)} />
        <button type="submit" disabled={destination === null}>Go</button>
      </form>
      {destination === null && <p role="status">{typeof shift === 'string' ? 'Choose a time within this journey. For a skipped or repeated hour, switch to UTC.' : 'Choose a time within this journey.'}</p>}
      {local !== 0 && <button className="jump-zone" onClick={() => {
        const newShift = shift ? 0 : local;
        setShift(newShift);
        if (!chosen) setValue(clockStamp(destination ?? ms, newShift));
      }}>{shift ? (typeof local === 'string' ? local : 'Approx. solar time here') + ' · Switch to UTC' : 'Switch to ' + (typeof local === 'string' ? local : 'solar time here')}</button>}
      {years.some(day => day !== date) && (
        <div className="jump-anniversary">
          <span>On this day · {dayLabel(anniversary).split(',')[0]}</span>
          <div role="group" aria-label="On this day in other years">
            {years.map(day => <button key={day} type="button" aria-pressed={day === date}
              aria-label={dayLabel(day)} onClick={() => chooseDay(day)}>{day.slice(0, 4)}</button>)}
          </div>
        </div>
      )}
      {stops.length > 0 && <div className="time-jump-stops">
        <div className="jump-days">
          <button type="button" aria-label="Previous day with memories" disabled={!previous} onClick={() => chooseDay(previous)}><PrevIcon/></button>
          <strong aria-live="polite">{group.length} {group.length === 1 ? 'moment' : 'moments'} this day</strong>
          <button type="button" aria-label="Next day with memories" disabled={!next} onClick={() => chooseDay(next)}><NextIcon/></button>
        </div>
        {onPlayDay && group.length > 1 && group.every(knownDay) && (
          <button type="button" className="jump-replay" onClick={() => {
            onClose();
            onPlayDay(group, dayLabel(date));
          }}><PlayIcon aria-hidden="true" />Relive this day</button>
        )}
        <div className="jump-list" ref={list}>
          {group.map((memory, i) => (
            <button key={memory.id} type="button" aria-current={i === closest}
              onClick={() => onChoose(memory.timeMs, memory)}>
              <span>{memory.title}</span>
              <time dateTime={memory.timeEstimated && memory.day || new Date(memory.timeMs).toISOString()}>{
                [memory.timeEstimated ? memory.whenTime : clockFace(memory.timeMs, shift).whenTime, memory.place || memory.whenDate]
                  .filter(Boolean).join(' · ')}</time>
            </button>
          ))}
        </div>
      </div>}
    </div>
  );
}

export function TimeMachine({
  model, beats, activeMemory, searchedPlace, currentMs, playing, sunLighting,
  playbackRate = 1, onPlaybackRate, onTogglePlay, onToggleSun, onScrub, onScrubEnd, onStep, onInspect, onPlayDay,
}: Props) {
  const { startMs: start, stopMs: stop } = model.timeline;
  const span = stop - start;
  const canPlay = Number.isFinite(span) && span > 0;
  /** Where the playhead is. A place can have a date outside the clock of its story. */
  const at = Number.isFinite(currentMs) ? currentMs : start;
  /** Its mark on the bar. */
  const ms = Math.max(start, Math.min(stop, at));
  const deck = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const pickerId = useId();
  const [jumpOpen, setJumpOpen] = useState(false);
  const [width, setWidth] = useState(620);
  /** The same width, counted in text of the usual size. */
  const [room, setRoom] = useState(620);
  const [hover, setHover] = useState<{ ms: number; index: number } | null>(null);
  const drag = useRef<{ pointer: number; origin: number; last: number } | null>(null);
  const located = useMemo(() => model.memories.filter(canLocate), [model.memories]);
  const stops = useMemo(() => timeStops(located, start, stop), [located, start, stop]);
  /** The ones that have a place on the clock. */
  const dated = useMemo(() => stops.filter((m) => !m.undated), [stops]);
  const timeZone = searchedPlace ? photoZone(searchedPlace.lat, searchedPlace.lon) : activeMemory?.timeZone ?? model.timeline.timeZone;
  const { recorded } = model.timeline;
  const [zoom, setZoom] = useState({ span: 0, anchor: 0 });
  const choices = useMemo(() => availableScales(span, !recorded && dated.length > 0 && dated.every(m => m.timeEstimated)), [span, dated, recorded]);
  const level = choices.find(c => c.ms === zoom.span) ?? choices[0]!;
  const changeScale = (duration: number) => {
    setHover(null);
    setZoom({ span: duration, anchor: ms });
  };
  // Playback keeps its original rhythm. Zoomed markings show elapsed minutes,
  // even across a long gap between two equally spaced scrapbook beats.
  const rhythm = level.ms ? undefined : beats;
  const bounds = timeWindow(start, stop, zoom.anchor, level.ms);
  const outside = ms < bounds.start || ms > bounds.stop;
  const { start: left, stop: right } = outside ? timeWindow(start, stop, ms, level.ms) : bounds;
  useLayoutEffect(() => {
    if (outside && level.ms) {
      setHover(null);
      setZoom({ span: level.ms, anchor: ms });
    }
  }, [outside, level.ms, ms]);
  const fractionAt = (value: number) => rhythm ? storyFraction(rhythm, value) : canPlay ? (value - left) / (right - left) : 0;
  const progress = fractionAt(ms);
  const visible = useMemo(() => !level.ms ? dated : dated.filter(m => m.timeMs >= left && m.timeMs <= right), [dated, left, right, level.ms]);
  const marks = useMemo(() => rulerLabels(visible, left, right, room, rhythm, timeZone, recorded),
    [visible, left, right, room, rhythm, timeZone, recorded]);
  const dots = useMemo(() => groupStops(visible, left, right, width, rhythm), [visible, left, right, width, rhythm]);

  // Before the first picture, because the labels for a wider bar would stand on each other.
  useLayoutEffect(() => {
    const el = ruler.current;
    if (!el) return;
    const tick = el.querySelector('.time-tick');
    const measure = () => {
      const wide = el.getBoundingClientRect().width;
      if (!wide) return;
      // The labels are chosen for text of 11.5 px. A phone can draw it twice as large.
      const larger = tick ? Math.max(1, tick.getBoundingClientRect().height / 11.5) : 1;
      setWidth(Math.round(wide));
      setRoom(Math.round(wide / larger));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (tick) observer.observe(tick);
    return () => observer.disconnect();
  }, [canPlay]);

  // Large text makes the bar taller. What stands above it ends where it begins.
  const shown = Number.isFinite(ms);
  useEffect(() => {
    const bar = deck.current;
    const app = bar?.closest<HTMLElement>('.atlas-app');
    if (!bar || !app) return;
    const observer = new ResizeObserver(() => {
      const { height } = bar.getBoundingClientRect();
      if (height) app.style.setProperty('--atlas-deck-height', `${Math.ceil(height)}px`);
    });
    observer.observe(bar);
    return () => {
      observer.disconnect();
      app.style.removeProperty('--atlas-deck-height');
    };
  }, [shown]);

  useEffect(() => {
    setHover(null);
    setZoom({ span: 0, anchor: 0 });
    setJumpOpen(false);
    drag.current = null;
  }, [model]);

  usePressOutside(jumpOpen, target => Boolean(target.closest('.time-date, .time-jump')), () => setJumpOpen(false));
  useEffect(() => {
    if (!jumpOpen) return;
    const dismiss = (e: Event) => {
      if (!(e.target instanceof Element) || !e.target.closest('.time-date, .time-jump')) setJumpOpen(false);
    };
    document.addEventListener('focusin', dismiss);
    return () => document.removeEventListener('focusin', dismiss);
  }, [jumpOpen]);

  if (!shown) return null;
  const lon = searchedPlace?.lon ?? activeMemory?.lon;
  const sun = solarLocal(at, lon);
  const noDates = !!model.timeline.undated;
  // The clock has to stand at some hour of a day without one. That hour is not the place's own.
  const here = activeMemory ?? activeMemoryAt(model.memories, at);
  const guess = !searchedPlace && here?.timeEstimated && (here.undated || here.timeMs === at) ? here : null;
  const when = noDates ? { whenDate: 'No dates', whenTime: 'on this map', zoneLabel: '' }
    : guess ? { whenDate: guess.whenDate, whenTime: guess.whenTime, zoneLabel: '' }
    : timeZone ? civilTime(at, timeZone) : { ...sun, zoneLabel: lon != null ? 'solar' : 'UTC' };
  const place = searchedPlace?.label || activeMemory?.place;
  const zone = when.zoneLabel;
  const clockText = [when.whenTime, zone].filter(Boolean).join(' ');
  const valueText = [when.whenDate, clockText, place].filter(Boolean).join(' ');
  const reverse = playbackRate < 0;
  const replay = !playing && (reverse ? ms <= start : ms >= stop);
  // Two photographs can share either endpoint. The physical order of these
  // ties must agree with adjacentMemory, which preserves source order. Like it,
  // they go on to the places that a story has after the end of its own clock.
  const first = located[0];
  const last = located.at(-1);
  const selected = activeMemory && (activeMemory.undated || activeMemory.timeMs === at) && canLocate(activeMemory) ? activeMemory : null;
  const prev = first && (selected ? first.id !== selected.id : first.timeMs < at);
  const next = last && (selected ? last.id !== selected.id : last.timeMs > at || last.undated);
  const closePicker = () => {
    setJumpOpen(false);
    if (!byMouse()) opener.current?.focus({ preventScroll: true });
  };
  const jump = (instant: number, memory?: AtlasMemory) => {
    closePicker();
    if (playing) onTogglePlay();
    if (memory && onInspect) onInspect(memory);
    else { onScrub(instant); onScrubEnd(instant); }
  };

  function point(e: React.PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const radius = e.shiftKey ? 0 : e.pointerType === 'mouse' ? 8 : 14;
    return seekAt(visible, left, right, e.clientX - box.left, box.width, radius, rhythm);
  }

  function begin(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || drag.current) return;
    if (playing) onTogglePlay();
    setJumpOpen(false);
    const target = point(e);
    drag.current = { pointer: e.pointerId, origin: ms, last: target.ms };
    setHover(target);
    onScrub(target.ms);
    // A tap must still work in browsers that don't grant capture.
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no capture */ }
  }

  function move(e: React.PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (gesture && gesture.pointer !== e.pointerId) return;
    const target = point(e);
    setHover(target);
    if (!gesture || target.ms === gesture.last) return;
    gesture.last = target.ms;
    onScrub(target.ms);
  }

  function end(e: React.PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== e.pointerId) return;
    drag.current = null;
    setHover(null);
    if (e.type === 'pointercancel') {
      onScrub(gesture.origin);
      return;
    }
    const target = e.type === 'pointerup' ? point(e).ms : gesture.last;
    if (gesture.last !== target) onScrub(target);
    onScrubEnd(target);
    if (level.ms && (target === left || target === right)) changeWindow(target);
  }

  function changeWindow(anchor: number) {
    setZoom({ span: level.ms, anchor });
  }

  const keySeek = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); onTogglePlay(); return; }
    if (['+', '=', '-', '0'].includes(e.key) && choices.length > 1) {
      e.preventDefault();
      e.stopPropagation();
      const index = e.key === '0' ? 0 : choices.indexOf(level) + (e.key === '-' ? -1 : 1);
      const option = choices[index];
      if (option) changeScale(option.ms);
      return;
    }
    const next = rhythm ? stepTime(e.key, progress * 100, 0, 100) : stepTime(e.key, ms, left, right);
    const target = rhythm && next !== null ? Math.round(storyTimeAt(rhythm, next / 100)) : next;
    if (target == null) return;
    e.preventDefault();
    setHover(null);
    if (playing) onTogglePlay();
    onScrub(target);
    onScrubEnd(target);
    if (level.ms && (target === left || target === right)) changeWindow(target);
  };

  const marker = hover && visible[hover.index];
  const preview = hover && (marker?.timeEstimated ? { ...marker, zoneLabel: '' }
    : timeZone ? civilTime(hover.ms, timeZone) : { ...solarLocal(hover.ms), zoneLabel: 'UTC' });

  return (
    <div className="atlas-timemachine time-deck" ref={deck} role="group" aria-label="Time machine"
      onKeyDown={event => {
        if (jumpOpen && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closePicker();
        }
      }}
    >
      <button type="button" className="time-date" ref={opener} title={noDates ? undefined : 'Jump to date · ' + valueText}
        aria-label={noDates ? 'No dates on this map' : 'Jump to date · ' + valueText} aria-expanded={jumpOpen}
        aria-controls={jumpOpen ? pickerId : undefined} aria-haspopup="dialog"
        disabled={noDates || (!canPlay && !stops.length)}
        onClick={() => { if (playing) onTogglePlay(); setJumpOpen(!jumpOpen); }}>
        <svg className="time-calendar" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor"
          fill="none" strokeWidth="1.65" strokeLinecap="round">
          <rect x="3.5" y="5" width="17" height="16" rx="3" />
          <path d="M8 3v4M16 3v4M4 10h16M8 14h2M14 14h2M8 17h2" />
        </svg>
        <span className="time-stamp">
          <strong>{when.whenDate}</strong>
          {clockText && <span>{clockText}</span>}
        </span>
        {!noDates && <svg className="time-chevron" aria-hidden="true" viewBox="0 0 16 16" stroke="currentColor"
          fill="none" strokeWidth="1.5" strokeLinecap="round"><path d="m4 10 4-4 4 4" /></svg>}
      </button>
      {jumpOpen && (
        <DateJump id={pickerId} timeZone={timeZone} zoneAtMoment={searchedPlace ? undefined : here?.timeZone}
          lon={lon} ms={at} start={start} stop={stop} stops={dated}
          onPlayDay={onPlayDay} onChoose={jump} onClose={closePicker} />
      )}
      <div className="time-transport">
        <button type="button" title="Previous memory" aria-label="Previous memory" disabled={!prev} onClick={() => onStep(-1)}>
          <PrevIcon aria-hidden="true" /><span>Previous</span>
        </button>
        <button type="button" className="time-play" disabled={!canPlay} onClick={onTogglePlay}
          title={playing ? 'Pause' : reverse ? 'Play back through earlier memories' : 'Play forward through memories'}
          aria-description={reverse ? 'Moves backward in time' : 'Moves forward in time'}
          aria-label={playing ? 'Pause' : replay ? 'Replay' : 'Play'}>
          {playing ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" style={{ transform: reverse ? 'scaleX(-1)' : undefined }} />}
          <span>{playing ? 'Pause' : replay ? 'Replay' : 'Play'}</span>
        </button>
        <button type="button" title="Next memory" aria-label="Next memory" disabled={!next} onClick={() => onStep(1)}>
          <NextIcon aria-hidden="true" /><span>Next</span>
        </button>
      </div>
      {canPlay ? (
        <div className="time-strip">
          {choices.length > 1 && (
            <label className="time-scale" title="Timeline zoom">
              <span aria-hidden="true">{level.short}</span>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
              <select aria-label="Timeline zoom" value={level.ms} onChange={e => changeScale(Number(e.target.value))}>
                {choices.map(c => <option key={c.ms} value={c.ms}>{c.label}</option>)}
              </select>
            </label>
          )}
          <div className="time-ruler" ref={ruler} role="slider" tabIndex={0}
            aria-label="Scrub time" aria-valuemin={left} aria-valuemax={right}
            aria-valuenow={ms} aria-valuetext={valueText}
            onPointerDown={begin} onPointerMove={move} onPointerUp={end}
            onPointerCancel={end} onLostPointerCapture={end}
            onPointerLeave={e => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) { end(e); setHover(null); }
            }}
            onKeyDown={keySeek}>
            <div className="time-line" aria-hidden="true">
              <div className="time-fill" style={{ width: position(progress) }} />
              {dots.map(dot => (
                <span key={dot.fraction} className="time-stop" style={{
                  left: position(dot.fraction),
                  height: Math.min(16, 6 + 2 * Math.log2(dot.count)),
                }}/>
              ))}
              <span className="time-cursor" style={{ left: position(progress) }} />
            </div>
            {marks.map(mark => (
              <span key={mark.fraction} aria-hidden="true" className="time-tick" style={{ left: position(mark.fraction),
                transform: mark.fraction === 0 ? 'none' : mark.fraction === 1 ? 'translateX(-100%)' : 'translateX(-50%)',
              }}>{room < 124 && marks.length === 1 ? mark.label.split(' · ').at(-1) : mark.label}</span>
            ))}
            {hover && preview && (
              <div className="time-preview" aria-hidden="true" style={{ left: position(fractionAt(hover.ms)) }}>
                {marker && <strong>{marker.place || marker.title}</strong>}
                <span>{[preview.whenDate, [preview.whenTime, preview.zoneLabel].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</span>
              </div>
            )}
          </div>
        </div>
      ) : <div className="time-still">{!noDates ? 'Single moment' : stops.length > 1 ? 'Previous and Next go from place to place' : ''}</div>}
      {onPlaybackRate && (
        <label className="time-rate" title="Playback speed and direction">
          <ArrowIcon className={reverse ? 'time-way is-back' : 'time-way'} aria-hidden="true" />
          <span aria-hidden="true">{Math.abs(playbackRate)}×</span>
          <select value={playbackRate} aria-label="Playback speed and direction" disabled={!canPlay}
            onChange={event => onPlaybackRate(Number(event.target.value))}>
            {[-4, -2, -1, -0.5, 0.5, 1, 2, 4].map(rate =>
              <option key={rate} value={rate}>{rate < 0 ? 'Backward' : 'Forward'} · {Math.abs(rate)}×</option>)}
          </select>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        </label>
      )}
      <button type="button" className="time-sun" title={sunLighting ? 'Turn off day/night lighting' : 'Light the globe for this moment'}
        aria-label="Day and night lighting" aria-pressed={sunLighting} onClick={onToggleSun}>
        {sun.tod === 'night' && lon != null ? <MoonIcon aria-hidden="true" /> : <SunIcon aria-hidden="true" />}
      </button>
    </div>
  );
}
