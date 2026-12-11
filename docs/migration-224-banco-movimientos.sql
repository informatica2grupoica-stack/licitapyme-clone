-- migration-224-banco-movimientos.sql
-- BANCOS (2026-12-11, docs/memoria/bancos.md): movimientos de la cuenta corriente leídos por el robot de solo lectura
-- (hoy Banco Security) y registro de cada lectura. Todo por cliente_id (multiempresa).
-- Solo AGREGA tablas nuevas; no toca datos existentes.
CREATE TABLE IF NOT EXISTS banco_movimiento (
  id           BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  cliente_id   INT          NOT NULL,
  banco        VARCHAR(20)  NOT NULL,                 -- 'security'
  huella       CHAR(40)     NOT NULL,                 -- sha1(fecha|descripcion|documento|cargo|abono|saldo|n.º de repetición): evita duplicar al releer
  fecha        DATE         NOT NULL,
  descripcion  VARCHAR(300) NOT NULL,
  documento    VARCHAR(40)  NULL,
  cargo        BIGINT       NOT NULL DEFAULT 0,       -- sale plata
  abono        BIGINT       NOT NULL DEFAULT 0,       -- entra plata
  saldo        BIGINT       NULL,
  -- Pago de OC al que se asignó (lo confirma una persona en «Pagos por OC»):
  negocio_id   INT          NULL,
  oc_folio     VARCHAR(40)  NULL,
  pago_id      INT          NULL,
  asignado_por INT          NULL,
  asignado_at  DATETIME     NULL,
  leido_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_banco_mov (cliente_id, banco, huella),
  INDEX ix_banco_mov_fecha (cliente_id, banco, fecha),
  INDEX ix_banco_mov_pago (pago_id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS banco_lectura (
  id           BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  cliente_id   INT          NOT NULL,
  banco        VARCHAR(20)  NOT NULL,
  estado       VARCHAR(12)  NOT NULL,                 -- EN_CURSO | OK | ERROR
  error_tipo   VARCHAR(20)  NULL,                     -- no_entro | desafio | pagina_cambio | otro
  error_texto  VARCHAR(300) NULL,
  periodo      VARCHAR(80)  NULL,
  leidos       INT          NULL,
  nuevos       INT          NULL,
  saldos_json  TEXT         NULL,
  disparada_por INT         NULL,
  inicio       DATETIME     NOT NULL,
  fin          DATETIME     NULL,
  INDEX ix_banco_lectura (cliente_id, banco, inicio)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
