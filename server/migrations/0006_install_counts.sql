-- How many people download Rolla, install it and keep using it. See src/counts.ts.

-- Downloads started from the website's buttons: one number for each day (UTC) and kind of
-- installer. Nothing about who downloaded is kept.
CREATE TABLE downloads (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, kind)
);

-- 1 for the owner's and testers' own computers, which the count of installs leaves out.
ALTER TABLE accounts ADD COLUMN ours INTEGER NOT NULL DEFAULT 0;

-- The days (UTC) Rolla was opened on the computers of people who chose to share that. The id is a
-- random one the app makes when they say yes. It is on no other table, so it leads to no account.
-- Someone who stops sharing has their rows deleted, and rows older than SHARED_USE_KEPT_DAYS go too.
CREATE TABLE shared_days (
  id TEXT NOT NULL,
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  platform TEXT NOT NULL,
  PRIMARY KEY (id, day)
);
CREATE INDEX shared_days_day ON shared_days (day);
