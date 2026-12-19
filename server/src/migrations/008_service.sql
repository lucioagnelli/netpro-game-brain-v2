-- Prove di gioco con codici di servizio. Tabelle separate da quelle dei clienti: le prove non toccano
-- codici, momenti vincenti, statistiche, scorte delle piste, report né invii al monitoraggio.

-- Modalità prova del touchscreen (una sola alla volta): accetta solo codici di servizio, anche
-- prima dell'inizio del concorso; termina da sola all'ora "until".
CREATE TABLE test_mode (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  contest_id INTEGER REFERENCES contests(id) ON DELETE SET NULL,
  started_at TEXT,
  until      TEXT,
  started_by TEXT
);
INSERT INTO test_mode (id) VALUES (1);

-- Lotti di codici di servizio. outcome: 'win' vince sempre, 'lose' non vince mai, 'alternate' alterna.
CREATE TABLE service_batches (
  id         INTEGER PRIMARY KEY,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  label      TEXT    NOT NULL,
  outcome    TEXT    NOT NULL CHECK (outcome IN ('win', 'lose', 'alternate')),
  prize_id   INTEGER REFERENCES prizes(id) ON DELETE SET NULL, -- premi per pista: premio da erogare (NULL = a rotazione)
  quantity   INTEGER NOT NULL,
  uses       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL,
  created_by TEXT,
  void_at    TEXT
);

-- Codici di servizio: riutilizzabili (non vengono bruciati), validi solo in modalità prova.
CREATE TABLE service_codes (
  id           INTEGER PRIMARY KEY,
  batch_id     INTEGER NOT NULL REFERENCES service_batches(id) ON DELETE CASCADE,
  contest_id   INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  code         TEXT    NOT NULL UNIQUE,
  uses         INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT
);

-- Giocate di prova (anche i tentativi rifiutati).
CREATE TABLE service_plays (
  id           INTEGER PRIMARY KEY,
  contest_id   INTEGER REFERENCES contests(id) ON DELETE CASCADE,
  batch_id     INTEGER REFERENCES service_batches(id) ON DELETE SET NULL,
  code         TEXT    NOT NULL,
  played_at    TEXT    NOT NULL,
  result       TEXT    NOT NULL CHECK (result IN ('win', 'lose', 'rejected')),
  reason       TEXT,
  prize_id     INTEGER REFERENCES prizes(id) ON DELETE SET NULL,
  delivery     TEXT CHECK (delivery IN ('pending', 'delivered', 'failed')),
  delivered_at TEXT,
  slot_code    TEXT,
  note         TEXT,
  source       TEXT
);
CREATE INDEX ix_service_plays ON service_plays (contest_id, played_at);
