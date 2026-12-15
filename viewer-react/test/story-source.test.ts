import { describe, expect, it } from 'vitest';
import { credentialsForMemory, explicitStoryWins, isBundledSampleStory } from '../src/story/useStory.js';

describe('explicit story source', () => {
  const origin = 'https://atlas.example';

  it('labels the bundled sample as a demo even when its URL is explicit', () => {
    expect(isBundledSampleStory(null, origin)).toBe(true);
    expect(isBundledSampleStory('/stories/sample-pacific-journey.json', origin)).toBe(true);
    expect(isBundledSampleStory(`${origin}/stories/sample-pacific-journey.json`, origin)).toBe(true);
    expect(isBundledSampleStory('https://elsewhere.example/stories/sample-pacific-journey.json', origin)).toBe(false);
    expect(isBundledSampleStory('/stories/personal-journey.json', origin)).toBe(false);
  });

  it('chooses an explicit story over configured or saved Memory', () => {
    expect(explicitStoryWins('/stories/sample-pacific-journey.json', null)).toBe(true);
    expect(explicitStoryWins('/stories/sample-pacific-journey.json', 'https://memory.example')).toBe(true);
    expect(explicitStoryWins(null, null)).toBe(false);
  });
});

describe('Memory credentials follow their selected address', () => {
  const credentials = {
    urlToken: 'url-token', urlApiKey: 'url-key', storedToken: 'same-server-token',
    buildToken: 'build-token', buildApiKey: 'build-key',
  };

  it('accepts URL credentials only for an explicit ?memory= connection', () => {
    expect(credentialsForMemory('address-bar', credentials)).toEqual({ token: 'url-token', apiKey: 'url-key' });
    expect(credentialsForMemory('saved', credentials)).toEqual({ token: 'same-server-token', apiKey: undefined });
    expect(credentialsForMemory('saved', { ...credentials, storedToken: undefined })).toEqual({ token: undefined, apiKey: undefined });
    expect(credentialsForMemory(null, credentials)).toEqual({ token: 'same-server-token', apiKey: undefined });
  });

  it('uses a build credential only for the build Memory, after an exact-server token', () => {
    expect(credentialsForMemory('build', credentials)).toEqual({ token: 'same-server-token', apiKey: 'build-key' });
    expect(credentialsForMemory('build', { ...credentials, storedToken: undefined }))
      .toEqual({ token: 'build-token', apiKey: 'build-key' });
  });
});
