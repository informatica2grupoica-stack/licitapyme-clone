-- migration-218: memoria de Claude. Notas del equipo por licitación (licitacion_codigo) o por empresa que postula (empresa_id).
CREATE TABLE IF NOT EXISTS claude_notas (
  id                 INT AUTO_INCREMENT PRIMARY KEY,
  cliente_id         INT NOT NULL,
  licitacion_codigo  VARCHAR(50) NULL,
  empresa_id         INT NULL,
  texto              VARCHAR(600) NOT NULL,
  aprobada           TINYINT(1) NOT NULL DEFAULT 0,
  de_claude          TINYINT(1) NOT NULL DEFAULT 0,
  creada_por         INT NOT NULL,
  aprobada_por       INT NULL,
  creada_en          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_claude_notas_licitacion (cliente_id, licitacion_codigo),
  KEY ix_claude_notas_empresa (cliente_id, empresa_id)
);
