CREATE TABLE IF NOT EXISTS d1_public_visitors (
  visitor_hash TEXT PRIMARY KEY NOT NULL CHECK (length(visitor_hash) = 64),
  first_seen_at TEXT NOT NULL,
  last_counted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS d1_public_visitor_counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total_visits INTEGER NOT NULL DEFAULT 0 CHECK (total_visits >= 0),
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO d1_public_visitor_counter (id, total_visits, updated_at)
VALUES (1, 0, datetime('now'));

CREATE TRIGGER IF NOT EXISTS trg_d1_public_visitors_insert_count
AFTER INSERT ON d1_public_visitors
BEGIN
  UPDATE d1_public_visitor_counter
  SET total_visits = total_visits + 1,
      updated_at = NEW.last_counted_at
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS trg_d1_public_visitors_revisit_count
AFTER UPDATE OF last_counted_at ON d1_public_visitors
WHEN NEW.last_counted_at <> OLD.last_counted_at
BEGIN
  UPDATE d1_public_visitor_counter
  SET total_visits = total_visits + 1,
      updated_at = NEW.last_counted_at
  WHERE id = 1;
END;
