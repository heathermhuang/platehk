ALTER TABLE automated_authority ADD COLUMN source TEXT NOT NULL DEFAULT 'issuer_reference'
  CHECK (source IN ('issuer_reference', 'supervised_td_portal'));
