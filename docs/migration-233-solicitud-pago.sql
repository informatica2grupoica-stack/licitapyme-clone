-- migration-233: solicitudes de pago por orden de compra («Mandar a pago», dueño, 28-dic-2026; docs/plan-mandar-a-pago.md).
-- El asistente de compras PIDE el pago; el contador o un administrador lo revisa y lo SUBE al banco; el jefe lo realiza en su banco.
-- El pago hecho sigue viviendo en compras_oc_pago: PAGADO se calcula repartiendo esos pagos (compras-solicitud-cierre.ts).
-- Todo por cliente_id (multiempresa). Montos CON IVA. Solo agrega una tabla: no toca datos existentes.
CREATE TABLE IF NOT EXISTS compras_solicitud_pago (
  id                 INT AUTO_INCREMENT PRIMARY KEY,
  cliente_id         INT           NOT NULL,
  negocio_id         INT           NOT NULL,
  lote               CHAR(36)      NOT NULL,            -- las OC mandadas juntas comparten lote; cada una se aprueba por separado
  oc_folio           VARCHAR(40)   NOT NULL,
  proveedor_id       INT           NULL,                -- compras_proveedor.id, si está en el catálogo
  proveedor_nombre   VARCHAR(300)  NULL,
  proveedor_rut      VARCHAR(20)   NULL,
  tipo               ENUM('COMPLETO','ABONO') NOT NULL,
  monto              DECIMAL(14,0) NOT NULL,
  razon              VARCHAR(500)  NOT NULL,
  adjuntos_json      TEXT          NULL,
  revision_json      TEXT          NULL,                -- lo que se vio del proveedor al enviar
  estado             ENUM('POR_REVISAR','SUBIDO','PAGADO','DEVUELTO','ANULADO') NOT NULL DEFAULT 'POR_REVISAR',
  creado_por         INT           NOT NULL,
  creado_por_nombre  VARCHAR(160)  NULL,
  created_at         DATETIME      NOT NULL,
  resuelto_por       INT           NULL,                -- quien la devolvió o la retiró
  resuelto_por_nombre VARCHAR(160) NULL,
  resuelto_at        DATETIME      NULL,
  motivo             VARCHAR(500)  NULL,                -- por qué se devolvió
  banco              VARCHAR(20)   NULL,                -- desde qué banco se paga: security | bancoestado (lo elige quien revisa)
  subido_por         INT           NULL,                -- quien dejó el pago subido en el banco
  subido_por_nombre  VARCHAR(160)  NULL,
  subido_at          DATETIME      NULL,
  subido_texto       VARCHAR(500)  NULL,                -- N° de operación, nómina, comentario
  subido_adjuntos_json TEXT        NULL,
  pagado_at          DATETIME      NULL,                -- cuándo quedó cubierta por los pagos de la OC
  INDEX ix_solpago_cliente (cliente_id, estado, created_at),
  INDEX ix_solpago_negocio (cliente_id, negocio_id, oc_folio)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
