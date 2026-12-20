-- What a running request is charged if it never reports its usage (the server was stopped, or the
-- connection to it dropped): the most the request could have cost. See admit() in ledger.ts.
ALTER TABLE holds ADD COLUMN reserve_micros INTEGER NOT NULL DEFAULT 0;
