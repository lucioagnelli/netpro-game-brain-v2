-- Ordine delle erogazioni per pista (più preciso dell'ora, che ha la risoluzione del secondo):
-- serve a evitare di erogare da piste vicine o appena usate.
ALTER TABLE machine_slots ADD COLUMN vend_seq INTEGER;
UPDATE machine_slots SET vend_seq = (SELECT COUNT(*) FROM machine_slots m2 WHERE m2.last_vend_at IS NOT NULL AND (m2.last_vend_at < machine_slots.last_vend_at OR (m2.last_vend_at = machine_slots.last_vend_at AND m2.id <= machine_slots.id))) WHERE last_vend_at IS NOT NULL;
