-- Meta Instagram Unified Login: OAuth state + encrypted server-side credentials.
-- Apply this migration to the existing ADK_MEDIA_STUDIO D1 database before deploying Worker OAuth routes.

CREATE TABLE IF NOT EXISTS meta_oauth_states (
  state_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_meta_oauth_states_expiry ON meta_oauth_states(expires_at);

ALTER TABLE social_accounts ADD COLUMN client_business_id TEXT;
ALTER TABLE social_accounts ADD COLUMN meta_config_id TEXT;

CREATE TABLE IF NOT EXISTS social_account_credentials (
  social_account_id TEXT PRIMARY KEY REFERENCES social_accounts(id) ON DELETE CASCADE,
  token_ciphertext TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  encryption_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
