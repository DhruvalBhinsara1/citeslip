-- Characters read aloud each day (UTC, when Cloudflare's free allowance resets). No text is stored.
CREATE TABLE speech_days (
  day INTEGER PRIMARY KEY,
  chars INTEGER NOT NULL
);
