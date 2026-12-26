ALTER TABLE members ADD COLUMN closed INTEGER;
ALTER TABLE sessions ADD COLUMN authenticated INTEGER NOT NULL DEFAULT 0;

CREATE TABLE identity_checks (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL UNIQUE REFERENCES claims(id),
  requested INTEGER NOT NULL,
  review_by INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','verified','declined','conflict')),
  reviewer TEXT REFERENCES members(id),
  decided INTEGER,
  reason TEXT,
  expires INTEGER
);

CREATE TABLE holdings (
  id TEXT PRIMARY KEY REFERENCES identity_checks(id),
  mark TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id),
  claim_id TEXT NOT NULL REFERENCES claims(id),
  expires INTEGER NOT NULL,
  revoked INTEGER
);
CREATE UNIQUE INDEX current_holding ON holdings(mark) WHERE revoked IS NULL;

CREATE TABLE mandates (
  id TEXT PRIMARY KEY REFERENCES identity_checks(id),
  holding_id TEXT NOT NULL REFERENCES holdings(id),
  delegate_id TEXT NOT NULL REFERENCES members(id),
  claim_id TEXT NOT NULL REFERENCES claims(id),
  scope TEXT NOT NULL CHECK(scope='enquiries'),
  expires INTEGER NOT NULL,
  revoked INTEGER
);

CREATE TABLE disputes (
  id TEXT PRIMARY KEY,
  mark TEXT NOT NULL,
  reporter TEXT NOT NULL REFERENCES members(id),
  reason TEXT NOT NULL CHECK(reason IN ('authority','registration_change','competing_claim')),
  state TEXT NOT NULL DEFAULT 'triage' CHECK(state IN ('triage','frozen','closed')),
  opened INTEGER NOT NULL,
  triager TEXT REFERENCES members(id),
  resolver TEXT REFERENCES members(id),
  result TEXT,
  last_write TEXT,
  resolved INTEGER
);
CREATE UNIQUE INDEX frozen_mark ON disputes(mark) WHERE state='frozen';
CREATE INDEX disputes_reporter ON disputes(reporter,opened);

CREATE TABLE listings (
  id TEXT PRIMARY KEY,
  holding_id TEXT NOT NULL REFERENCES holdings(id),
  mandate_id TEXT REFERENCES mandates(id),
  seller TEXT NOT NULL REFERENCES members(id),
  offer TEXT NOT NULL CHECK(offer='vehicle_included'),
  price_hkd INTEGER CHECK(price_hkd BETWEEN 1 AND 100000000),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','eligible','declined','published','stopped')),
  created INTEGER NOT NULL,
  reviewer TEXT REFERENCES members(id),
  reviewed INTEGER,
  registration_class TEXT CHECK(registration_class IN ('ordinary','personalised')),
  expires INTEGER,
  publication_consent INTEGER
);
CREATE UNIQUE INDEX one_seller_listing ON listings(holding_id,seller) WHERE state IN ('pending','eligible','published');
CREATE UNIQUE INDEX one_public_listing ON listings(holding_id) WHERE state='published';

CREATE TABLE enquiries (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  buyer TEXT NOT NULL REFERENCES members(id),
  topic TEXT NOT NULL CHECK(topic IN ('availability','viewing','more_details')),
  state TEXT NOT NULL DEFAULT 'new' CHECK(state IN ('new','available','arrange_viewing','closed')),
  created INTEGER NOT NULL,
  UNIQUE(listing_id,buyer)
);

CREATE VIEW current_authority AS
SELECT h.id AS holding_id, NULL AS mandate_id, h.member_id AS seller, h.claim_id, h.mark, h.expires
FROM holdings h JOIN claims c ON c.id=h.claim_id JOIN members m ON m.id=h.member_id
WHERE h.revoked IS NULL AND h.expires>unixepoch() AND c.state='reviewed' AND m.closed IS NULL
  AND NOT EXISTS(SELECT 1 FROM disputes d WHERE d.mark=h.mark AND d.state='frozen')
UNION ALL
SELECT h.id,d.id,d.delegate_id,d.claim_id,h.mark,min(h.expires,d.expires)
FROM holdings h JOIN claims c ON c.id=h.claim_id JOIN members m ON m.id=h.member_id
JOIN mandates d ON d.holding_id=h.id JOIN claims dc ON dc.id=d.claim_id JOIN members dm ON dm.id=d.delegate_id
WHERE h.revoked IS NULL AND h.expires>unixepoch() AND c.state='reviewed' AND m.closed IS NULL
  AND d.revoked IS NULL AND d.expires>unixepoch() AND dc.state='reviewed' AND dm.closed IS NULL
  AND NOT EXISTS(SELECT 1 FROM disputes f WHERE f.mark=h.mark AND f.state='frozen');

CREATE VIEW public_offers AS
SELECT l.id,a.mark,c.display AS mark_display,l.offer,l.price_hkd,l.reviewed,min(a.expires,l.expires) AS expires,
  CASE WHEN l.mandate_id IS NULL THEN 'holder' ELSE 'representative' END AS seller_role
FROM listings l JOIN current_authority a ON a.holding_id=l.holding_id AND a.mandate_id IS l.mandate_id AND a.seller=l.seller
JOIN claims c ON c.id=a.claim_id
WHERE l.state='published' AND l.publication_consent IS NOT NULL AND l.expires>unixepoch();

CREATE TABLE market_decisions (
  id TEXT PRIMARY KEY,
  dispute_id TEXT NOT NULL REFERENCES disputes(id),
  actor TEXT NOT NULL REFERENCES members(id),
  decision TEXT NOT NULL,
  created INTEGER NOT NULL
);

CREATE TABLE dispute_participants (
  dispute_id TEXT NOT NULL REFERENCES disputes(id),
  member_id TEXT NOT NULL REFERENCES members(id),
  PRIMARY KEY(dispute_id,member_id)
);

CREATE TABLE review_appeals (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL UNIQUE REFERENCES claims(id),
  member_id TEXT NOT NULL REFERENCES members(id),
  reason TEXT NOT NULL CHECK(reason IN ('mark','document','identity','authority')),
  opened INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  outcome TEXT CHECK(outcome IN ('fresh_evidence','decision_stands')),
  reviewer TEXT REFERENCES members(id),
  decided INTEGER
);
