-- Zenith accounts. The server only ever sees an email address and encrypted data: server addresses,
-- sign-ins and profiles are encrypted on the device with a key derived from the password.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  kdf_salt TEXT NOT NULL,          -- salt the device uses to derive keys from the password
  auth_hash TEXT NOT NULL,         -- SHA-256 of the device's derived sign-in key with auth_salt
  auth_salt TEXT NOT NULL,
  wrapped_key TEXT NOT NULL,       -- the data key, encrypted with the password-derived key
  recovery_hash TEXT NOT NULL,     -- the same two things for the recovery code
  recovery_salt TEXT NOT NULL,
  recovery_wrapped TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vaults (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL,              -- encrypted profiles and server sign-ins
  version INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  device TEXT NOT NULL,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS pairings (
  code TEXT PRIMARY KEY,
  tv_public TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  user_id TEXT,
  token TEXT,
  payload TEXT,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  since INTEGER NOT NULL
);

-- Crash and error reports from the Zenith apps. Anonymous: no account or address is stored.
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL, app TEXT NOT NULL, version TEXT, kind TEXT, message TEXT, stack TEXT, log TEXT,
  os TEXT, arch TEXT, cpu TEXT, cores INTEGER, ram_mb INTEGER, gpu TEXT, screen TEXT, extra TEXT,
  sig TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_sig ON reports (sig, at);
CREATE TABLE IF NOT EXISTS report_groups (
  sig TEXT PRIMARY KEY, app TEXT, kind TEXT, message TEXT, first INTEGER, last INTEGER, count INTEGER,
  status TEXT, note TEXT
);

-- Usernames: one per account (the owner's account holds two, "glitch" and "glitchthekillah").
-- key is the lowercase name (unique, so case never matters); name keeps the casing people chose.
-- Any Zenith app can sign in with a username instead of the email address.
CREATE TABLE IF NOT EXISTS names (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  user_id TEXT,                    -- NULL: held for the owner until the owner's account exists
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS names_user ON names (user_id);
