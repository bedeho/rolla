-- An account is now an email address and a handle. Until here one was made for each computer, named
-- by a hash of it (device_hash), and an email address was optional.
--
-- SQLite cannot drop a UNIQUE column, so the table is made again without it. The rows go into the
-- new table under the old name inside this one transaction, which is what settles the foreign keys
-- that point at them.
--
-- The code running until the deploy finishes uses device_hash only in POST /start, which the new
-- code no longer has: for that minute it fails there instead of being refused.
PRAGMA defer_foreign_keys = true;

CREATE TABLE accounts_before AS SELECT * FROM accounts;
DROP TABLE accounts;

-- credit_micros is what is left; it may go slightly below zero when a request costs more than was
-- left. granted_micros is all the credit ever given.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  -- The verified address. Null on accounts that were deleted, and on those from before this, which
  -- belonged to a computer and can no longer be opened. They stay for what their requests cost.
  email TEXT,
  email_verified_at INTEGER,
  -- The name the person chose, unique whatever its case. Null until they have: the account gets no
  -- free credit and can ask for nothing before that.
  handle TEXT COLLATE NOCASE,
  credit_micros INTEGER NOT NULL DEFAULT 0,
  granted_micros INTEGER NOT NULL DEFAULT 0,
  granted_at INTEGER,
  ip_hash TEXT,
  -- 1 for the owner's and testers' own accounts, which the count of sign-ups leaves out.
  ours INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER
);
INSERT INTO accounts (id, created_at, email, email_verified_at, credit_micros, granted_micros, granted_at, ip_hash, ours)
  SELECT id, created_at, email, email_verified_at, credit_micros, granted_micros, granted_at, CASE WHEN email IS NULL THEN NULL ELSE ip_hash END, ours FROM accounts_before;
DROP TABLE accounts_before;

CREATE INDEX accounts_grants ON accounts (ip_hash, granted_at);
CREATE UNIQUE INDEX accounts_email ON accounts (email);
CREATE UNIQUE INDEX accounts_handle ON accounts (handle);

-- Nothing ever read which network a session came from.
UPDATE sessions SET ip_hash = NULL WHERE ip_hash IS NOT NULL;

-- The computers' sessions end: only an email address opens an account now.
UPDATE sessions SET revoked_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE revoked_at IS NULL AND account_id IN (SELECT id FROM accounts WHERE email IS NULL);

-- The addresses that have had their free credit, scrambled with the server's secret, so that deleting
-- an account and signing up again gives no more.
CREATE TABLE free_credit_emails (
  email_hash TEXT PRIMARY KEY,
  given_at INTEGER NOT NULL
);
-- Those that had it before this. The secret is not here, so they wait as they are, after "email:", until
-- the server scrambles them (scrambleOldEmails in src/accounts.ts), which it does before it gives any more.
INSERT INTO free_credit_emails (email_hash, given_at)
  SELECT 'email:' || email, granted_at FROM accounts WHERE email IS NOT NULL AND granted_at IS NOT NULL;
