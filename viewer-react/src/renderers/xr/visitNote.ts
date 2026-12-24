import type { NearbyPlace } from '../../memory/nearbyPlaces.js';
import type { MemoryWeather } from '../../memory/weather.js';
import type { SamplePlaceContext } from '../../story/samplePlaces.js';

export interface PlaceNote {
  heading: string;
  lines: string[];
}

/** The headset has room for a short extract. Keep the credit in its own
 * row, even when the name or extract is longer than the panel. */
function excerpt(input: string, width: number, maxLines: number): string[] {
  let rest = input.trim().replace(/\s+/g, ' ');
  const first = rest.match(/^.{24,}?[.!?](?=\s|$)/u)?.[0];
  if (maxLines > 1 && rest.length > width * maxLines && first && first.length <= width * maxLines) rest = first;
  const lines: string[] = [];
  while (rest && lines.length < maxLines) {
    const last = lines.length === maxLines - 1;
    let end = width;
    if (rest.length > width) {
      const space = rest.lastIndexOf(' ', width - (last ? 1 : 0));
      end = space > 0 ? space : width - (last ? 1 : 0);
      if (last) {
        lines.push(rest.slice(0, end) + '…');
        break;
      }
    }
    lines.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  return lines;
}

export function visitNote(
  context?: SamplePlaceContext, description?: string, nearby?: NearbyPlace[] | null,
): PlaceNote | null {
  // A search result is a suggestion, never evidence of a visit. Label it
  // explicitly even if the reported distance to the article pin is zero.
  const suggestion = nearby?.[0];
  if (suggestion && !description?.trim() && context?.scope !== 'landmark') {
    const distance = suggestion.distanceM >= 1000 ? (suggestion.distanceM / 1000).toFixed(1) + ' km' : '';
    // A long name and a distance compete for the same line, so such a name goes
    // before the description. Some articles have none.
    const long = suggestion.title.length > 19 - (distance ? distance.length + 3 : 0);
    const heading = long ? 'Nearby' : 'Nearby · ' + suggestion.title;
    const detail = [long && suggestion.title, suggestion.excerpt].filter(Boolean).join(': ');
    return {
      heading: heading + (distance ? ' · ' + distance : ''),
      lines: [...excerpt(detail, 32, 3), 'Wikipedia · CC BY-SA 4.0'],
    };
  }
  if (context) return {
    heading: excerpt(context.title, 27, 1)[0],
    lines: [...excerpt(context.description, 32, 3), ...excerpt(context.source, 34, 2)],
  };
  return description?.trim() ? { heading: 'About this place', lines: excerpt(description, 32, 4) } : null;
}

// The full caption and credits stay in Details. Reserve the two lines on
// the card for the user's text rather than repeating the date and title.
// Without a date, the place tells a first line that Atlas wrote.
export function captionExcerpt(caption: string, title: string, whenDate: string, place = ''): string | undefined {
  const lines = caption.split('\n').map(line => line.trim()).filter(Boolean);
  const dated = (line?: string) => !!whenDate && !!line?.startsWith(whenDate);
  return lines.filter((line, i) => {
    if (i === 0 && (line === title || (line.startsWith(title + ' · ') &&
      (dated(lines[1]) || (!whenDate && place.startsWith(line.slice(title.length + 3))))))) return false;
    if (i === 0 && /^A (photo|photograph|video|recording) (taken in|from) /.test(line) &&
        lines[1] && !dated(lines[1]) && dated(lines[2])) return false;
    if (line === whenDate || line === whenDate + ' (estimated)' || (dated(line) && line.startsWith(whenDate + ' · '))) return false;
    return !/^(?:Weather|Nearby|Wikipedia contributors) · /.test(line);
  }).join(' ') || undefined;
}

export function clockWeather(weather: MemoryWeather | null): string[] {
  if (!weather) return [];
  const lines = [Math.round(weather.tempC) + '°C' + (weather.code < 0 ? '' : ' · ' + weather.label)];
  const day = weather.day;
  if (weather.overrideClock) lines.unshift('Chosen · ' + weather.overrideClock);
  if (day) {
    if (day.highC != null && day.lowC != null) lines.push('High ' + Math.round(day.highC) + '° · Low ' + Math.round(day.lowC) + '°');
    lines.push('Meteostat · CC BY 4.0');
  } else if (weather.illustrative) {
    lines.push('Illustrative weather');
  } else if (weather.attribution) {
    lines.push('Meteostat · CC BY 4.0');
  }
  return lines;
}
