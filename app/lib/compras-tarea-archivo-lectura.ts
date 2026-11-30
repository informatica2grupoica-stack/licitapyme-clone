// app/lib/compras-tarea-archivo-lectura.ts
// Lee, SIN IA, los datos básicos de la boleta de fiel cumplimiento o del contrato que se sube en una tarea de Compras
// (fecha, monto, vencimiento). Solo funciones puras: el PDF se pasa a texto en compras-tarea-archivo.ts.
// Lo que no se puede leer queda en null; no se adivina (una foto o un escaneo no trae texto).

export type TipoDocTarea = 'boleta' | 'contrato';
export interface LecturaDocTarea {
  /** Fecha del documento (emisión de la boleta / firma del contrato), AAAA-MM-DD. */
  fecha: string | null;
  /** Solo boleta: hasta cuándo vale, AAAA-MM-DD. */
  vencimiento: string | null;
  /** Solo boleta: monto en pesos. */
  monto: number | null;
}

const MES_NUM: Record<string, number> = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const FECHA = String.raw`(\d{1,2})\s*(?:de\s+)?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s*(?:de|del)?\s*(\d{4})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})`;

const pad = (n: number | string) => String(n).padStart(2, '0');
function aIso(d: number, m: number, a: number): string | null {
  if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31) || a < 2000 || a > 2100) return null;
  const f = new Date(Date.UTC(a, m - 1, d));
  return f.getUTCMonth() === m - 1 && f.getUTCDate() === d ? `${a}-${pad(m)}-${pad(d)}` : null;
}
const mesNumero = (nombre: string): number => MES_NUM[nombre.toLowerCase()] ?? 0;
function fechaDeMatch(m: RegExpExecArray, desde: number): string | null {
  return m[desde] ? aIso(Number(m[desde]), mesNumero(m[desde + 1]), Number(m[desde + 2])) : aIso(Number(m[desde + 3]), Number(m[desde + 4]), Number(m[desde + 5]));
}

/** Todas las fechas del texto, en orden de aparición. */
export function fechasDelTexto(texto: string): { iso: string; pos: number }[] {
  const re = new RegExp(FECHA, 'gi');
  const out: { iso: string; pos: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) { const iso = fechaDeMatch(m, 1); if (iso) out.push({ iso, pos: m.index }); }
  return out;
}

/** Primera fecha que aparece justo después de alguna de las etiquetas (hasta 60 letras de distancia). */
function fechaTrasEtiqueta(texto: string, etiquetas: string): string | null {
  const re = new RegExp(String.raw`(?:${etiquetas})[^\d\n]{0,60}?(?:${FECHA})`, 'i');
  const m = re.exec(texto);
  if (!m) return null;
  // Los grupos de FECHA arrancan en el 1 porque la etiqueta no captura.
  return fechaDeMatch(m, 1);
}

/** Monto en pesos que aparece tras la palabra «monto/valor/suma/por» o con el signo $ (el primero razonable). */
function montoDelTexto(texto: string): number | null {
  const re = /(?:monto|valor|suma|importe|por\s+la\s+cantidad\s+de)[^\d$\n]{0,40}\$?\s*([\d]{1,3}(?:\.\d{3})+)(?!\d)/i;
  const m = re.exec(texto) || /\$\s*([\d]{1,3}(?:\.\d{3})+)(?!\d)/.exec(texto);
  if (!m) return null;
  const n = Number(m[1].replace(/\./g, ''));
  return n >= 1000 ? n : null;
}

export function leerTextoDocTarea(texto: string, tipo: TipoDocTarea): LecturaDocTarea {
  const t = (texto || '').replace(/[ \t]+/g, ' ');
  if (tipo === 'boleta') {
    const emision = fechaTrasEtiqueta(t, 'fecha\\s+de\\s+emisi[óo]n|emitid[ao]\\s+el|fecha\\s+emisi[óo]n|fecha\\s+de\\s+expedici[óo]n');
    const vence = fechaTrasEtiqueta(t, 'fecha\\s+de\\s+vencimiento|vencimiento|v[áa]lid[ao]\\s+hasta|vigente\\s+hasta|vigencia\\s+hasta|hasta\\s+el');
    const todas = fechasDelTexto(t).map(f => f.iso);
    return { fecha: emision ?? todas[0] ?? null, vencimiento: vence, monto: montoDelTexto(t) };
  }
  // Contrato: la fecha de firma suele ir en el encabezado («En Hualpén, a 10 de noviembre de 2026») o tras «fecha».
  const firma = fechaTrasEtiqueta(t, 'fecha\\s+de\\s+(?:firma|suscripci[óo]n|celebraci[óo]n)|en\\s+[a-záéíóúñ ]{3,30},?\\s+a|fecha');
  const todas = fechasDelTexto(t).map(f => f.iso);
  return { fecha: firma ?? todas[0] ?? null, vencimiento: null, monto: null };
}

/** Resumen de una línea para la nota de cierre y el registro de la tarea. */
export function resumenLectura(l: LecturaDocTarea): string {
  const dd = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
  const p: string[] = [];
  if (l.fecha) p.push(`fecha ${dd(l.fecha)}`);
  if (l.vencimiento) p.push(`vence ${dd(l.vencimiento)}`);
  if (l.monto) p.push(`monto $${l.monto.toLocaleString('es-CL')}`);
  return p.join(' · ');
}
