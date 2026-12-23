-- Fill in and sign PDFs (v3, docs/architecture.md "Fill in and sign PDFs").
--
-- The signature and the initials a user made, kept for the next time. Only
-- their owner ever gets them.
CREATE TABLE signatures (
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('signature', 'initials')),
    png        BLOB NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, kind)
) STRICT;

-- An upload that saves an edited file (a filled-in PDF) is made under the
-- file's edit lock (its hash) and from one version of it. Both are checked
-- again when it completes, and it never becomes a new file instead.
ALTER TABLE uploads ADD COLUMN edit_lock TEXT;
ALTER TABLE uploads ADD COLUMN if_version TEXT;
