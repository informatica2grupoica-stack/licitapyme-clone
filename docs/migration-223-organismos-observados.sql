-- migration-223: organismos observados del radar (pedido del dueño, 2026-12-10).
-- Todo lo que publica un organismo de esta lista entra al radar, sin palabras clave, negativas ni prefiltro.
CREATE TABLE IF NOT EXISTS organismos_observados (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  cliente_id       INT NOT NULL,
  codigo_organismo VARCHAR(20)  NOT NULL,          -- CodigoOrganismo de Mercado Público
  nombre           VARCHAR(120) NOT NULL,          -- texto de la etiqueta
  activo           TINYINT(1)   NOT NULL DEFAULT 1,
  unidades         VARCHAR(255) NOT NULL DEFAULT '', -- prefijos de código de sus unidades de compra («2494,2495»); las nuevas se agregan solas
  UNIQUE KEY uk_organismo_observado (cliente_id, codigo_organismo)
);

CREATE TABLE IF NOT EXISTS licitaciones_observadas (
  cliente_id        INT NOT NULL,
  licitacion_codigo VARCHAR(100) NOT NULL,
  codigo_organismo  VARCHAR(20)  NOT NULL,
  eliminada         TINYINT(1)   NOT NULL DEFAULT 0, -- borrada a mano del radar: no se vuelve a crear
  created_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (cliente_id, licitacion_codigo)
);

-- Una alerta de organismo observado no viene de ninguna palabra clave.
ALTER TABLE alertas_licitaciones MODIFY palabra_clave_id INT NULL;

INSERT IGNORE INTO organismos_observados (cliente_id, codigo_organismo, nombre, unidades) VALUES
  (1, '7085',   'GORE Aysén',     '1095439,868'),
  (1, '7071',   'Muni Coyhaique', '2494,2495,1195'),
  (1, '100049', 'Muni Aysén',     '2713'),
  (1, 'R:ays',  'Resto región Aysén', ''); -- toda la Región de Aysén (municipios, salud, educación, etc.)
