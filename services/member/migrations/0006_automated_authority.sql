CREATE TABLE automated_authority (
  holding_id TEXT PRIMARY KEY REFERENCES holdings(id),
  proof_digest TEXT NOT NULL UNIQUE,
  registration_class TEXT NOT NULL CHECK(registration_class IN ('ordinary','personalised')),
  verified_at INTEGER NOT NULL
);
