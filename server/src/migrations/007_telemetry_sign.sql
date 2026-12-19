-- Broker esterno condiviso (es. HiveMQ Cloud): la credenziale MQTT è comune a tutte le macchine;
-- ogni macchina ha un proprio identificativo (usato nei topic) e firma i messaggi con una chiave segreta.
ALTER TABLE telemetry ADD COLUMN machine_id TEXT NOT NULL DEFAULT '';
ALTER TABLE telemetry ADD COLUMN sign_key TEXT NOT NULL DEFAULT '';
UPDATE telemetry SET machine_id = username, enabled = 0 WHERE sign_key = '';
