-- migration-235: datos públicos para revisar a un proveedor antes de pagarle (docs/plan-revision-proveedores.md, 28-dic-2026).
-- Son registros oficiales, iguales para todas las empresas que usan LICITANK: por eso no llevan cliente_id (clase PUBLICA en tablas-dueno.ts).
-- Las llena app/lib/proveedor-riesgo-carga.ts, que las reemplaza completas en cada carga. Solo agrega tablas: no toca datos existentes.
CREATE TABLE IF NOT EXISTS ref_empresa_sii (
  rut           INT UNSIGNED NOT NULL PRIMARY KEY,   -- sin dígito verificador
  razon_social  VARCHAR(200) NOT NULL,
  inicio        DATE         NULL,
  termino_giro  DATE         NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS ref_concursal (
  rut           INT UNSIGNED NOT NULL,
  rol           VARCHAR(40)  NOT NULL,
  tribunal      VARCHAR(160) NOT NULL,
  clase         ENUM('LIQUIDACION','REORGANIZACION','DEMANDA','OTRO') NOT NULL,   -- DEMANDA = alguien pidió la quiebra; no está declarada
  procedimiento VARCHAR(160) NOT NULL,
  primera       DATE         NOT NULL,
  ultima        DATE         NOT NULL,
  PRIMARY KEY (rut, rol, tribunal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS ref_fuente (
  fuente        VARCHAR(20)  NOT NULL PRIMARY KEY,   -- sii | concursal
  datos_al      DATE         NOT NULL,
  filas         INT          NOT NULL,
  cargada_at    DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
