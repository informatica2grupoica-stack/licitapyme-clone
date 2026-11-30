-- migration-213: notas de venta de Logística (se crean en LICITANK; el envío a Obuma es una fase aparte).
-- La app crea las tablas sola (asegurarTablasNotaVenta en compras-nota-venta.ts). Cuelgan de negocios: el cliente se hereda por negocio_id
-- (la baja de una empresa ya las borra, borrar-cliente.ts descubre las tablas con negocio_id). Idempotente.
CREATE TABLE IF NOT EXISTS compras_nota_venta (
  id                   INT AUTO_INCREMENT PRIMARY KEY,
  negocio_id           INT           NOT NULL,
  estado               VARCHAR(12)   NOT NULL DEFAULT 'BORRADOR',   -- BORRADOR | EMITIDA | ANULADA
  cliente_rut          VARCHAR(20)   NOT NULL DEFAULT '',
  cliente_razon_social VARCHAR(300)  NOT NULL DEFAULT '',
  cliente_direccion    VARCHAR(300)  NOT NULL DEFAULT '',
  direccion_despacho   VARCHAR(300)  NOT NULL DEFAULT '',
  observacion          VARCHAR(500)  NOT NULL DEFAULT '',
  bultos               INT           NOT NULL DEFAULT 1,
  obuma_venta_id       VARCHAR(40)       NULL,   -- id y folio que devuelve Obuma al enviarla (fase 3)
  obuma_folio          VARCHAR(40)       NULL,
  creado_por           INT               NULL,
  creado_por_nombre    VARCHAR(160)      NULL,
  created_at           DATETIME      NOT NULL,
  updated_at           DATETIME      NOT NULL,
  INDEX idx_nota_venta_negocio (negocio_id, estado)
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS compras_nota_venta_linea (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  nota_id      INT           NOT NULL,
  producto_id  INT               NULL,           -- compras_producto de origen
  sku          VARCHAR(80)   NOT NULL DEFAULT '',
  nombre       VARCHAR(500)  NOT NULL,
  cantidad     DECIMAL(14,3) NOT NULL,
  precio_neto  DECIMAL(18,2) NOT NULL DEFAULT 0,
  orden        INT           NOT NULL DEFAULT 0,
  INDEX idx_nota_venta_linea (nota_id)
) DEFAULT CHARSET=utf8mb4;
