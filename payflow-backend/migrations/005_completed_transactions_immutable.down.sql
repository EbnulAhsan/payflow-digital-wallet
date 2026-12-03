DROP TRIGGER IF EXISTS completed_transactions_are_final ON transactions;
DROP FUNCTION IF EXISTS forbid_change_of_completed_transaction();