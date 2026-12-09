-- migration-221: tickets de soporte (con conversación), entrada con Google y trazabilidad de la recuperación de clave.
-- Idempotente: se puede correr dos veces. No toca datos existentes.

-- 1) Tickets. cliente_id = empresa de quien lo abre (1 = Grupo ICA). usuario_id puede ser NULL: lo abre alguien que no puede entrar
--    (formulario público de /soporte), y entonces se responde al correo de contacto.
CREATE TABLE IF NOT EXISTS soporte_tickets (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cliente_id         INT NOT NULL,
  usuario_id         INT NULL,
  contacto_nombre    VARCHAR(255) NULL,
  contacto_email     VARCHAR(255) NOT NULL,
  categoria          VARCHAR(30)  NOT NULL DEFAULT 'otro',   -- acceso | error | duda | mejora | facturacion | otro
  asunto             VARCHAR(200) NOT NULL,
  estado             VARCHAR(20)  NOT NULL DEFAULT 'abierto', -- abierto | en_curso | esperando_cliente | resuelto | cerrado
  prioridad          VARCHAR(10)  NOT NULL DEFAULT 'normal',  -- baja | normal | alta
  asignado_a         INT NULL,
  origen             VARCHAR(10)  NOT NULL DEFAULT 'app',     -- app | publico
  url_origen         VARCHAR(500) NULL,
  ip                 VARCHAR(64)  NULL,
  token              CHAR(32) NULL,                           -- enlace de seguimiento para quien abrió el ticket sin poder entrar
  ultimo_mensaje_de  VARCHAR(10)  NOT NULL DEFAULT 'cliente', -- cliente | soporte
  creado_en          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  cerrado_en         DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_cliente_estado (cliente_id, estado),
  UNIQUE KEY uq_token (token),
  KEY idx_usuario (usuario_id),
  KEY idx_estado_act (estado, actualizado_en)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 2) Mensajes de cada ticket. interno = nota solo para el equipo de LICITANK (nunca sale hacia quien abrió el ticket).
CREATE TABLE IF NOT EXISTS soporte_mensajes (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ticket_id     BIGINT UNSIGNED NOT NULL,
  autor_tipo    VARCHAR(10) NOT NULL,           -- cliente | soporte | sistema
  autor_id      INT NULL,
  autor_nombre  VARCHAR(255) NULL,
  cuerpo        TEXT NOT NULL,
  adjunto_url   VARCHAR(1000) NULL,              -- captura de pantalla (viene del botón «Reportar error»)
  interno       TINYINT(1) NOT NULL DEFAULT 0,
  creado_en     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ticket (ticket_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 3) Entrada con Google: el identificador estable de la cuenta de Google (sub) queda fijado la primera vez; después solo entra esa cuenta.
SET @c := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME = 'google_sub');
SET @q := IF(@c = 0, 'ALTER TABLE usuarios ADD COLUMN google_sub VARCHAR(64) NULL DEFAULT NULL, ADD UNIQUE KEY uq_google_sub (google_sub)', 'SELECT 1');
PREPARE s FROM @q; EXECUTE s; DEALLOCATE PREPARE s;

-- 4) Recuperación de clave: ¿el correo realmente salió? (hasta hoy un envío fallido no dejaba rastro).
SET @c := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'password_resets' AND COLUMN_NAME = 'enviado');
SET @q := IF(@c = 0, 'ALTER TABLE password_resets ADD COLUMN enviado TINYINT(1) NULL DEFAULT NULL', 'SELECT 1');
PREPARE s FROM @q; EXECUTE s; DEALLOCATE PREPARE s;

-- 5) Captura adjunta en un mensaje: si soporte_mensajes ya existía de una versión anterior de esta migración, el CREATE de arriba no la agrega.
SET @c := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'soporte_mensajes' AND COLUMN_NAME = 'adjunto_url');
SET @q := IF(@c = 0, 'ALTER TABLE soporte_mensajes ADD COLUMN adjunto_url VARCHAR(1000) NULL AFTER cuerpo', 'SELECT 1');
PREPARE s FROM @q; EXECUTE s; DEALLOCATE PREPARE s;
