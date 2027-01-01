-- One row: the voice limit Groq reported with the latest recording. No audio or text is stored.
CREATE TABLE voice_limits (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at INTEGER NOT NULL,
  requests_limit INTEGER NOT NULL,
  requests_left INTEGER NOT NULL
);
