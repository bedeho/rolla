-- Email sign-in. An account linked to an email address can be used from any Mac by signing in with
-- a code sent to that address, and the owner can reach the people who pay. A Mac's own account is
-- linked to the first address verified on it; signing in elsewhere with that address joins it.
ALTER TABLE accounts ADD COLUMN email TEXT;
ALTER TABLE accounts ADD COLUMN email_verified_at INTEGER;
CREATE UNIQUE INDEX accounts_email ON accounts (email);

-- One-time sign-in codes. Only a hash of each code is kept. A code works once, for a short time,
-- and for a few tries; rows are kept to limit how many codes go to one address or network.
CREATE TABLE email_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER,
  ip_hash TEXT
);
CREATE INDEX email_codes_email ON email_codes (email, created_at);
CREATE INDEX email_codes_ip ON email_codes (ip_hash, created_at);
