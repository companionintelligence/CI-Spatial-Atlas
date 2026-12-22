import { describe, expect, it } from 'vitest';
import { weatherFromMetadata } from '../src/memory/weather.js';
import { deriveModel } from '../src/model/atlasModel.js';
import type { Story } from '@companion-atlas/story';

describe('weather a story carries itself', () => {
  it('reads an attached record, whatever its fields are called', () => {
    expect(weatherFromMetadata({ weather: { tempC: 23, weatherCode: 1, cloudCoverPct: 20, windSpeedKmh: 8 } })).toMatchObject({
      tempC: 23, code: 1, label: 'Partly cloudy', cloudCoverPct: 20, source: 'embedded',
    });
    const w = weatherFromMetadata({ temperatureC: '16', weather_code: 2, precipitationMm: 0 });
    expect(w).toMatchObject({ tempC: 16, code: 2, precipitationMm: 0, source: 'embedded' });
    expect(w?.attribution).toBeUndefined();
  });

  it('needs a temperature in degrees Celsius and a condition', () => {
    expect(weatherFromMetadata({ weather: { temperature: 70, code: 1 } })).toBeNull();
    expect(weatherFromMetadata({ weather: { tempC: 20 } })).toBeNull();
    expect(weatherFromMetadata(undefined)).toBeNull();
  });

  it('carries media EXIF weather into the focused Memory model', () => {
    const embedded = { tempC: 21, code: 0, cloudCoverPct: 4 };
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 'weather-story', title: 'Weather', scenes: [],
      media: [{ id: 'photo', kind: 'image', uri: 'https://example.com/photo.jpg',
        capturedAt: '2020-01-03T05:00:00Z', location: { lat: 48.1, lon: 11.5 },
        exif: { weather: embedded } }],
    };
    expect(deriveModel(story).focused?.weather).toEqual(embedded);
  });

  it('carries item provenance weather into a located marker', () => {
    const embedded = { tempC: 9, code: 61, precipitationMm: 2 };
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 'marker-weather', title: 'Weather', scenes: [],
      items: [{ id: 'place', type: 'marker', position: { lat: 48.1, lon: 11.5 },
        time: { at: '2020-01-03T05:00:00Z' }, source: { kind: 'import', weather: embedded } }],
    };
    expect(deriveModel(story).focused?.weather).toEqual(embedded);
  });
});
