import { useState } from 'react';
import { canChoosePhotoWeather, choosePhotoWeather, lookUpWeather, weatherAt } from '../memory/stationWeather.js';
import type { MemoryWeather, WeatherDay } from '../memory/weather.js';
import type { AtlasMemory } from '../model/atlasModel.js';
import { CloudIcon, SunIcon } from './icons.js';
import { FetchButton } from './FetchButton.js';
import './DayWeather.css';

const HOUR = 3_600_000;
const value = (n: number) => String(Math.round(n * 10) / 10);
const credit: Record<string, string> = {
  ghcnh: 'NOAA GHCN', metar: 'METAR', dwd_poi: 'DWD', dwd_mosmix: 'DWD MOSMIX', metno_forecast: 'MET Norway',
};

function HourlyWeather({ day, memory, chosen }: {
  day: WeatherDay; memory: AtlasMemory; chosen: boolean;
}) {
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: day.zone, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
  const zoneClock = new Intl.DateTimeFormat('en-US', { timeZone: day.zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const values = day.hours.map(h => h.tempC).filter(t => t !== null);
  const min = Math.min(...values), max = Math.max(...values);
  const [selection, setSelection] = useState<number>();
  const current = day.hours.findIndex(h => h.epochHour === Math.floor(day.instant / HOUR));
  const index = Math.max(0, Math.min(day.hours.length - 1, selection ?? current));
  const selected = day.hours[index]!;
  const time = selected.epochHour * HOUR;
  const personal = canChoosePhotoWeather(memory);
  const recorded = day.hours.findIndex(h => h.epochHour === Math.floor(memory.timeMs / HOUR));
  const original = Math.max(0, recorded); // first report for a fractional-zone midnight
  const apply = (next: number | null) => {
    if (choosePhotoWeather(memory, next)) setSelection(undefined);
  };
  const detail = selected.tempC == null ? 'No reading' :
    value(selected.tempC) + '°C · ' + selected.label + (selected.precipitationMm != null ? ' · ' + value(selected.precipitationMm) + ' mm' : '');
  return <>
    <p>{day.stationName} · {value(day.distanceKm)} km away</p>
    <div className="weather-observation">
      <time dateTime={new Date(time).toISOString()}>{zoneClock.format(time)}</time> · {detail}
    </div>
    <div className="weather-strip">
      <ol className="weather-hours" aria-hidden="true">
        {day.hours.map((hour, i) => {
          const ratio = hour.tempC == null ? 0 : (hour.tempC - min) / Math.max(1, max - min);
          return <li key={hour.epochHour} data-active={index === i}>
            <i style={{ height: hour.tempC == null ? 0 : (14 + 76 * ratio) + '%' }}/>
          </li>;
        })}
      </ol>
      <input type="range" min="0" max={day.hours.length - 1} step="1" value={index}
        aria-label="Explore hourly weather" aria-valuetext={zoneClock.format(time) + ' · ' + detail}
        onChange={event => setSelection(event.currentTarget.valueAsNumber)}/>
    </div>
    <div className="weather-hours-axis" aria-hidden="true">
      {[0, 1, 2, 3].map(i => (
        <span key={i}>{clock.format(day.hours[Math.round(i * (day.hours.length - 1) / 3)]!.epochHour * HOUR)}</span>
      ))}
    </div>
    {personal && <div className="weather-choice">
      <p role="status">Recorded hour · {zoneClock.format(day.hours[original]!.epochHour * HOUR)}.
        {chosen ? ' Only the weather uses your chosen hour.' : ' Slide to choose a different hour for this photo.'}</p>
      {index !== current && index !== original && selected.tempC != null &&
        <button type="button" onClick={() => apply(index)}>Use this hour for weather</button>}
      {chosen && <button type="button" onClick={() => apply(null)}>Reset to recorded hour</button>}
    </div>}
    <p>Station time · {day.zone.replaceAll('_', ' ')}. Includes estimates where reports were missing.</p>
    <p>Hourly selection and converted conditions from {day.providers.map(p => credit[p] || p).join(', ') || 'weather stations'} via Meteostat.</p>
  </>;
}

function WeatherCard({ weather, memory }: { weather: MemoryWeather; memory: AtlasMemory }) {
  const { day } = weather;
  const caption = day ? new Intl.DateTimeFormat('en-US', {
    timeZone: day.zone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(day.instant) : null;
  const condition = <span className="weather-condition">
    {weather.code === 0 ? <SunIcon aria-hidden="true"/> : weather.code >= 51 ? (
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M6 15a4.5 4.5 0 0 1-.2-9 6.5 6.5 0 0 1 12.4 1A4 4 0 1 1 18 15H6Z"/>
        {weather.code >= 71 && weather.code <= 77 || weather.code === 85 || weather.code === 86 ?
          <path d="M7 19h.2M12 21h.2M17 19h.2"/> : <path d="m8 18-1 2m6-2-1 3m6-3-1 2"/>}
      </svg>
    ) : weather.code > 0 && <CloudIcon aria-hidden="true"/>}
    <b>{value(weather.tempC)}°C</b> {weather.label}
  </span>;
  if (!day) return <>
    {condition}
    <small>{weather.illustrative ? 'Illustrated conditions for this story' : 'Weather saved with this memory'}</small>
  </>;
  return <>
    <details>
      <summary aria-label={`Weather, ${value(weather.tempC)}°C, ${weather.label}. ${weather.overrideClock ? 'Chosen hour' : 'Hourly details for'} ${caption}`}>
        {condition}
        <span className="weather-date">{weather.overrideClock ? 'Chosen hour' : weather.source === 'mixed' ? 'Saved + station' : 'Station'} · {caption}</span>
        <span className="weather-range">
          {day.highC != null && day.lowC != null ?
            <span>High <b>{Math.round(day.highC)}°</b> · Low <b>{Math.round(day.lowC)}°</b></span> :
            <span>Partial day</span>}
          {day.precipitationMm != null ? <span>{value(day.precipitationMm)} mm precip.</span> :
            weather.windSpeedKmh != null && <span>Wind {Math.round(weather.windSpeedKmh)} km/h</span>}
        </span>
      </summary>
      <HourlyWeather key={day.stationId + day.date} day={day} memory={memory} chosen={!!weather.overrideClock}/>
    </details>
    <small>Adapted from <a href="https://meteostat.net/docs/license" target="_blank" rel="noopener noreferrer">Meteostat</a>
      {' · '}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></small>
  </>;
}

function RequestWeather({ memory }: { memory: AtlasMemory }) {
  const [state, setState] = useState<'ready' | 'pending' | 'missing' | 'error'>('ready');
  const load = async () => {
    setState('pending');
    try {
      setState(await lookUpWeather(memory) ? 'ready' : 'missing');
    } catch { setState('error'); }
  };
  return <div className="weather-request" aria-busy={state === 'pending'}>
    <p>Meteostat receives a nearby station ID and year. If the report is missing or can’t be read, Atlas checks one more station. Your exact location and date stay here.</p>
    <div role="status">{state === 'missing' ? 'No nearby station reported this hour.' :
      state === 'error' ? 'Couldn’t reach the station archive. Check your connection.' : null}</div>
    <FetchButton busy={state === 'pending'} onPress={() => void load()}>
      <CloudIcon aria-hidden="true"/>
      {state === 'pending' ? 'Checking station…' : state === 'ready' ? 'Look up weather' : 'Try again'}
    </FetchButton>
  </div>;
}

/** Preserve the day in the inspector across updates, but clear an expanded
 * breakdown or a failed request when a different memory is selected. */
export function DayWeather({ memory, weather, offline = false }: {
  memory: AtlasMemory;
  weather?: MemoryWeather | null;
  offline?: boolean;
}) {
  const reading = weather ?? weatherAt(memory);
  const canRequest = !offline && !reading?.day && !reading?.illustrative && !memory.timeEstimated &&
    memory.lat != null && memory.lon != null && Math.abs(memory.lat) <= 90 && Math.abs(memory.lon) <= 180 &&
    Number.isFinite(memory.timeMs) && memory.timeMs <= Date.now();
  if (!reading && !canRequest) return null;
  return <section key={memory.id + '/' + memory.timeMs} className="day-weather" tabIndex={-1} aria-label="Weather on this day">
    {reading && <WeatherCard weather={reading} memory={memory}/>}
    {canRequest && (reading ? <details className="weather-more">
      <summary>Weather for the full day</summary><RequestWeather memory={memory}/>
    </details> : <RequestWeather memory={memory}/>)}
  </section>;
}
