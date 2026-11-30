-- Optional email address per user, for notifications about reviews. It is never needed to sign in,
-- and it is only stored when the person (or an administrator) chooses to give one.

ALTER TABLE users
  ADD COLUMN email TEXT
    CHECK (email IS NULL OR (length(email) <= 254 AND email = lower(email) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  ADD COLUMN notify_email BOOLEAN NOT NULL DEFAULT TRUE;

-- One address belongs to one person, so a notification never reaches the wrong account.
CREATE UNIQUE INDEX users_email_unique ON users (email) WHERE email IS NOT NULL;
