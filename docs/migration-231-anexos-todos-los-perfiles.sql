-- migration-231-anexos-todos-los-perfiles.sql
-- Pedido del dueño (2026-12-21): todos los perfiles pueden generar y rellenar anexos (permiso `anexos`),
-- incluido el trabajo con Claude. Al admin no hace falta tocarlo: ya lo tiene siempre.
-- Seguro: solo agrega la clave `anexos` al JSON de permisos; no quita nada. Se puede repetir sin efecto.
-- Deshacer en un usuario: Editar permisos → desmarcar «Generar y rellenar anexos».
-- Solo Grupo ICA (cliente 1): los permisos de las empresas-cliente los maneja su propio administrador.
UPDATE usuarios
   SET permisos = JSON_SET(COALESCE(permisos, JSON_OBJECT()), '$.anexos', TRUE)
 WHERE rol <> 'admin'
   AND cliente_id = 1;
