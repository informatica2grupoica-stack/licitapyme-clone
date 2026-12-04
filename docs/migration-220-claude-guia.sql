-- migration-220: guía de llenado que Claude lee antes de hacer los anexos de una empresa que postula.
CREATE TABLE IF NOT EXISTS claude_guia (
  cliente_id       INT NOT NULL,
  empresa_id       INT NOT NULL,
  texto            MEDIUMTEXT NOT NULL,
  actualizada_por  INT NOT NULL,
  actualizada_en   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (cliente_id, empresa_id)
);
