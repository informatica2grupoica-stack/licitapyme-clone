-- migration-222: en qué caja de Mercado Público (administrativo / técnico / económico) va cada archivo, cuando lo elige una persona
-- en la pestaña Postulación. Sin fila = se deduce solo. Idempotente; no toca datos existentes.
CREATE TABLE IF NOT EXISTS postulacion_archivo_caja (
  cliente_id     INT NOT NULL,
  negocio_id     INT NOT NULL,
  documento_id   INT NOT NULL,                 -- checklist_comercial_documentos.id
  caja           VARCHAR(20) NOT NULL,         -- administrativo | tecnico | economico
  usuario_id     INT NULL,
  actualizado_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (cliente_id, negocio_id, documento_id)
);
