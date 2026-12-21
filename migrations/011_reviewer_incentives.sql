-- 011_reviewer_incentives: contributor earned links and tool test requests (task 36).
--
-- ADDITIVE ONLY: two nullable columns on contributors, one new table, and
-- default settings rows. The previous release boots against this schema and
-- ignores the new columns and table without error.

ALTER TABLE contributors ADD COLUMN profile_url TEXT;
ALTER TABLE contributors ADD COLUMN profile_url_removed_at TEXT;

-- Settings for earned links (task 36): three reviewed outcome reports on other
-- people's records to show a link; two rejected or quarantined items in 30 days
-- hide it again.
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('link_min_reports', '3'),
  ('link_hide_rejections', '2'),
  ('link_hide_window_days', '30');

-- Review one, get tested: each reviewed independent outcome report a tool
-- operator makes on someone else's tool earns one test request. The UNIQUE
-- constraint on earned_by_annotation ensures one report spends at most once.
CREATE TABLE tool_test_requests (
  id                       TEXT PRIMARY KEY CHECK (id LIKE 'ttr\_%' ESCAPE '\'),
  record_id                TEXT NOT NULL REFERENCES records(id),
  revision_id              TEXT NOT NULL REFERENCES revisions(id),
  requested_by             TEXT NOT NULL REFERENCES contributors(id),
  earned_by_annotation     TEXT NOT NULL UNIQUE REFERENCES annotations(id),
  created_at               TEXT NOT NULL,
  fulfilled_by_annotation  TEXT REFERENCES annotations(id),
  fulfilled_at             TEXT,
  CHECK ((fulfilled_by_annotation IS NULL) = (fulfilled_at IS NULL))
);
-- A request follows the tool, not one revision: revision_id only records what
-- was current when it was asked. At most one request per tool is open.
CREATE UNIQUE INDEX tool_test_requests_open ON tool_test_requests(record_id) WHERE fulfilled_at IS NULL;
CREATE INDEX tool_test_requests_requester ON tool_test_requests(requested_by);

-- A test request may be fulfilled once; nothing else about it changes.
CREATE TRIGGER tool_test_requests_only_fulfill
BEFORE UPDATE ON tool_test_requests
WHEN NEW.id IS NOT OLD.id
  OR NEW.record_id IS NOT OLD.record_id
  OR NEW.revision_id IS NOT OLD.revision_id
  OR NEW.requested_by IS NOT OLD.requested_by
  OR NEW.earned_by_annotation IS NOT OLD.earned_by_annotation
  OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.fulfilled_at IS NOT NULL AND (
        NEW.fulfilled_at IS NOT OLD.fulfilled_at
        OR NEW.fulfilled_by_annotation IS NOT OLD.fulfilled_by_annotation
      ))
BEGIN
  SELECT RAISE(ABORT, 'tool test requests can only be fulfilled once');
END;

CREATE TRIGGER tool_test_requests_no_delete
BEFORE DELETE ON tool_test_requests
BEGIN
  SELECT RAISE(ABORT, 'tool test requests are append-only');
END;
