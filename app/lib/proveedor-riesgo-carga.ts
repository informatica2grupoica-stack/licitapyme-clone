// app/lib/proveedor-riesgo-carga.ts
// Baja los registros públicos que usa proveedor-riesgo.ts y los deja en las tablas ref_* (migration-235).
//   concursal  Boletín Concursal, botón oficial «Publicaciones Formato CSV» (~190 MB). Una vez al día; solo ese archivo, sin recorrer el sitio.
//   sii        Nómina de razón social de personas jurídicas (~54 MB comprimida). Solo se baja si el SII publicó una nueva.
// Sin archivos temporales: el Boletín se lee mientras baja y el ZIP del SII se abre en memoria. Se carga en una tabla aparte y se cambia al final de una vez: si algo falla o llega incompleto, sigue la anterior.
// Personas naturales (Ley 21.719): del Boletín se guardan solo las que ya son proveedores.
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createInflateRaw } from 'node:zlib';
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';
import { claseConcursal, PRIMER_RUT_EMPRESA, type CausaConcursal, type ClaseConcursal } from '@/app/lib/proveedor-riesgo-core';

const SII = 'https://www.sii.cl/estadisticas/nominas/PUB_NOMBRES_PJ.zip', SII_ARCHIVO = 'PUB_NOMBRES_PJ.txt';
const BOLETIN = 'https://www.boletinconcursal.cl/boletin/';
const LOTE = 4000, ESPERA_MS = 8 * 60_000;
/** Menos filas que esto es un archivo cortado o cambiado (dic-2026: 3 millones de empresas en el SII). */
const MINIMO = { sii: 2_000_000, concursal: 1_500 };
type Fuente = keyof typeof MINIMO;
export interface ResultadoCarga { fuente: Fuente; filas: number; datosAl: string; sinCambios?: boolean }

/** «31-12-2025» o «31/12/2025» → «2025-12-31»; vacío o raro → null. */
export function fechaIso(f: string | undefined): string | null {
  const m = f?.trim().match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Filas de un CSV con comillas. Los nombres de deudores traen saltos de línea adentro: leer línea por línea perdía 29.000 filas. */
export async function* filasCsv(partes: AsyncIterable<string>): AsyncGenerator<string[]> {
  let dentro = false, campo = '', fila: string[] = [];
  for await (const parte of partes) for (const c of parte) {
    if (c === '"') dentro = !dentro;
    else if (!dentro && c === ',') { fila.push(campo); campo = ''; }
    else if (!dentro && c === '\n') { fila.push(campo.replace(/\r$/, '')); yield fila; fila = []; campo = ''; }
    else campo += c;
  }
  if (campo || fila.length) { fila.push(campo); yield fila; }
}

type CausaRut = CausaConcursal & { rut: number };
const PESO: Record<ClaseConcursal, number> = { LIQUIDACION: 3, REORGANIZACION: 2, OTRO: 1, DEMANDA: 0 };
/** Junta las publicaciones de cada causa. La clase es la más grave: la demanda y la quiebra declarada comparten rol. */
export async function resumirCausas(filas: AsyncIterable<string[]>, guardarPersona: (rut: number) => boolean): Promise<CausaRut[]> {
  const causas = new Map<string, CausaRut>();
  let primera = true;
  for await (const f of filas) {
    if (primera) {
      primera = false;
      if (f.length !== 8 || !/RUT/.test(f[3]) || !/Procedimiento/.test(f[1])) throw new Error('El Boletín Concursal cambió las columnas del archivo.');
      continue;
    }
    const rut = Number(rutPlanoProveedor(f[3]).slice(0, -1)), dia = fechaIso(f[7]);
    if (f.length !== 8 || !rut || !dia || (rut < PRIMER_RUT_EMPRESA && !guardarPersona(rut))) continue;
    const rol = f[0].trim().slice(0, 40), tribunal = f[6].replace(/\s+/g, ' ').trim().slice(0, 160), clave = `${rut}|${rol}|${tribunal}`.toLowerCase();
    const clase = claseConcursal(f[1], f[5]), c = causas.get(clave);
    if (!c) { causas.set(clave, { rut, rol, tribunal, clase, procedimiento: f[1].slice(0, 160), primera: dia, ultima: dia }); continue; }
    if (PESO[clase] > PESO[c.clase]) { c.clase = clase; c.procedimiento = f[1].slice(0, 160); }
    if (dia < c.primera) c.primera = dia;
    if (dia > c.ultima) c.ultima = dia;
  }
  return [...causas.values()];
}

/** Abre UN archivo de un ZIP, descomprimiéndolo por partes (el del SII pesa 214 MB descomprimido). */
export function abrirDeZip(zip: Buffer, nombre: string): Readable {
  const fin = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (fin < 0) throw new Error('El archivo del SII llegó incompleto.');
  for (let p = zip.readUInt32LE(fin + 16); p + 46 <= fin;) {
    const largo = zip.readUInt16LE(p + 28), comprimido = zip.readUInt32LE(p + 20), inicio = zip.readUInt32LE(p + 42);
    if (zip.toString('latin1', p + 46, p + 46 + largo) === nombre) {
      const desde = inicio + 30 + zip.readUInt16LE(inicio + 26) + zip.readUInt16LE(inicio + 28);
      const salida = createInflateRaw();
      salida.end(zip.subarray(desde, desde + comprimido));
      return salida;
    }
    p += 46 + largo + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  throw new Error(`El ZIP del SII no trae ${nombre}.`);
}

async function bajar(url: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ESPERA_MS) });
  if (!r.ok || !r.body) throw new Error(`${new URL(url).host} respondió ${r.status}.`);
  return r;
}

/** Llena `<tabla>_nueva` y la pone en lugar de la actual solo si llegó completa. */
async function reemplazar(fuente: Fuente, tabla: string, columnas: string, lotes: AsyncIterable<unknown[][]>, datosAl: string): Promise<ResultadoCarga> {
  await pool.query(`DROP TABLE IF EXISTS ${tabla}_nueva`);
  await pool.query(`CREATE TABLE ${tabla}_nueva LIKE ${tabla}`);
  try {
    for await (const lote of lotes) await pool.query(`INSERT IGNORE INTO ${tabla}_nueva (${columnas}) VALUES ?`, [lote]);
    const [[{ n }]] = await pool.query(`SELECT COUNT(*) AS n FROM ${tabla}_nueva`) as any;
    const [[antes]] = await pool.query('SELECT filas FROM ref_fuente WHERE fuente = ?', [fuente]) as any;
    const minimo = Math.max(MINIMO[fuente], Math.floor((antes?.filas ?? 0) * 0.7));
    if (Number(n) < minimo) throw new Error(`Llegaron ${n} filas y se esperaban al menos ${minimo}: se mantienen los datos anteriores.`);
    await pool.query(`DROP TABLE IF EXISTS ${tabla}_vieja`);
    await pool.query(`RENAME TABLE ${tabla} TO ${tabla}_vieja, ${tabla}_nueva TO ${tabla}`);
    await pool.query(`REPLACE INTO ref_fuente (fuente, datos_al, filas, cargada_at) VALUES (?, ?, ?, ?)`, [fuente, datosAl, n, ahoraChileSQL()]);
    await pool.query(`DROP TABLE ${tabla}_vieja`);
    return { fuente, filas: Number(n), datosAl };
  } finally { await pool.query(`DROP TABLE IF EXISTS ${tabla}_nueva`); }
}

export async function cargarSii(): Promise<ResultadoCarga> {
  const cab = await fetch(SII, { method: 'HEAD', signal: AbortSignal.timeout(30_000) }), publicado = Date.parse(cab.headers.get('last-modified') ?? '');
  if (!cab.ok || !publicado) throw new Error(`El SII respondió ${cab.status} al consultar la nómina.`);
  const datosAl = ahoraChileSQL(new Date(publicado)).slice(0, 10);
  const [[ya]] = await pool.query(`SELECT filas, DATE_FORMAT(datos_al, '%Y-%m-%d') AS al FROM ref_fuente WHERE fuente = 'sii'`) as any;
  if (ya?.al === datosAl) return { fuente: 'sii', filas: Number(ya.filas), datosAl, sinCambios: true };
  const zip = Buffer.from(await (await bajar(SII)).arrayBuffer());
  async function* lotes() {
    let lote: unknown[][] = [], primera = true;
    for await (const linea of createInterface({ input: abrirDeZip(zip, SII_ARCHIVO) })) {
      const c = linea.split('\t');
      if (primera) {
        primera = false;
        if (c[3]?.trim() !== 'RAZON_SOCIAL' || c[5]?.trim() !== 'FECHA_TG_VIG') throw new Error('El SII cambió las columnas de la nómina.');
        continue;
      }
      if (!Number(c[0])) continue;
      lote.push([Number(c[0]), (c[3] ?? '').trim().slice(0, 200), fechaIso(c[4]), fechaIso(c[5])]);
      if (lote.length >= LOTE) { yield lote; lote = []; }
    }
    if (lote.length) yield lote;
  }
  return reemplazar('sii', 'ref_empresa_sii', 'rut, razon_social, inicio, termino_giro', lotes(), datosAl);
}

export async function cargarConcursal(): Promise<ResultadoCarga> {
  const inicio = await fetch(`${BOLETIN}procedimientos`, { signal: AbortSignal.timeout(30_000) });
  const csrf = (await inicio.text()).match(/name="_csrf" value="([^"]+)"/)?.[1];
  if (!csrf) throw new Error('El Boletín Concursal cambió su página de descarga.');
  const csv = await bajar(`${BOLETIN}getRegistroDiarioPublicacionCsv`, {
    method: 'POST', body: new URLSearchParams({ _csrf: csrf }), headers: { cookie: inicio.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') },
  });
  const [provs] = await pool.query('SELECT DISTINCT rut FROM compras_proveedor WHERE rut IS NOT NULL') as any;
  const nuestros = new Set((provs as { rut: string }[]).map(p => Number(rutPlanoProveedor(p.rut).slice(0, -1))));
  const causas = await resumirCausas(filasCsv(Readable.fromWeb(csv.body as any).setEncoding('utf8')), r => nuestros.has(r));
  async function* lotes() {
    for (let i = 0; i < causas.length; i += LOTE) yield causas.slice(i, i + LOTE).map(c => [c.rut, c.rol, c.tribunal, c.clase, c.procedimiento, c.primera, c.ultima]);
  }
  return reemplazar('concursal', 'ref_concursal', 'rut, rol, tribunal, clase, procedimiento, primera, ultima', lotes(), ahoraChileSQL().slice(0, 10));
}
