CREATE TRIGGER ops_identity_appointment AFTER INSERT ON identity_checks
WHEN NEW.state='pending' BEGIN
  INSERT INTO member_ops(event,entity,member_ref,mark)
    SELECT 'Identity appointment requested',NEW.id,substr(member_id,1,8),mark
    FROM claims WHERE id=NEW.claim_id ON CONFLICT DO NOTHING;
END;
