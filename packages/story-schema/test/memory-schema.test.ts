/**
 * Every GraphQL query the package exports, validated against Companion Memory's own schema
 * (`fixtures/memory-schema`, see its README). A plain query goes to any Memory, so it has to pass on
 * Memory's `main`. An `_EXCLUDING` one needs `SearchInput.excludeEventTypes`: it has to pass with it
 * and be refused without it in the words `lacksExcludeEventTypes` knows, or Atlas would not fall back.
 */
import { readFileSync } from 'node:fs';
import { buildSchema, parse, validate, type GraphQLSchema } from 'graphql';
import { describe, expect, it } from 'vitest';
import * as story from '../src/index.js';
import { lacksExcludeEventTypes } from '../src/index.js';

const schema = (file: string) =>
  buildSchema(readFileSync(new URL(`./fixtures/memory-schema/${file}`, import.meta.url), 'utf8'));
const MAIN = schema('main.graphql');
const WITH_EXCLUDE = schema('exclude-event-types.graphql');

const queries = Object.entries(story)
  .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && /^\s*(query|mutation)\s+\w+/.test(entry[1]))
  .sort(([a], [b]) => a.localeCompare(b));
const refusals = (on: GraphQLSchema, query: string) => validate(on, parse(query)).map((error) => error.message);

describe('the queries Atlas sends to Companion Memory', () => {
  it('are all here', () => {
    expect(queries.map(([name]) => name)).toEqual(expect.arrayContaining([
      'LOCATED_HISTORY_QUERY', 'LOCATED_HISTORY_QUERY_EXCLUDING', 'LOCATED_MEDIA_QUERY', 'LOCATED_MEDIA_QUERY_EXCLUDING',
      'PLACES_QUERY', 'REFRESH_MEDIA_QUERY',
    ]));
  });

  it('validates every batch of recorded legs on both Memory schemas', () => {
    expect(story.POSITION_TRACK_QUERIES).toHaveLength(story.POSITION_TRACK_BATCH);
    for (const query of story.POSITION_TRACK_QUERIES) {
      expect(refusals(MAIN, query)).toEqual([]);
      expect(refusals(WITH_EXCLUDE, query)).toEqual([]);
    }
  });

  for (const [name, query] of queries) {
    if (name.endsWith('_EXCLUDING')) {
      it(`${name} needs excludeEventTypes and says so to a Memory without it`, () => {
        expect(refusals(WITH_EXCLUDE, query)).toEqual([]);
        const refused = refusals(MAIN, query);
        expect(refused.length).toBeGreaterThan(0);
        expect(refused.every(lacksExcludeEventTypes)).toBe(true);
      });
    } else {
      it(`${name} is valid on Memory's main`, () => {
        expect(refusals(MAIN, query)).toEqual([]);
        expect(refusals(WITH_EXCLUDE, query)).toEqual([]);
      });
    }
  }
});
