// Accesos de las personas de una EMPRESA-CLIENTE (Grupo ICA, cliente 1, no pasa por aquí: sus reglas no cambian). Módulo puro.
const CLIENTE_ICA = 1;

type Permisos = Record<string, unknown> | null | undefined;

/** Permisos «de trabajo»: con alguno de ellos se puede modificar el negocio de OTRA persona. «Ver los negocios de otras personas» solo es mirar. */
const PERMISOS_DE_TRABAJO = ['editar_otros_negocios', 'costeo_editor', 'auditor_tecnico', 'auditor_compra', 'auditor_aprobar', 'aprobar_comercial', 'repartir_puente'];

export const puedeModificarAjeno = (p: Permisos): boolean => PERMISOS_DE_TRABAJO.some(k => !!p?.[k]);

/** ¿Esta petición modifica algo de un negocio? Devuelve su id. Exportar a Excel va por POST pero solo lee (y tiene su propio permiso). */
export function negocioQueModifica(pathname: string, metodo: string): number | null {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(metodo)) return null;
  if (pathname.endsWith('/exportar-excel')) return null;
  const m = pathname.match(/^\/api\/negocios\/(\d+)(?:\/|$)/);
  return m ? Number(m[1]) : null;
}

/** La lista de órdenes de compra de una empresa-cliente la ve quien puede ver los negocios de todo su equipo.
 *  (Los permisos de Compras no sirven: Compras no se ofrece a otras empresas.) */
export const veOrdenesComoCliente = (clienteId: number | null | undefined, p: Permisos): boolean =>
  clienteId != null && clienteId !== CLIENTE_ICA && !!p?.ver_otros_negocios;
