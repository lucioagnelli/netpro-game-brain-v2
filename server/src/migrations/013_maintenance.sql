-- Ruoli degli utenti del gestionale: gli utenti esistenti restano amministratori.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'operator'));

-- Modalità manutenzione della macchina (una sola riga): attiva da started_at fino a until
-- (NULL = finché non viene disattivata). Il gioco è sospeso, il concorso non viene toccato.
CREATE TABLE maintenance (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  started_at TEXT,
  started_by TEXT,
  until      TEXT
);
INSERT INTO maintenance (id) VALUES (1);
