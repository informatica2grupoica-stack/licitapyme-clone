-- migration-225: FACTURA RECIBIDA ↔ ORDEN DE COMPRA (2026-12-15, docs/memoria/obuma-api.md). Cuando la unión automática por proveedor y monto
-- no basta (varias OC iguales, o ninguna), una persona asigna la factura a su OC y queda guardado acá. Por cliente_id (multiempresa).
-- Tabla NUEVA: no toca nada existente. Aplicar con scripts/aplicar-migration-225.mjs (local por defecto, --produccion con OK del dueño).
CREATE TABLE IF NOT EXISTS factura_recibida_oc (
  cliente_id    INT          NOT NULL,
  dte_id        VARCHAR(40)  NOT NULL,                 -- id del documento en Obuma (comprasDte.dte_id)
  oc_folio      VARCHAR(40)  NOT NULL,                 -- folio de la OC de Obuma a la que se asignó
  asignado_por  INT          NULL,
  asignado_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (cliente_id, dte_id),
  INDEX ix_factura_oc_folio (cliente_id, oc_folio)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
