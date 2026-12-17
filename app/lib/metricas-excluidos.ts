// Cuentas de demostración o de prueba: sus negocios no cuentan en las métricas del Dashboard.
// Se marca en Administrar usuarios → Permisos («No contar en las métricas»). Requiere que la consulta use el alias `n` de negocios.
export const SIN_EXCLUIDOS = `AND n.asignado_a NOT IN (SELECT id FROM usuarios WHERE JSON_UNQUOTE(JSON_EXTRACT(permisos,'$.fuera_de_metricas')) = 'true')`;
