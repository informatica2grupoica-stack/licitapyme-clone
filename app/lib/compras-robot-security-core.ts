// app/lib/compras-robot-security-core.ts
// Reglas puras del robot que sube pagos a Banco Security (docs/memoria/compras.md). Sin BD ni navegador.

/** PENDIENTE = no se ha enviado · ENVIANDO = se apretó «Enviar a aprobación» y no se alcanzó a ver el comprobante · ENVIADA = el banco mostró el comprobante. */
export interface ParteRobot { monto: number; estado: 'PENDIENTE' | 'ENVIANDO' | 'ENVIADA'; operacion: string | null }
export interface RobotSecurity { estado: 'EN_CURSO' | 'DETENIDO' | 'LISTO'; at: string; por: string | null; paso: string; error: string | null; partes: ParteRobot[] }

/** Sin avanzar en este rato se da por muerto (se reinició el servidor). Cada parte tarda menos de 3 minutos. */
export const ROBOT_MUERTO_MIN = 10;
const minutos = (sql: string) => new Date(sql.replace(' ', 'T') + 'Z').getTime() / 60_000;   // ambas son hora de pared de Chile

/** dudoso = una parte quedó a medio enviar. Al reintentar, el robot mira primero en el banco si se cargó. */
export function situacionRobot(r: RobotSecurity | null, ahora: string): 'libre' | 'en_curso' | 'dudoso' {
  if (!r) return 'libre';
  if (r.estado === 'EN_CURSO' && minutos(ahora) - minutos(r.at) < ROBOT_MUERTO_MIN) return 'en_curso';
  return r.partes.some(p => p.estado === 'ENVIANDO') ? 'dudoso' : 'libre';
}

/** Una transferencia que Security muestra en «Estado de transferencias». PENDIENTE = cargada, espera que la paguen. */
export interface CargadaSecurity { numero: string; fecha: string; monto: number; estado: 'PENDIENTE' | 'PAGADA'; rut: string; referencia: string; creadaPor: string;
  /** A dónde fue. */ cuenta: string; nombre: string; bancoDestino: string; tipoCuenta: string }
export type FilaEnBanco = Pick<CargadaSecurity, 'numero' | 'fecha' | 'monto' | 'estado' | 'creadaPor'>;
/** Lo último que se vio en el banco de un pago. falta = por cargar; sobra = cargado de más; duda = no se puede saber solo. */
export interface EnBanco { at: string; filas: FilaEnBanco[]; falta: number; sobra: number; duda: string | null; /** Dónde se vio; sin dato = Security. */ banco?: 'bancoestado';
  /** Solo en un pago ya cerrado (`conciliarCerrado`): lo más que se vio de sobra, y cuánto de eso terminó saliendo. */ sobro?: number; pagadoDeMas?: number }

/** Alguien miró la duda en el banco y dijo que no es de este pago. Vale para ese texto: si el banco muestra otra cosa, se pregunta de nuevo. */
export interface DudaRevisada { texto: string; porNombre: string | null; at: string }
export const dudaAbierta = (e: Pick<EnBanco, 'duda'> | null, r: DudaRevisada | null): string | null => e?.duda && e.duda !== r?.texto ? e.duda : null;

export const rutPlano = (t: string) => t.replace(/[^0-9k]/gi, '').replace(/^0+/, '').toUpperCase();
const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

/** Cruza un pago con lo que hay en el banco, por RUT y número de OC. `ajenas` = operaciones anotadas en otros pagos de la misma OC;
 *  `otroSinNumero` = hay otro pago abierto de la misma OC y no se sabe cuáles son las suyas. */
export function conciliar(p: { folio: string; ruts: string[]; monto: number; pagado: number; ocPagado: number; createdAt: string; ajenas: Set<string>; otroSinNumero: boolean }, cargadas: CargadaSecurity[]): Omit<EnBanco, 'at'> {
  const ruts = new Set(p.ruts.map(rutPlano).filter(Boolean)), folio = new RegExp(`(^|\\D)0*${p.folio.replace(/\D/g, '')}(\\D|$)`);
  const delProveedor = cargadas.filter(c => ruts.has(rutPlano(c.rut)) && !p.ajenas.has(c.numero));
  const suyas = delProveedor.filter(c => folio.test(c.referencia)), total = (l: { monto: number }[]) => l.reduce((s, c) => s + c.monto, 0);
  const pendientes = suyas.filter(c => c.estado === 'PENDIENTE'), pagadas = suyas.filter(c => c.estado === 'PAGADA').sort((a, b) => b.fecha.localeCompare(a.fecha));
  const nuevas = pagadas.filter(c => c.fecha >= p.createdAt);
  // Pagadas en el banco que Licitank todavía no registra: también cuentan.
  const sinRegistrar = Math.max(0, total(nuevas) - p.pagado, total(pagadas) - p.ocPagado);
  const vistas = [...nuevas];
  for (const c of pagadas) if (!vistas.includes(c) && total(vistas) < sinRegistrar) vistas.push(c);
  const falta = p.monto - p.pagado - sinRegistrar - total(pendientes);
  const sinOc = delProveedor.filter(c => c.estado === 'PENDIENTE' && !/\bO\.?\s?C\b/i.test(c.referencia));
  return {
    filas: [...pendientes, ...vistas].sort((a, b) => a.fecha.localeCompare(b.fecha)).map(({ numero, fecha, monto, estado, creadaPor }) => ({ numero, fecha, monto, estado, creadaPor })),
    falta: Math.max(0, falta), sobra: Math.max(0, -falta),
    // Dice cuáles son: si aparece otra, el texto cambia y hay que revisarla de nuevo (`dudaRevisada`).
    duda: [
      ...(p.otroSinNumero && pendientes.length ? [`Hay otro pago abierto de la misma OC y no se puede saber a cuál corresponden las transferencias del banco (N° ${pendientes.map(c => c.numero).sort().join(', ')}).`] : []),
      ...(sinOc.length === 1 ? [`En el banco hay una transferencia de ${pesos(sinOc[0].monto)} a este proveedor sin número de OC (N° ${sinOc[0].numero}).`]
        : sinOc.length ? [`En el banco hay ${sinOc.length} transferencias a este proveedor sin número de OC: ${[...sinOc].sort((a, b) => a.numero.localeCompare(b.numero)).map(c => `${pesos(c.monto)} (N° ${c.numero})`).join(', ')}.`] : []),
    ].join(' ') || null,
  };
}

/** Un pago ya cerrado: solo importa si en el banco queda algo de esa OC esperando firma, o si lo que sobraba se alcanzó a pagar. null = nada que anotar.
 *  `cubierto` = lo que esta OC tenía que pagar: este pago y los otros ya pagados sin N° de operación. */
export function conciliarCerrado(p: { folio: string; ruts: string[]; cubierto: number; createdAt: string; ajenas: Set<string>; antes: EnBanco | null }, cargadas: CargadaSecurity[]): Omit<EnBanco, 'at' | 'banco'> | null {
  const ruts = new Set(p.ruts.map(rutPlano).filter(Boolean)), folio = new RegExp(`(^|\\D)0*${p.folio.replace(/\D/g, '')}(\\D|$)`), vistas = new Set(p.antes?.filas.map(f => f.numero).filter(Boolean));
  const suyas = cargadas.filter(c => !p.ajenas.has(c.numero) && (vistas.has(c.numero) || (ruts.has(rutPlano(c.rut)) && folio.test(c.referencia)))), total = (l: { monto: number }[]) => l.reduce((s, c) => s + c.monto, 0);
  const pendientes = suyas.filter(c => c.estado === 'PENDIENTE'), pagadas = suyas.filter(c => c.estado === 'PAGADA' && (vistas.has(c.numero) || c.fecha >= p.createdAt));
  const sobra = total(pendientes), sobro = Math.max(p.antes?.sobro ?? 0, p.antes?.sobra ?? 0, sobra);
  if (!sobro) return null;
  return {
    filas: [...pendientes, ...pagadas].sort((a, b) => a.fecha.localeCompare(b.fecha)).map(({ numero, fecha, monto, estado, creadaPor }) => ({ numero, fecha, monto, estado, creadaPor })),
    falta: 0, sobra, duda: null, sobro, pagadoDeMas: Math.max(p.antes?.pagadoDeMas ?? 0, Math.min(sobro, Math.max(0, total(pagadas) - p.cubierto))),
  };
}
/** Lo que un pago ya cerrado tiene de más en el banco. `esperando` se puede eliminar todavía; `salio` ya se pagó. */
export function deMasEnCerrado(e: EnBanco | null): { esperando: number; salio: number; filas: FilaEnBanco[] } {
  const filas = (e?.filas ?? []).filter(f => f.estado === 'PENDIENTE');
  // Lo visto antes de cerrarlo trae también las que después se pagaron bien: por eso manda lo que sobraba.
  return { esperando: Math.min(e?.sobra ?? 0, filas.reduce((s, f) => s + f.monto, 0)), salio: e?.pagadoDeMas ?? 0, filas };
}

// El mismo banco se llama distinto en Licitank y en la lista de Security. El que no está aquí, o calza con más de uno, no se adivina.
const BANCOS = [/estado/, /santander/, /scotiabank/, /credito e inv|\bbci\b/, /itau/, /\bbice\b/, /security/, /falabella/, /ripley/, /consorcio/, /internacional/, /coopeuch/, /mercado ?pago/, /los heroes/, /^banco (de )?chile|edwards/];
const plano = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
export function opcionDeBanco(banco: string, opciones: string[]): number | null {
  const regla = (t: string) => BANCOS.findIndex(x => x.test(plano(t))), r = regla(banco);
  const iguales = r < 0 ? [] : opciones.flatMap((o, i) => regla(o) === r ? [i] : []);
  return iguales.length === 1 ? iguales[0] : null;
}
/** Código del tipo de cuenta en Security. La Cuenta RUT se carga como Vista. */
export function tipoEnSecurity(tipo: string): '10' | '20' | '40' | null {
  const t = plano(tipo);
  return /corriente/.test(t) ? '20' : /vista|rut/.test(t) ? '40' : /ahorro/.test(t) ? '10' : null;
}

/** Único botón con el que el robot puede seguir. «Pagar» (apoderado) saca la plata; «Enviar a pago» no se sabe si pasa por el jefe. */
export const enviaAAprobacion = (textoBoton: string) => /^enviar a aprobacion$/.test(plano(textoBoton));
