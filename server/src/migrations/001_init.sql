-- NetworkPro Game Brain v2 - schema iniziale (SQLite)
-- Date e orari sono salvati come testo in ora locale: 'YYYY-MM-DD' e 'YYYY-MM-DD HH:MM:SS'.

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

-- Una sola macchina per installazione (riga con id = 1).
CREATE TABLE machine (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  name             TEXT    NOT NULL DEFAULT 'Vending machine',
  serial_number    TEXT    NOT NULL DEFAULT '',
  model            TEXT    NOT NULL DEFAULT '',
  rows             INTEGER NOT NULL DEFAULT 6 CHECK (rows BETWEEN 1 AND 20),
  cols             INTEGER NOT NULL DEFAULT 8 CHECK (cols BETWEEN 1 AND 20),
  numbering        TEXT    NOT NULL DEFAULT 'rowcol' CHECK (numbering IN ('rowcol', 'sequential')),
  default_capacity INTEGER NOT NULL DEFAULT 10 CHECK (default_capacity BETWEEN 0 AND 999),
  serial_port      TEXT    NOT NULL DEFAULT '/dev/ttyUSB0',
  baud_rate        INTEGER NOT NULL DEFAULT 9600,
  data_bits        INTEGER NOT NULL DEFAULT 8,
  parity           TEXT    NOT NULL DEFAULT 'none' CHECK (parity IN ('none', 'even', 'odd')),
  stop_bits        INTEGER NOT NULL DEFAULT 2 CHECK (stop_bits IN (1, 2)),
  notes            TEXT    NOT NULL DEFAULT '',
  updated_at       TEXT
);
INSERT INTO machine (id) VALUES (1);

-- Piste (molle). La capienza dipende dal passo della molla, quindi è per singola pista.
CREATE TABLE machine_slots (
  id       INTEGER PRIMARY KEY,
  row_idx  INTEGER NOT NULL,
  col_idx  INTEGER NOT NULL,
  code     TEXT    NOT NULL UNIQUE,
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 0 AND 999),
  spring   TEXT    NOT NULL DEFAULT '',
  enabled  INTEGER NOT NULL DEFAULT 1,
  UNIQUE (row_idx, col_idx)
);

CREATE TABLE contests (
  id                INTEGER PRIMARY KEY,
  code              TEXT    NOT NULL UNIQUE,
  name              TEXT    NOT NULL,
  venue             TEXT    NOT NULL,
  city              TEXT    NOT NULL DEFAULT '',
  address           TEXT    NOT NULL DEFAULT '',
  start_date        TEXT    NOT NULL,
  end_date          TEXT    NOT NULL,
  total_prizes      INTEGER NOT NULL CHECK (total_prizes >= 0),
  day_mode          TEXT    NOT NULL DEFAULT 'hours' CHECK (day_mode IN ('hours', 'equal', 'manual')),
  intraday          TEXT    NOT NULL DEFAULT 'stratified' CHECK (intraday IN ('stratified', 'uniform')),
  rollover          TEXT    NOT NULL DEFAULT 'carry' CHECK (rollover IN ('carry', 'same_day')),
  plan_generated_at TEXT,
  notes             TEXT    NOT NULL DEFAULT '',
  created_at        TEXT    NOT NULL,
  updated_at        TEXT    NOT NULL,
  CHECK (end_date >= start_date)
);

-- Orario settimanale del centro commerciale (1 = lunedì ... 7 = domenica).
CREATE TABLE contest_hours (
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  closed     INTEGER NOT NULL DEFAULT 0,
  open_time  TEXT,
  close_time TEXT,
  PRIMARY KEY (contest_id, weekday)
);

-- Eccezioni di calendario: festività, chiusure, orari ridotti o prolungati.
CREATE TABLE contest_exceptions (
  id         INTEGER PRIMARY KEY,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  date       TEXT    NOT NULL,
  closed     INTEGER NOT NULL DEFAULT 0,
  open_time  TEXT,
  close_time TEXT,
  note       TEXT    NOT NULL DEFAULT '',
  UNIQUE (contest_id, date)
);

-- Ripartizione manuale dei premi per giorno (usata quando day_mode = 'manual').
CREATE TABLE plan_days (
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  date       TEXT    NOT NULL,
  prizes     INTEGER NOT NULL CHECK (prizes >= 0),
  PRIMARY KEY (contest_id, date)
);

CREATE TABLE code_batches (
  id          INTEGER PRIMARY KEY,
  contest_id  INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  label       TEXT    NOT NULL,
  quantity    INTEGER NOT NULL,
  created_at  TEXT    NOT NULL,
  created_by  TEXT,
  exported_at TEXT,
  voided_at   TEXT
);

-- Codici a 6 cifre: univoci su tutta l'installazione, monouso.
CREATE TABLE codes (
  id         INTEGER PRIMARY KEY,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  batch_id   INTEGER NOT NULL REFERENCES code_batches(id) ON DELETE CASCADE,
  code       TEXT    NOT NULL UNIQUE CHECK (length(code) = 6),
  status     TEXT    NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'used', 'void')),
  used_at    TEXT,
  play_id    INTEGER
);
CREATE INDEX ix_codes_batch   ON codes (batch_id, status);
CREATE INDEX ix_codes_contest ON codes (contest_id, status);

CREATE TABLE plays (
  id           INTEGER PRIMARY KEY,
  contest_id   INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  played_at    TEXT    NOT NULL,
  code         TEXT,
  code_id      INTEGER REFERENCES codes(id),
  result       TEXT    NOT NULL CHECK (result IN ('win', 'lose', 'rejected')),
  reason       TEXT,
  moment_id    INTEGER,
  slot_code    TEXT,
  delivery     TEXT CHECK (delivery IN ('pending', 'delivered', 'failed')),
  delivered_at TEXT,
  source       TEXT    NOT NULL DEFAULT 'api',
  note         TEXT
);
CREATE INDEX ix_plays_contest ON plays (contest_id, played_at);

CREATE TABLE winning_moments (
  id          INTEGER PRIMARY KEY,
  contest_id  INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  win_at      TEXT    NOT NULL,
  play_id     INTEGER REFERENCES plays(id),
  assigned_at TEXT
);
CREATE INDEX ix_moments ON winning_moments (contest_id, play_id, win_at);

-- Registro operazioni (audit).
CREATE TABLE events (
  id         INTEGER PRIMARY KEY,
  at         TEXT    NOT NULL,
  level      TEXT    NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error')),
  type       TEXT    NOT NULL,
  actor      TEXT,
  contest_id INTEGER,
  message    TEXT    NOT NULL,
  data       TEXT
);
CREATE INDEX ix_events_contest ON events (contest_id, id);
