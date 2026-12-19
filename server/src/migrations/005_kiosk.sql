-- Touchscreen: copertina (video o immagine) per concorso e scritta di invito.
ALTER TABLE contests ADD COLUMN cover_file TEXT;
ALTER TABLE contests ADD COLUMN cover_type TEXT CHECK (cover_type IN ('video', 'image'));
ALTER TABLE contests ADD COLUMN cover_name TEXT;
ALTER TABLE contests ADD COLUMN cover_size INTEGER;
ALTER TABLE contests ADD COLUMN cover_info TEXT;
ALTER TABLE contests ADD COLUMN cover_at TEXT;
ALTER TABLE contests ADD COLUMN kiosk_invite INTEGER NOT NULL DEFAULT 1;
