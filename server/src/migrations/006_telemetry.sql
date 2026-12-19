-- Monitoraggio remoto via MQTT: configurazione e posizione dell'invio di giocate ed eventi.
CREATE TABLE telemetry (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  enabled           INTEGER NOT NULL DEFAULT 0,
  broker_url        TEXT    NOT NULL DEFAULT '',
  username          TEXT    NOT NULL DEFAULT '',
  password          TEXT    NOT NULL DEFAULT '',
  status_interval_s INTEGER NOT NULL DEFAULT 60 CHECK (status_interval_s BETWEEN 15 AND 3600),
  stats_interval_s  INTEGER NOT NULL DEFAULT 300 CHECK (stats_interval_s BETWEEN 60 AND 86400),
  plays_seq         INTEGER NOT NULL DEFAULT 0, -- ultima modifica di giocata confermata dal broker
  events_id         INTEGER NOT NULL DEFAULT 0, -- ultimo evento confermato dal broker
  install_id        TEXT    NOT NULL,           -- cambia solo se il database viene ricreato
  updated_at        TEXT
);
INSERT INTO telemetry (id, install_id) VALUES (1, lower(hex(randomblob(8))));

-- Ogni giocata nuova o modificata (consegna) riceve un numero progressivo: si inviano quelle oltre l'ultimo confermato.
ALTER TABLE plays ADD COLUMN sync_seq INTEGER;
UPDATE plays SET sync_seq = id;
CREATE INDEX ix_plays_sync ON plays (sync_seq);
CREATE TABLE sync_counter (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
INSERT INTO sync_counter (name, value) VALUES ('plays', (SELECT COALESCE(MAX(id), 0) FROM plays));

CREATE TRIGGER tr_plays_sync_insert AFTER INSERT ON plays
BEGIN
  UPDATE sync_counter SET value = value + 1 WHERE name = 'plays';
  UPDATE plays SET sync_seq = (SELECT value FROM sync_counter WHERE name = 'plays') WHERE id = NEW.id;
END;

CREATE TRIGGER tr_plays_sync_update AFTER UPDATE OF delivery, delivered_at, slot_code, note ON plays
BEGIN
  UPDATE sync_counter SET value = value + 1 WHERE name = 'plays';
  UPDATE plays SET sync_seq = (SELECT value FROM sync_counter WHERE name = 'plays') WHERE id = NEW.id;
END;
