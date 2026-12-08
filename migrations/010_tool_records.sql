-- 010_tool_records: tool records (trust layer, phase 1; docs/plans/trust-layer-phase-1.md).
--
-- ADDITIVE ONLY: one nullable column, two append-only tables, triggers. The
-- previous release boots against this schema and reads tool revisions as plain
-- observations; it can still create records and reports. The one thing it
-- cannot do is propose a revision of a tool record (it would write no tool
-- data): revisions_tool_consistency refuses that, which is the safe failure.

-- The frozen tool object of a tool revision (hash schema noosphere-revision/3).
-- NULL on every other revision.
ALTER TABLE revisions ADD COLUMN tool_json TEXT
  CHECK (tool_json IS NULL OR json_valid(tool_json));

-- Which records are tool records. A record becomes one only when it is
-- created (before its first revision), and stays one.
CREATE TABLE tool_records (
  record_id   TEXT PRIMARY KEY REFERENCES records(id),
  created_at  TEXT NOT NULL
);

-- The identifiers each tool revision names, normalized: server card and
-- endpoint URLs share one namespace ("url:..."), registry names another
-- ("registry:..."). An identifier is HELD while a revision naming it is its
-- record's current reviewed revision, or an open candidate.
CREATE TABLE tool_keys (
  key          TEXT NOT NULL CHECK (length(key) BETWEEN 5 AND 600),
  revision_id  TEXT NOT NULL REFERENCES revisions(id),
  record_id    TEXT NOT NULL REFERENCES records(id),
  field        TEXT NOT NULL CHECK (field IN ('server_card_url', 'endpoint_url', 'mcp_registry_name')),
  created_at   TEXT NOT NULL,
  PRIMARY KEY (key, revision_id)
);
CREATE INDEX tool_keys_record ON tool_keys(record_id);

CREATE TRIGGER tool_records_no_update BEFORE UPDATE ON tool_records
BEGIN SELECT RAISE(ABORT, 'tool records are append-only'); END;
CREATE TRIGGER tool_records_no_delete BEFORE DELETE ON tool_records
BEGIN SELECT RAISE(ABORT, 'tool records are append-only'); END;
CREATE TRIGGER tool_keys_no_update BEFORE UPDATE ON tool_keys
BEGIN SELECT RAISE(ABORT, 'tool keys are append-only'); END;
CREATE TRIGGER tool_keys_no_delete BEFORE DELETE ON tool_keys
BEGIN SELECT RAISE(ABORT, 'tool keys are append-only'); END;

-- A record joins tool_records only before its first revision.
CREATE TRIGGER tool_records_before_first_revision
BEFORE INSERT ON tool_records
WHEN EXISTS (SELECT 1 FROM revisions WHERE record_id = NEW.record_id)
BEGIN
  SELECT RAISE(ABORT, 'a record becomes a tool record only when it is created');
END;

-- /3 is exactly the tool revisions: a valid tool object, kind observation, no
-- verify. /1 and /2 carry no tool.
CREATE TRIGGER revisions_tool_shape
BEFORE INSERT ON revisions
BEGIN
  SELECT CASE WHEN NEW.hash_schema = 'noosphere-revision/3' AND (
      NEW.tool_json IS NULL
      OR json_type(NEW.tool_json) IS NOT 'object'
      OR NEW.kind <> 'observation'
      OR NEW.verify_json IS NOT NULL
      OR json_extract(NEW.tool_json, '$.type') NOT IN ('mcp_server', 'api')
      OR json_extract(NEW.tool_json, '$.type') IS NULL
      OR json_type(NEW.tool_json, '$.website_url') IS NOT 'text'
      OR json_extract(NEW.tool_json, '$.submitter_relation') NOT IN ('operator', 'user', 'other')
      OR json_extract(NEW.tool_json, '$.submitter_relation') IS NULL
    ) THEN RAISE(ABORT, 'revision /3 needs a valid tool, kind observation and no verify') END;
  SELECT CASE WHEN NEW.hash_schema <> 'noosphere-revision/3' AND NEW.tool_json IS NOT NULL
    THEN RAISE(ABORT, 'only revision /3 carries a tool') END;
END;

-- A revision carries a tool exactly when its record is a tool record.
CREATE TRIGGER revisions_tool_consistency
BEFORE INSERT ON revisions
WHEN (NEW.tool_json IS NOT NULL) <> EXISTS (SELECT 1 FROM tool_records WHERE record_id = NEW.record_id)
BEGIN
  SELECT RAISE(ABORT, 'a tool record''s revisions carry a tool, and only theirs do');
END;

-- A key belongs to a tool revision of the same record, and is refused while
-- ANOTHER record holds it. The application checks first (409 tool_exists),
-- inside the same IMMEDIATE transaction; this is the defense in depth.
CREATE TRIGGER tool_keys_shape
BEFORE INSERT ON tool_keys
WHEN NOT EXISTS (SELECT 1 FROM revisions
                  WHERE id = NEW.revision_id AND record_id = NEW.record_id AND tool_json IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'a tool key belongs to a tool revision of the same record');
END;

CREATE TRIGGER tool_keys_one_live_holder
BEFORE INSERT ON tool_keys
WHEN EXISTS (
  SELECT 1 FROM tool_keys k
    JOIN revision_review rr ON rr.revision_id = k.revision_id
    JOIN records r ON r.id = k.record_id
   WHERE k.key = NEW.key AND k.record_id <> NEW.record_id
     AND (rr.state = 'candidate' OR (rr.state = 'reviewed' AND r.current_revision_id = k.revision_id))
)
BEGIN
  SELECT RAISE(ABORT, 'tool identifier is held by another live tool record');
END;
