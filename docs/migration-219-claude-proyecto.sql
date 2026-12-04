-- migration-219: proyecto de claude.ai de cada persona; «Abrir en Claude» abre el chat dentro de él.
ALTER TABLE claude_conexion ADD COLUMN proyecto_id CHAR(36) NULL;
