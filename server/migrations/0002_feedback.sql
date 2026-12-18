-- Feedback people send from the app's top bar. Kept even when the email to the owner fails.
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  message TEXT NOT NULL,
  -- Where the person would like a reply, if they gave an address.
  email TEXT,
  app_version TEXT,
  platform TEXT,
  ip_hash TEXT
);
CREATE INDEX feedback_ip ON feedback (ip_hash, created_at);
