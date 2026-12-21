-- migration-230: cola de fichas técnicas del Auditor (21-dic-2026).
-- Subir 30 o 150 fichas de una vez: cada una pasa por EN_COLA → LEYENDO → LEIDA → ASIGNANDO → ASIGNADA → COMPARANDO → LISTA
-- (o SIN_ASIGNAR / ERROR). El avance queda aquí, no en el navegador: si se cierra la pestaña o se reinicia la app, sigue.
-- Multiempresa: cliente_id en cada fila (sale del negocio, nunca del navegador). Una ficha por negocio y archivo.
CREATE TABLE IF NOT EXISTS auditor_cola_ficha (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  cliente_id INT NOT NULL,
  negocio_id INT NOT NULL,
  documento_url VARCHAR(500) NOT NULL,
  documento_nombre VARCHAR(255) NOT NULL,
  estado VARCHAR(14) NOT NULL DEFAULT 'EN_COLA',
  tomada_at DATETIME NULL,
  intentos TINYINT NOT NULL DEFAULT 0,
  reintentar_at DATETIME NULL,
  fila_id VARCHAR(64) NULL,
  opcion_ids JSON NULL,
  motivo VARCHAR(500) NULL,
  resultado JSON NULL,
  subido_por INT NOT NULL,
  subido_por_nombre VARCHAR(120) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cola_ficha_doc (negocio_id, documento_url),
  KEY idx_cola_ficha_cliente_estado (cliente_id, estado, id),
  KEY idx_cola_ficha_negocio (negocio_id, estado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
