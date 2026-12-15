-- migration-226-banco-extension-aviso.sql
-- BANCOS (2026-12-15, docs/memoria/bancos.md): fallos que la extensión de Chrome le avisa a Licitank para verlos sin que el usuario copie nada.
-- Solo AGREGA una tabla. La ruta también la crea sola si falta (CREATE TABLE IF NOT EXISTS), así que aplicarla a mano es opcional.
-- cliente_id queda NULL cuando quien avisa no tenía sesión (justo el caso «Licitank no te reconoce»).
CREATE TABLE IF NOT EXISTS banco_extension_aviso (
  id         BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  cliente_id INT          NULL,
  usuario_id INT          NULL,
  equipo     VARCHAR(16)  NOT NULL,                 -- código al azar de ese Chrome (no identifica a la persona)
  version    VARCHAR(16)  NULL,
  chrome     VARCHAR(8)   NULL,
  pagina     VARCHAR(120) NULL,
  paso       VARCHAR(200) NULL,
  titulo     VARCHAR(80)  NOT NULL,
  causa      VARCHAR(500) NULL,
  detalle    VARCHAR(1500) NULL,
  creado_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX ix_bea_fecha (creado_at),
  INDEX ix_bea_cliente (cliente_id, creado_at)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
