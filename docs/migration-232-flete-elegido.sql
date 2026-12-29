-- migration-232: el flete de la cotización va aparte, con casilla (dueño, 28-dic-2026).
-- NULL = cotización de antes (su flete sigue repartido en los productos, no se toca) · 1 = aparte y se compra · 0 = aparte y no se compra.
-- Cuelga de compras_cotizacion (cliente por negocios.cliente_id). Aditiva: no cambia ninguna fila.
ALTER TABLE compras_cotizacion ADD COLUMN flete_elegido TINYINT(1) NULL
