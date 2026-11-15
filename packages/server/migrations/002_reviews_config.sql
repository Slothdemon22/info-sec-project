-- Review workflow and admin-editable configuration.

CREATE TABLE reviews (
  id               TEXT PRIMARY KEY,
  model_version_id TEXT NOT NULL REFERENCES model_versions (id) ON DELETE CASCADE,
  submitted_by     TEXT NOT NULL REFERENCES users (id),
  submitted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  status           TEXT NOT NULL DEFAULT 'submitted'
                   CHECK (status IN ('submitted', 'approved', 'rejected')),
  decided_by       TEXT REFERENCES users (id),
  decided_at       TIMESTAMPTZ,
  comment          TEXT CHECK (comment IS NULL OR char_length(comment) <= 2000),
  -- A decision must record who decided and when; an open review must not.
  CONSTRAINT reviews_decision_consistent CHECK (
    (status = 'submitted' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'submitted' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);
CREATE INDEX reviews_version_idx ON reviews (model_version_id);
-- At most one open review per model version.
CREATE UNIQUE INDEX reviews_one_open_per_version_idx
  ON reviews (model_version_id) WHERE status = 'submitted';

-- Key/value configuration (e.g. risk thresholds). Every change is also written to the audit log.
CREATE TABLE config (
  key        TEXT PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.]{1,63}$'),
  value      JSONB NOT NULL,
  updated_by TEXT REFERENCES users (id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO config (key, value)
VALUES ('risk.thresholds', '{"medium": 6, "high": 12, "critical": 20}'::jsonb);
