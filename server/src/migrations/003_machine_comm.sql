-- Comunicazione con la macchina: driver, conferma di erogazione, Arduino (pulsante + LED).

-- driver: 'none' = nessuna comunicazione (consegne manuali), 'simulator' = macchina simulata, 'serial' = porte reali.
ALTER TABLE machine ADD COLUMN driver TEXT NOT NULL DEFAULT 'none' CHECK (driver IN ('none', 'simulator', 'serial'));
-- ack_mode: conferma 'aa 30 aa' dopo il comando di erogazione.
--   none = non attesa; log = attesa e annotata ma non vincolante; required = senza conferma l'erogazione è fallita.
ALTER TABLE machine ADD COLUMN ack_mode TEXT NOT NULL DEFAULT 'log' CHECK (ack_mode IN ('none', 'log', 'required'));
ALTER TABLE machine ADD COLUMN ack_timeout_ms INTEGER NOT NULL DEFAULT 5000 CHECK (ack_timeout_ms BETWEEN 200 AND 60000);
ALTER TABLE machine ADD COLUMN arduino_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE machine ADD COLUMN arduino_port TEXT NOT NULL DEFAULT '/dev/ttyACM0';
ALTER TABLE machine ADD COLUMN arduino_baud INTEGER NOT NULL DEFAULT 9600;
-- Prima di erogare: invia 'L' all'Arduino e attende 'E' (fine effetto LED) entro led_timeout_ms.
ALTER TABLE machine ADD COLUMN led_fx INTEGER NOT NULL DEFAULT 1;
ALTER TABLE machine ADD COLUMN led_timeout_ms INTEGER NOT NULL DEFAULT 15000 CHECK (led_timeout_ms BETWEEN 500 AND 120000);

ALTER TABLE machine_slots ADD COLUMN last_vend_at TEXT;
