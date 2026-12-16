CREATE TABLE authority_attempts (
  claim_id TEXT PRIMARY KEY REFERENCES claims(id),
  reference TEXT NOT NULL UNIQUE,
  claim_version INTEGER NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
