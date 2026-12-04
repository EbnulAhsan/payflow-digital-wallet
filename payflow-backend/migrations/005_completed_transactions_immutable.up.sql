-- WAL-14: a COMPLETED transaction is final. It can never be updated or
-- deleted, by any database role (BR-02, SRS 5.3).
--
-- Migration 002 gave payflow_app UPDATE on transactions, which the engine
-- needs to move a transaction from PENDING to COMPLETED or FAILED. Without
-- this trigger that grant would also allow changing a COMPLETED row. The
-- trigger keeps the PENDING -> COMPLETED step and blocks everything after it.

CREATE FUNCTION forbid_change_of_completed_transaction()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.status = 'COMPLETED' THEN
        RAISE EXCEPTION
            'transaction % is COMPLETED and cannot be % (BR-02)',
            OLD.reference,
            CASE TG_OP WHEN 'DELETE' THEN 'deleted' ELSE 'updated' END
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER completed_transactions_are_final
BEFORE UPDATE OR DELETE ON transactions
FOR EACH ROW
EXECUTE FUNCTION forbid_change_of_completed_transaction();