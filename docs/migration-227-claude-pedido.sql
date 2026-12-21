-- migration-227: pedidos de anexos del equipo, que un administrador aprueba y ejecuta desde su Claude (conector MCP).
CREATE TABLE IF NOT EXISTS claude_pedido (
  id           INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  cliente_id   INT NOT NULL,
  negocio_id   INT NOT NULL,
  usuario_id   INT NOT NULL,
  firmar       TINYINT(1) NOT NULL DEFAULT 0,
  nota         VARCHAR(500) NULL,
  estado       ENUM('PENDIENTE', 'HECHO', 'RECHAZADO') NOT NULL DEFAULT 'PENDIENTE',
  resumen      TEXT NULL,
  creado_en    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resuelto_por INT NULL,
  resuelto_en  DATETIME NULL,
  KEY ix_claude_pedido_estado (cliente_id, estado),
  KEY ix_claude_pedido_negocio (cliente_id, negocio_id)
);
