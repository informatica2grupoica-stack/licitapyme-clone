-- migration-234: lo que el equipo le enseña al asistente de la licitación (28-dic-2026).
-- El asistente solo propone; la fila se crea cuando la persona confirma. Borrar = borrado_at (queda el rastro de quién y cuándo).
-- Multiempresa: cliente_id en cada fila, sale de la sesión.
CREATE TABLE IF NOT EXISTS asistente_recuerdo (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  cliente_id INT NOT NULL,
  texto VARCHAR(300) NOT NULL,
  licitacion_codigo VARCHAR(64) NOT NULL,
  creado_por INT NOT NULL,
  creado_at DATETIME NOT NULL,
  borrado_por INT NULL,
  borrado_at DATETIME NULL,
  KEY idx_recuerdo_cliente (cliente_id, borrado_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
