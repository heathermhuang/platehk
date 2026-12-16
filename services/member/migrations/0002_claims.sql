CREATE TABLE claims (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id),
  mark TEXT NOT NULL,
  display TEXT NOT NULL,
  route TEXT NOT NULL CHECK(route IN ('vehicle','retained','auction')),
  representative INTEGER NOT NULL CHECK(representative IN (0,1)),
  state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','reviewed','rejected','clarification','expired','withdrawn')),
  version INTEGER NOT NULL DEFAULT 1,
  last_write TEXT,
  generation INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  deadline INTEGER NOT NULL,
  reminder INTEGER NOT NULL DEFAULT 0,
  notified INTEGER,
  reminder_lease INTEGER,
  submitted INTEGER,
  submitted_version INTEGER,
  consent_version TEXT,
  receipt TEXT UNIQUE,
  review_deadline INTEGER,
  decided INTEGER,
  reason TEXT,
  predecessor TEXT REFERENCES claims(id)
);
CREATE UNIQUE INDEX one_open_claim ON claims(member_id, mark) WHERE state='draft';
CREATE INDEX member_claims ON claims(member_id, created);
CREATE INDEX claim_reminders ON claims(state, reminder, notified);

CREATE TABLE challenges (
  claim_id TEXT NOT NULL REFERENCES claims(id),
  generation INTEGER NOT NULL,
  sealed_code TEXT,
  code_tag TEXT NOT NULL,
  issued INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  PRIMARY KEY(claim_id, generation),
  UNIQUE(claim_id, code_tag)
);
CREATE INDEX challenges_issued ON challenges(issued);

CREATE TABLE evidence (
  object_key TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES claims(id),
  generation INTEGER NOT NULL,
  slot TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','ready','discarded')),
  created INTEGER NOT NULL,
  byte_count INTEGER NOT NULL
);
CREATE UNIQUE INDEX one_ready_evidence ON evidence(claim_id, generation, slot) WHERE status='ready';
CREATE INDEX evidence_claim ON evidence(claim_id, generation);

CREATE TABLE reviewer_assignments (
  claim_id TEXT PRIMARY KEY REFERENCES claims(id),
  reviewer_id TEXT NOT NULL REFERENCES members(id)
);
CREATE TABLE review_audit (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES claims(id),
  reviewer_id TEXT NOT NULL REFERENCES members(id),
  action TEXT NOT NULL,
  created INTEGER NOT NULL
);
