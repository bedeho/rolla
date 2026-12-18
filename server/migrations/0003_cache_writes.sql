-- Anthropic charges for writing the prompt cache, so the usage of a Claude request records it apart.
ALTER TABLE usage ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
