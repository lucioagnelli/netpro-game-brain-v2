-- Touchscreen: schermate di esito (HAI VINTO / NON HAI VINTO) generate dal touchscreen oppure video caricati.
ALTER TABLE contests ADD COLUMN win_mode TEXT NOT NULL DEFAULT 'generated' CHECK (win_mode IN ('generated', 'video'));
ALTER TABLE contests ADD COLUMN win_file TEXT;
ALTER TABLE contests ADD COLUMN win_name TEXT;
ALTER TABLE contests ADD COLUMN win_size INTEGER;
ALTER TABLE contests ADD COLUMN win_info TEXT;
ALTER TABLE contests ADD COLUMN win_at TEXT;
ALTER TABLE contests ADD COLUMN lose_mode TEXT NOT NULL DEFAULT 'generated' CHECK (lose_mode IN ('generated', 'video'));
ALTER TABLE contests ADD COLUMN lose_file TEXT;
ALTER TABLE contests ADD COLUMN lose_name TEXT;
ALTER TABLE contests ADD COLUMN lose_size INTEGER;
ALTER TABLE contests ADD COLUMN lose_info TEXT;
ALTER TABLE contests ADD COLUMN lose_at TEXT;
