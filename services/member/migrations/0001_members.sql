CREATE TABLE members (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL
);

CREATE TABLE sign_in_links (
  digest TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  browser_digest TEXT NOT NULL,
  address_digest TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  consumed_by TEXT
);
CREATE INDEX sign_in_email ON sign_in_links(email, created);
CREATE INDEX sign_in_address ON sign_in_links(address_digest, created);

CREATE TABLE sessions (
  digest TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id),
  expires INTEGER NOT NULL
);

CREATE TABLE favourites (
  member_id TEXT NOT NULL REFERENCES members(id),
  mark TEXT NOT NULL,
  saved INTEGER NOT NULL,
  PRIMARY KEY (member_id, mark)
);
