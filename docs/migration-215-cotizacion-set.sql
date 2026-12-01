-- migration-215: respuesta a «¿armar el set?» (cotización por set contra producto por unidad).
-- Multiempresa: cuelga de negocios (negocio_id); el cliente se hereda por ese JOIN.
CREATE TABLE IF NOT EXISTS compras_cotizacion_set (
  negocio_id        INT NOT NULL,
  cotizacion_id     INT NOT NULL,
  producto_id       INT NOT NULL,
  unidades_por_set  INT NOT NULL,
  precio_set        DECIMAL(14,2) NOT NULL,   -- precio del set tal como estaba antes de responder
  modo              VARCHAR(10) NOT NULL,     -- pieza | sobrante | no
  precio_resultante DECIMAL(14,2) NOT NULL,   -- la respuesta vale solo mientras el precio del producto siga siendo este
  creado_por        INT NULL,
  creado_por_nombre VARCHAR(160) NULL,
  creado_at         DATETIME NOT NULL,
  PRIMARY KEY (cotizacion_id, producto_id),
  KEY idx_cotizacion_set_negocio (negocio_id)
);
