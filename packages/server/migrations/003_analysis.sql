-- Stored analysis runs. Each run keeps the ruleset version, thresholds and disabled rules it used
-- plus a hash of its input, so a reviewer can see exactly why a result came out as it did.

CREATE TABLE analysis_runs (
  id               TEXT PRIMARY KEY,
  model_version_id TEXT NOT NULL REFERENCES model_versions (id) ON DELETE CASCADE,
  run_by           TEXT NOT NULL REFERENCES users (id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  ruleset_version  TEXT NOT NULL,
  thresholds       JSONB NOT NULL,
  disabled_rules   JSONB NOT NULL DEFAULT '[]'::jsonb,
  input_hash       TEXT NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  issues           JSONB NOT NULL,
  threats          JSONB NOT NULL,
  scores           JSONB NOT NULL,
  conflicts        JSONB NOT NULL,
  summary          JSONB NOT NULL,
  duration_ms      INTEGER NOT NULL CHECK (duration_ms >= 0)
);
CREATE INDEX analysis_runs_version_idx ON analysis_runs (model_version_id, created_at DESC);

-- Rules an administrator has switched off. Empty by default.
INSERT INTO config (key, value) VALUES ('rules.disabled', '[]'::jsonb);
