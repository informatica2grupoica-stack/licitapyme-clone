-- migration-228: anexos generados en el servidor con la API de Anthropic. Una fila por corrida, con su consumo.
CREATE TABLE IF NOT EXISTS claude_generacion (
  id             INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  cliente_id     INT NOT NULL,
  negocio_id     INT NOT NULL,
  usuario_id     INT NOT NULL,
  estado         ENUM('EN_CURSO', 'HECHO', 'ERROR') NOT NULL DEFAULT 'EN_CURSO',
  resumen        TEXT NULL,
  costo_usd      DECIMAL(8, 4) NOT NULL DEFAULT 0,
  creado_en      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_claude_generacion_negocio (cliente_id, negocio_id)
);
