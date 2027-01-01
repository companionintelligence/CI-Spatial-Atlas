
Copies of `backend/apps/api/src/domains/graphql/__generated__/schema.graphql` from companionintelligence/Companion-Memory, byte for byte. `memory-schema.test.ts` validates every query that `src/memory.ts` exports against them.

- `main.graphql`: Memory's `main` at d62d15b71. Every plain query has to pass here, because Atlas sends those to any Memory.
- `exclude-event-types.graphql`: companionintelligence/Companion-Memory#4151 at 2e6284573, which adds `SearchInput.excludeEventTypes`. The `_EXCLUDING` queries have to pass here. On `main.graphql` they have to fail with the message `lacksExcludeEventTypes` looks for, since that failure is what sends Atlas back to the plain query.

To refresh one, copy the file from the Memory commit and put its hash here:

```sh
git -C <Companion-Memory checkout> show <commit>:backend/apps/api/src/domains/graphql/__generated__/schema.graphql > main.graphql
```
