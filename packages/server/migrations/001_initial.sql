-- Core identity, model storage and the append-only audit log.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL CHECK (char_length(username) BETWEEN 3 AND 64),
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'analyst', 'viewer')),
  disabled      BOOLEAN NOT NULL DEFAULT FALSE,
  failed_logins INTEGER NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  locked_until  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Usernames are unique regardless of case.
CREATE UNIQUE INDEX users_username_lower_idx ON users (lower(username));

CREATE TABLE models (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL REFERENCES users (id),
  name       TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX models_owner_idx ON models (owner_id);

CREATE TABLE model_versions (
  id         TEXT PRIMARY KEY,
  model_id   TEXT NOT NULL REFERENCES models (id) ON DELETE CASCADE,
  version    INTEGER NOT NULL CHECK (version >= 1),
  body       JSONB NOT NULL,
  status     TEXT NOT NULL DEFAULT 'draft'
             CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (model_id, version)
);
CREATE INDEX model_versions_model_idx ON model_versions (model_id);

-- Hash-chained audit log. `timestamp` stays TEXT so the hashed value is exactly what is stored.
CREATE TABLE audit_events (
  id        INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  timestamp TEXT NOT NULL,
  actor_id  TEXT,
  action    TEXT NOT NULL,
  target    TEXT,
  outcome   TEXT NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
  details   TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash      TEXT NOT NULL
);
CREATE INDEX audit_events_actor_idx ON audit_events (actor_id);
CREATE INDEX audit_events_action_idx ON audit_events (action);

CREATE FUNCTION audit_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit log is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_no_mod BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_immutable();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_immutable();
