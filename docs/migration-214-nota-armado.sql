-- Armado de bultos por nota de venta de Obuma (etiquetas de despacho). La app crea la tabla sola la primera vez (compras-nota-armado.ts).
-- Multiempresa: cuelga de negocios (negocio_id); el borrado de un cliente la incluye sola por esa columna.
CREATE TABLE IF NOT EXISTS compras_nota_armado (
  negocio_id INT NOT NULL,
  obuma_nota_id VARCHAR(40) NOT NULL,
  folio VARCHAR(40) NOT NULL DEFAULT '',
  datos MEDIUMTEXT NOT NULL,
  actualizado_por INT NULL,
  actualizado_por_nombre VARCHAR(160) NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (negocio_id, obuma_nota_id)
) DEFAULT CHARSET=utf8mb4;
