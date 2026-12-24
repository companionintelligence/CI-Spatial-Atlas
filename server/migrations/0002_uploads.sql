-- Upload totals per account, and indexes for finding stories by owner.
--
-- Safe on the live database: it adds a table and indexes, and changes no row
-- that is already there. Wrangler records each migration and runs it once.
-- Every statement is also IF NOT EXISTS, so running the file again does nothing.

-- One row per uploaded file. An account's rows are summed before its next
-- upload is accepted. The file itself is in R2, under the same key.
CREATE TABLE IF NOT EXISTS uploads (
  key TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS uploads_subject ON uploads (subject, bytes);

-- A story list shows the public stories and the caller's own.
CREATE INDEX IF NOT EXISTS stories_owner ON stories (json_extract(doc, '$.access.oidcSubject'), updated_at);
CREATE INDEX IF NOT EXISTS stories_visibility ON stories (json_extract(doc, '$.access.visibility'), updated_at);
