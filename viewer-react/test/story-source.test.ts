import { describe, expect, it } from 'vitest';
import { explicitStoryWins, isBundledSampleStory } from '../src/story/useStory.js';

describe('explicit story source', () => {
  const origin = 'https://atlas.example';

  it('labels the bundled sample as a demo even when its URL is explicit', () => {
    expect(isBundledSampleStory(null, origin)).toBe(true);
    expect(isBundledSampleStory('/stories/sample-pacific-journey.json', origin)).toBe(true);
    expect(isBundledSampleStory(`${origin}/stories/sample-pacific-journey.json`, origin)).toBe(true);
    expect(isBundledSampleStory('https://elsewhere.example/stories/sample-pacific-journey.json', origin)).toBe(false);
    expect(isBundledSampleStory('/stories/personal-journey.json', origin)).toBe(false);
  });

  it('chooses an explicit story over configured Memory, but respects explicit Memory', () => {
    expect(explicitStoryWins('/stories/sample-pacific-journey.json', null)).toBe(true);
    expect(explicitStoryWins('/stories/sample-pacific-journey.json', 'https://memory.example')).toBe(false);
    expect(explicitStoryWins(null, null)).toBe(false);
  });
});
