-- migration-216: varias líneas de una cotización → un producto (tallas, dos precios, dos lotes).
-- Multiempresa: cuelga de negocios (negocio_id); el cliente se hereda por ese JOIN.
CREATE TABLE IF NOT EXISTS compras_cotizacion_vinculo (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  negocio_id        INT NOT NULL,
  cotizacion_id     INT NOT NULL,
  producto_id       INT NOT NULL,
  texto             VARCHAR(255) NOT NULL,     -- la línea de la cotización (o la talla/variante)
  cantidad          DECIMAL(14,4) NOT NULL,    -- en unidades del producto
  precio_unitario   DECIMAL(14,2) NOT NULL,    -- neto CLP del producto solo (sin adicionales)
  creado_por        INT NULL,
  creado_por_nombre VARCHAR(160) NULL,
  creado_at         DATETIME NOT NULL,
  KEY idx_cotizacion_vinculo (cotizacion_id, producto_id),
  KEY idx_cotizacion_vinculo_negocio (negocio_id)
);
