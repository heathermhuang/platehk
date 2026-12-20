CREATE TABLE member_ops (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  entity TEXT NOT NULL,
  member_ref TEXT NOT NULL,
  mark TEXT,
  price INTEGER,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  due INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  receipt INTEGER,
  UNIQUE(entity,event)
);
CREATE INDEX ops_due ON member_ops(due) WHERE receipt IS NULL;

CREATE TRIGGER ops_registration AFTER INSERT ON members BEGIN
  INSERT INTO member_ops(event,entity,member_ref)
    VALUES('Registered',NEW.id,substr(NEW.id,1,8));
END;

CREATE TRIGGER ops_claim AFTER INSERT ON claims WHEN NEW.predecessor IS NULL BEGIN
  INSERT INTO member_ops(event,entity,member_ref,mark)
    VALUES('Claim started',NEW.id,substr(NEW.member_id,1,8),NEW.mark);
END;

CREATE TRIGGER ops_submission AFTER UPDATE OF state ON claims
WHEN NEW.state='submitted' AND OLD.state<>NEW.state BEGIN
  INSERT INTO member_ops(event,entity,member_ref,mark)
    VALUES('Claim submitted',NEW.id,substr(NEW.member_id,1,8),NEW.mark)
    ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER ops_holder AFTER INSERT ON holdings BEGIN
  INSERT INTO member_ops(event,entity,member_ref,mark)
    VALUES('Claim verified',NEW.claim_id,substr(NEW.member_id,1,8),NEW.mark)
    ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER ops_delegate AFTER INSERT ON mandates BEGIN
  INSERT INTO member_ops(event,entity,member_ref,mark)
    SELECT 'Mandate verified',NEW.claim_id,substr(NEW.delegate_id,1,8),mark
    FROM holdings WHERE id=NEW.holding_id ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER ops_listing AFTER INSERT ON listings BEGIN
  INSERT INTO member_ops(event,entity,member_ref,mark,price)
    SELECT 'Listing created · '||NEW.state,NEW.id,substr(NEW.seller,1,8),mark,NEW.price_hkd
    FROM holdings WHERE id=NEW.holding_id;
END;

CREATE TRIGGER ops_transition AFTER UPDATE OF state ON listings
WHEN NEW.state<>OLD.state BEGIN
  INSERT INTO member_ops(event,entity,member_ref,mark,price)
    SELECT 'Listing '||NEW.state,NEW.id,substr(NEW.seller,1,8),mark,NEW.price_hkd
    FROM holdings WHERE id=NEW.holding_id ON CONFLICT DO NOTHING;
END;
