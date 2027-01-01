-- Totals only. No questions, documents, IP addresses or visitor ids are stored here.
-- A slot is a half hour (unix seconds), so days line up with Indian time.
CREATE TABLE usage_slots (
  slot INTEGER PRIMARY KEY,
  questions INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  tokens_counted INTEGER NOT NULL DEFAULT 0, -- what Groq counts: cached tokens are free
  refused INTEGER NOT NULL DEFAULT 0,        -- Groq said its limit was reached
  failed INTEGER NOT NULL DEFAULT 0
);

-- One row: the limits Groq reported with the latest answer.
CREATE TABLE groq_limits (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at INTEGER NOT NULL,
  model TEXT NOT NULL,
  requests_limit INTEGER NOT NULL,
  requests_left INTEGER NOT NULL,
  requests_reset REAL NOT NULL,
  tokens_limit INTEGER,
  tokens_left INTEGER
);
