-- migration-226: el % de descuento de una cotización con 8 decimales.
-- Con 2, un descuento impreso como monto no volvía a dar el neto del documento (7.028.200 de 54.628.200 = 12,87 % → $2.449 de menos).
ALTER TABLE compras_cotizacion MODIFY descuento_pct DECIMAL(11,8) NULL;
