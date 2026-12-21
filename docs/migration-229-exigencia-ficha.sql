-- migration-229: qué se exige de cada producto antes de mandar a aprobar la compra (21-dic-2026).
-- NULL = la sugiere el sistema según lo que piden las bases; 'FICHA' = ficha técnica obligatoria; 'ESPECIFICACION' = basta escribirla a mano.
ALTER TABLE compras_producto
  ADD COLUMN exigencia_ficha VARCHAR(14) NULL,
  ADD COLUMN exigencia_ficha_por_nombre VARCHAR(120) NULL,
  ADD COLUMN exigencia_ficha_at DATETIME NULL;
