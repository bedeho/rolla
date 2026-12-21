-- The request log: one row for every POST /v1/responses from a signed-in account, whether it was
-- answered, refused here, refused by OpenAI or cut off. With `usage` and `ledger` it says what each
-- request cost and why. See src/request-log.ts.

-- The texts that repeat between requests, kept once each and named by their SHA-256: system prompts
-- (kind 'prompt') and tool definitions (kind 'tools'). A request refers to them by hash.
CREATE TABLE prompts (
  hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 1,
  -- The length of the whole text. `text` is cut at REQUEST_CONTENT_MAX_CHARS.
  chars INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX prompts_last_seen ON prompts (last_seen_at);

CREATE TABLE requests (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  -- When the request arrived.
  created_at INTEGER NOT NULL,
  -- How it ended:
  --   running               admitted and not finished yet; a row left like this was never settled
  --   completed, incomplete, failed, cancelled   OpenAI's own status of the reply; charged
  --   cut_off               the reply ended without OpenAI's last event; charged by estimate
  --   unsettled             it never reported back; charged the most it could have cost
  --   rejected              refused here before OpenAI was called (bad request, too large)
  --   no_credit, too_many_requests               refused here for the account's balance or limit
  --   upstream_error        OpenAI refused it; its answer was passed on
  --   upstream_unreachable  OpenAI could not be reached
  --   service_unavailable   OpenAI refused the server's own key or account
  --   server_error          the server itself failed
  outcome TEXT NOT NULL,
  -- The HTTP status the app was sent.
  http_status INTEGER,
  error_code TEXT,
  error_message TEXT,

  -- What was asked.
  user_agent TEXT,
  request_bytes INTEGER,
  -- The model and effort the app asked for, and the ones the server ran it with.
  asked_model TEXT,
  asked_effort TEXT,
  model TEXT,
  effort TEXT,
  max_output_tokens INTEGER,
  stream INTEGER,
  input_items INTEGER,
  tool_count INTEGER,
  -- Images sent inside the request, and the length of their data.
  image_count INTEGER,
  image_chars INTEGER,
  -- The system prompt and the tool definitions, by their hash in `prompts`.
  prompt_hash TEXT,
  prompt_chars INTEGER,
  tools_hash TEXT,
  -- Every other field of the request as it was sent to OpenAI, as JSON.
  params_json TEXT,

  -- What it cost. Tokens are OpenAI's count unless `estimated` is 1.
  input_tokens INTEGER,
  cached_tokens INTEGER,
  output_tokens INTEGER,
  -- The part of output_tokens the model spent thinking.
  reasoning_tokens INTEGER,
  estimated INTEGER,
  cost_micros INTEGER,
  charged_micros INTEGER,
  -- The prices the cost was worked out with, in micro-dollars per million tokens, as JSON.
  price_json TEXT,
  markup_percent REAL,
  -- The most the request could have cost: what it is charged if it never reports back.
  reserve_micros INTEGER,
  -- 1 when that is what happened: charged_micros is then the reserve, whatever else arrived later.
  unsettled INTEGER NOT NULL DEFAULT 0,
  hold_id TEXT,

  -- How long it took, in milliseconds: until OpenAI began to answer, from arrival until the first
  -- piece of a streamed reply, and from arrival until the request was settled.
  upstream_ms INTEGER,
  first_output_ms INTEGER,
  total_ms INTEGER,

  -- How the reply ended.
  response_id TEXT,
  response_status TEXT,
  incomplete_reason TEXT,
  -- 1 when the app hung up before the reply was finished.
  client_left INTEGER,

  -- The request's input without the system prompt and with image data left out, and the reply's
  -- output, as JSON. Cut at REQUEST_CONTENT_MAX_CHARS and emptied after REQUEST_CONTENT_DAYS.
  request_text TEXT,
  response_text TEXT
);
CREATE INDEX requests_created ON requests (created_at);
CREATE INDEX requests_account ON requests (account_id, created_at);
CREATE INDEX requests_outcome ON requests (outcome, created_at);
CREATE INDEX requests_prompt ON requests (prompt_hash, created_at);
CREATE INDEX requests_hold ON requests (hold_id);

-- The request each usage row was charged for.
ALTER TABLE usage ADD COLUMN request_id TEXT;
