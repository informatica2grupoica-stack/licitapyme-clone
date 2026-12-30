-- migration-236: cuentas a las que el banco YA transfirió, con el RUT de destino (29-dic-2026). Es la prueba de que la cuenta es de ese proveedor.
-- La llena el robot de Security al apretar «Revisar Security» o al subir un pago. Una fila por cuenta y RUT; no se escribe a mano.
-- Multiempresa: cliente_id en cada fila, sale de la sesión.
CREATE TABLE IF NOT EXISTS banco_cuenta_pagada (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  cliente_id INT NOT NULL,
  banco VARCHAR(20) NOT NULL,
  rut VARCHAR(12) NOT NULL,
  cuenta VARCHAR(34) NOT NULL,
  nombre VARCHAR(200) NULL,
  banco_destino VARCHAR(150) NULL,
  tipo_cuenta VARCHAR(60) NULL,
  ultima_fecha DATETIME NOT NULL,
  ultima_operacion VARCHAR(40) NOT NULL,
  leida_at DATETIME NOT NULL,
  UNIQUE KEY uq_cuenta_pagada (cliente_id, banco, rut, cuenta)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
