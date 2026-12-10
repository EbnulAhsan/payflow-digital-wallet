-- FR-ADM-03: only an admin-created AGENT must set a new password at first
-- login. Earlier seeds marked every account; clear the flag for the others
-- so admins, customers and merchants are never sent to /set-password.
UPDATE users
SET must_reset_pw = FALSE,
    updated_at = now()
WHERE role <> 'AGENT'
  AND must_reset_pw;
