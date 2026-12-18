-- Rolla credits server: accounts, sessions, the credit ledger and usage.
-- Money is stored in micro-dollars (1 USD = 1,000,000), times in milliseconds since 1970.

-- One row per copy of the app, named by a hash the app derives from the Mac it runs on, so a
-- reinstall finds the same account. credit_micros is what is left; it may go slightly below zero
-- when a request costs more than was left. granted_micros is all the credit ever given.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  device_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  credit_micros INTEGER NOT NULL DEFAULT 0,
  granted_micros INTEGER NOT NULL DEFAULT 0,
  granted_at INTEGER,
  ip_hash TEXT
);
CREATE INDEX accounts_grants ON accounts (ip_hash, granted_at);

-- A signed-in copy of the app. Only the token's hash is kept.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  revoked_at INTEGER,
  ip_hash TEXT
);
CREATE INDEX sessions_account ON sessions (account_id);
CREATE INDEX sessions_ip ON sessions (ip_hash, created_at);

-- A request to OpenAI that is running now. Limits how many one account runs at once, which bounds
-- how far below zero a balance can go. A hold left behind by a crash expires by itself.
CREATE TABLE holds (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX holds_account ON holds (account_id, expires_at);

-- Every change to a balance, never edited or deleted. ref makes a change happen once: a second
-- entry with the same ref is ignored.
CREATE TABLE ledger (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  delta_micros INTEGER NOT NULL,
  ref TEXT UNIQUE,
  note TEXT
);
CREATE INDEX ledger_account ON ledger (account_id, created_at);
CREATE INDEX ledger_kind ON ledger (kind, created_at);

-- One row per proxied request: what OpenAI charged us and what the account was charged.
CREATE TABLE usage (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  created_at INTEGER NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  cached_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cost_micros INTEGER NOT NULL,
  charged_micros INTEGER NOT NULL,
  response_id TEXT,
  -- 1 when OpenAI's own count never arrived (the connection dropped) and the tokens were estimated.
  estimated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX usage_account ON usage (account_id, created_at);

-- People who asked for the paid plan, which does not exist yet. One row per account.
CREATE TABLE plan_interest (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id),
  created_at INTEGER NOT NULL,
  email TEXT,
  ip_hash TEXT
);
CREATE INDEX plan_interest_ip ON plan_interest (ip_hash, created_at);

-- Alerts already emailed to the owner, so each is sent once.
CREATE TABLE alerts (
  key TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);
