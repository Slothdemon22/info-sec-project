-- Accounts that people ask for themselves start closed ("pending") until an administrator approves them.
-- A pending account cannot sign in, even with the right password.

ALTER TABLE users ADD COLUMN pending BOOLEAN NOT NULL DEFAULT FALSE;
