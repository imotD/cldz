CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS jobs (
  id BIGSERIAL PRIMARY KEY,
  content_id TEXT NOT NULL,
  schedule_id TEXT NOT NULL,
  run_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL CHECK (
    state IN ('PENDING', 'RUNNING', 'WAITING_USER', 'UNCERTAIN', 'DONE', 'FAILED', 'CANCELLED')
  ),
  container_id TEXT,
  post_id TEXT,
  log_id TEXT,
  publish_attempted_at TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Maksimal 1 job aktif per content_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_active_content_id
  ON jobs (content_id)
  WHERE state IN ('PENDING', 'RUNNING', 'WAITING_USER', 'UNCERTAIN');

CREATE INDEX IF NOT EXISTS idx_jobs_pending_run_at
  ON jobs (run_at ASC)
  WHERE state = 'PENDING';

CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  encrypted_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_state (
  user_id BIGINT PRIMARY KEY,
  action TEXT NOT NULL CHECK (
    action IN ('AWAITING_CAPTION', 'AWAITING_SCHEDULE_ORIGINAL', 'AWAITING_SCHEDULE_RETRY', 'AWAITING_SCHEDULE_RESCHEDULE')
  ),
  content_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS media (
  token TEXT PRIMARY KEY,
  job_id BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_expires_at ON media (expires_at);
