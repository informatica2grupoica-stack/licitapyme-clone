// Integridad del costeo (16-dic-2026, 1002584-15-LR26: el costeo salió con 5 de 21 líneas y ningún aviso,
// porque se comparaba contra la lista de la viabilidad que YA venía cortada). Regla del dueño: un costeo con
// errores no puede pasar en silencio. Aquí se compara contra fuentes que no dependen de esa lista: las líneas
// de Mercado Público y lo que el propio informe dice (salió cortado, declaró más productos). Puro y sin IA.
import type { EstadoCosteoEditor } from '@/app/lib/costeo-editor-fusion';

export interface ReferenciaIntegridad {
  /** Líneas que la licitación adjudica por separado (según Mercado Público). null = no aplica. */
  lineas: number | null;
  /** Productos que el informe declaró haber contado. */
  declarado: number | null;
  /** La respuesta de la IA llegó cortada y se reparó. */
  cortado: boolean;
}

export interface AlertaIntegridad { nivel: 'incompleto' | 'revisar'; corto: string; detalle: string }

export function referenciaIntegridad(informe: any): ReferenciaIntegridad {
  const cc = informe?.productos?.conteo_cruzado;
  const porLinea = informe?.modalidad?.tipo === 'por_linea' || informe?.adjudicacion?.resultado === 'POR_LINEAS';
  const api = Number(cc?.api_lineas);
  const declarado = Number(cc?.declarado ?? informe?.productos?.total_items);
  return {
    lineas: porLinea && api > 1 ? api : null,
    declarado: declarado > 0 ? declarado : null,
    cortado: informe?._json_reparado === true,
  };
}

function lista(n: number[]): string {
  return n.length > 12 ? `${n.slice(0, 12).join(', ')}… (${n.length} en total)` : n.join(', ');
}

export function alertasIntegridad(estado: EstadoCosteoEditor, ref: ReferenciaIntegridad | null | undefined): AlertaIntegridad[] {
  if (!ref) return [];
  const out: AlertaIntegridad[] = [];
  const filas = (estado.grupos || []).flatMap(g => (g.filas || []).map(f => ({ f, linea: f.lineaReal ?? g.linea })))
    .filter(x => x.f.detalle?.trim() && !x.f.esCostoAdicional && !x.f.agregadoPorCompras);
  if (!filas.length) return out;

  const presentes = new Set(filas.map(x => Number(x.linea)));
  // Muchas veces las «líneas» de Mercado Público son ítems sueltos: si el costeo tiene justo una fila por cada una
  // (2585-174: 21 y 21), o no separa líneas y le sobran filas (3017-105), están todos aunque no las numere.
  const unaFilaPorLinea = ref.lineas != null && (filas.length === ref.lineas || (presentes.size === 1 && filas.length > ref.lineas));
  // Cientos de «líneas» de MP contra un costeo de 1 o 2 líneas con casi todas las filas: son ítems, no líneas
  // (1274285-66-L126: 2 líneas y 85 ítems decía «faltan 83 líneas»).
  const sonItems = ref.lineas != null && !unaFilaPorLinea && presentes.size * 2 < ref.lineas && filas.length >= ref.lineas * 0.8 && filas.length < ref.lineas;
  if (sonItems) out.push({
    nivel: 'incompleto', corto: `Faltan ${ref.lineas! - filas.length} producto(s) de ${ref.lineas}`,
    detalle: `Mercado Público lista ${ref.lineas} ítems y el costeo tiene ${filas.length}. Compara contra las bases.`,
  });
  if (ref.lineas && !unaFilaPorLinea && !sonItems) {
    const faltan = Array.from({ length: ref.lineas }, (_, i) => i + 1).filter(n => !presentes.has(n));
    if (faltan.length) out.push({
      nivel: 'incompleto', corto: `Faltan ${faltan.length} línea(s) de ${ref.lineas}`,
      detalle: `La licitación tiene ${ref.lineas} líneas y el costeo no trae productos de: ${lista(faltan)}.`,
    });
  }
  // Se compara contra lo que HOY hay en el costeo (727202: la lista quedó corta y las filas se agregaron a mano).
  const faltanDeclarados = ref.declarado != null && ref.declarado > filas.length ? ref.declarado - filas.length : 0;
  if (ref.cortado && faltanDeclarados) out.push({
    nivel: 'incompleto', corto: `Lista cortada: faltan ~${faltanDeclarados} producto(s)`,
    detalle: `La viabilidad salió cortada: declaró ${ref.declarado} productos y el costeo tiene ${filas.length}. Re-analiza antes de cotizar.`,
  });
  else if (ref.cortado) out.push({
    nivel: 'revisar', corto: 'La viabilidad salió cortada',
    detalle: 'La respuesta de la IA llegó cortada y se reparó. Compara el costeo contra las bases.',
  });
  else if (faltanDeclarados) out.push({
    nivel: 'revisar', corto: `Revisar conteo: ${filas.length} de ${ref.declarado}`,
    detalle: `El análisis declaró ${ref.declarado} productos y el costeo tiene ${filas.length}. Compara contra las bases.`,
  });

  const sinCantidad = filas.filter(x => !x.f.cantidad);
  if (sinCantidad.length) out.push({
    nivel: 'revisar', corto: `${sinCantidad.length} ítem(s) sin cantidad`,
    detalle: `Sin cantidad: ${sinCantidad.slice(0, 5).map(x => x.f.detalle.slice(0, 60)).join(' · ')}`,
  });

  const vistos = new Set<string>(); const repetidos: string[] = [];
  for (const { f, linea } of filas) {
    const k = `${linea}|${f.detalle.trim().toLowerCase()}|${f.cantidad}`;
    if (vistos.has(k)) repetidos.push(f.detalle.slice(0, 60)); else vistos.add(k);
  }
  if (repetidos.length) out.push({
    nivel: 'revisar', corto: `${repetidos.length} fila(s) repetida(s)`,
    detalle: `Mismo nombre, línea y cantidad: ${repetidos.slice(0, 5).join(' · ')}. Confirma en las bases si van dos veces.`,
  });
  return out;
}
