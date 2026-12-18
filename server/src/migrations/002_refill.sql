-- Regola di refill del concorso e registro dei carichi della macchina.

-- refill_mode: 'empty' = refill a macchina vuota; 'threshold' = refill quando restano refill_threshold pezzi.
-- refill_unit: la soglia è riferita al totale della macchina ('machine') o a ogni pista ('slot').
ALTER TABLE contests ADD COLUMN refill_mode TEXT NOT NULL DEFAULT 'empty' CHECK (refill_mode IN ('empty', 'threshold'));
ALTER TABLE contests ADD COLUMN refill_threshold INTEGER NOT NULL DEFAULT 0 CHECK (refill_threshold >= 0);
ALTER TABLE contests ADD COLUMN refill_unit TEXT NOT NULL DEFAULT 'machine' CHECK (refill_unit IN ('machine', 'slot'));

-- Pezzi caricati nella macchina: carico iniziale, refill, rettifiche (anche negative, es. inventario).
CREATE TABLE stock_loads (
  id         INTEGER PRIMARY KEY,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  at         TEXT    NOT NULL,
  kind       TEXT    NOT NULL CHECK (kind IN ('load', 'refill', 'adjust')),
  quantity   INTEGER NOT NULL,
  note       TEXT    NOT NULL DEFAULT '',
  actor      TEXT
);
CREATE INDEX ix_stock_loads ON stock_loads (contest_id, at);
