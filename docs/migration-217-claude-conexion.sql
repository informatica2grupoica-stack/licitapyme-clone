-- migration-217: claves personales del conector de Claude (MCP). Una por usuario; se guarda solo la huella (SHA-256).
CREATE TABLE IF NOT EXISTS claude_conexion (
  usuario_id  INT NOT NULL PRIMARY KEY,
  cliente_id  INT NOT NULL,
  clave_hash  CHAR(64) NOT NULL,
  final       CHAR(4) NOT NULL,
  creada_en   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  usada_en    DATETIME NULL,
  UNIQUE KEY uq_claude_conexion_hash (clave_hash)
);
