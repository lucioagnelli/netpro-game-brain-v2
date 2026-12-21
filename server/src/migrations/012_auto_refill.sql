-- Refill secondo il piano: l'operatore carica e riempie la macchina come prevede il gestionale,
-- senza registrare i carichi. Carico iniziale e refill vengono considerati automaticamente.
ALTER TABLE contests ADD COLUMN auto_refill INTEGER NOT NULL DEFAULT 0 CHECK (auto_refill IN (0, 1));
