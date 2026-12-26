CREATE TABLE ai_document_checks (
  claim_id TEXT PRIMARY KEY REFERENCES claims(id),
  generation INTEGER NOT NULL,
  consent_version TEXT NOT NULL,
  requested INTEGER NOT NULL,
  operation TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  lease_until INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','complete','unavailable')),
  findings TEXT
);
