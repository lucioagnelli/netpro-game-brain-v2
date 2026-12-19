-- Premi del concorso.
-- prize_mode: 'single' = premio unico (contenitore a sorpresa) erogabile da tutte le piste attive;
--             'multi'  = più tipi di premio, ognuno con le sue piste (una pista = un solo tipo di premio).
ALTER TABLE contests ADD COLUMN prize_mode TEXT NOT NULL DEFAULT 'single' CHECK (prize_mode IN ('single', 'multi'));

CREATE TABLE prizes (
  id         INTEGER PRIMARY KEY,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  quantity   INTEGER NOT NULL CHECK (quantity >= 0),
  color      TEXT    NOT NULL DEFAULT 'blue',
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL,
  UNIQUE (contest_id, name)
);

-- Piste di ogni premio, per concorso. La pista � identificata dalla posizione fisica (ripiano, colonna),
-- che resta valida anche se cambia la numerazione delle selezioni. Una pista = un solo premio.
CREATE TABLE prize_slots (
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  row_idx    INTEGER NOT NULL,
  col_idx    INTEGER NOT NULL,
  prize_id   INTEGER NOT NULL REFERENCES prizes(id) ON DELETE CASCADE,
  PRIMARY KEY (contest_id, row_idx, col_idx)
);
CREATE INDEX ix_prize_slots ON prize_slots (prize_id);

-- Premio assegnato a ogni momento vincente (NULL in modalità premio unico).
ALTER TABLE winning_moments ADD COLUMN prize_id INTEGER REFERENCES prizes(id);
-- Carichi per premio (NULL in modalità premio unico).
ALTER TABLE stock_loads ADD COLUMN prize_id INTEGER REFERENCES prizes(id);
