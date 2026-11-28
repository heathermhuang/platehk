ALTER TABLE refresh_control ADD COLUMN receipt_slot INTEGER CHECK(receipt_slot IN (0,1));
ALTER TABLE refresh_control ADD COLUMN receipt_epoch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE refresh_control ADD COLUMN receipt_suspended INTEGER NOT NULL DEFAULT 0;
ALTER TABLE refresh_control ADD COLUMN rollback_ready INTEGER NOT NULL DEFAULT 0;

CREATE TABLE refresh_receipts (
  slot INTEGER PRIMARY KEY CHECK(slot IN (0,1)),
  digest TEXT NOT NULL,
  run_id TEXT,
  published_at TEXT,
  probe_id TEXT,
  ack_digest TEXT
);
CREATE TABLE refresh_receipt_sources (
  slot INTEGER NOT NULL,
  url TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  PRIMARY KEY(slot,url)
);
CREATE TABLE refresh_receipt_pending (
  slot INTEGER NOT NULL,
  url TEXT NOT NULL,
  kind TEXT NOT NULL,
  date TEXT NOT NULL DEFAULT '',
  sha256 TEXT NOT NULL,
  baseline_sha256 TEXT,
  observed_at TEXT NOT NULL,
  PRIMARY KEY(slot,url)
);
CREATE TABLE refresh_source_watermarks (
  url TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  date TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  observation_id TEXT NOT NULL
);
CREATE INDEX refresh_watermark_observation ON refresh_source_watermarks(observation_id);
CREATE TABLE refresh_receipt_guard (
  ok INTEGER PRIMARY KEY CONSTRAINT receipt_cas CHECK(ok = 1)
);
CREATE VIEW refresh_active_pending AS
  SELECT p.* FROM refresh_pending_sources p, refresh_control c WHERE c.id=1 AND c.receipt_slot IS NULL
  UNION ALL
  SELECT p.url,p.kind,p.date,p.sha256,p.baseline_sha256,p.observed_at
  FROM refresh_receipt_pending p JOIN refresh_control c ON c.id=1 AND p.slot=c.receipt_slot;

CREATE TRIGGER refresh_receipt_activate AFTER UPDATE OF receipt_slot ON refresh_control
WHEN NEW.receipt_slot IS NOT NULL
BEGIN
  DELETE FROM refresh_pending_sources;
  INSERT INTO refresh_pending_sources(url,kind,date,sha256,baseline_sha256,observed_at)
    SELECT url,kind,date,sha256,baseline_sha256,observed_at FROM refresh_receipt_pending WHERE slot=NEW.receipt_slot;
END;

CREATE TRIGGER refresh_receipt_fence BEFORE UPDATE OF last_run_id,last_published_at ON refresh_control
WHEN OLD.receipt_slot IS NOT NULL AND NEW.receipt_epoch=OLD.receipt_epoch
BEGIN
  SELECT RAISE(ABORT,'pointer-aware receipt writer required');
END;
