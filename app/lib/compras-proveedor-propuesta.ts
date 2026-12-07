// PROVEEDORES POR CREAR EN OBUMA: arma la ficha desde lo que ya está en la cotización (ficha del catálogo, PDF o foto), para que la persona
// la revise antes de crear. No escribe nada.
import pool from '@/app/lib/db';
import { crearChatIA as crearChatIABase } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
import { parseJsonIA } from '@/app/lib/json-ia';
import { descargarYExtraerTexto } from '@/app/lib/document-extraction';
import { ocrImagenConGlmOcr } from '@/app/lib/zai-ocr';
import { ocrImagenLocalTesseract } from '@/app/lib/tesseract-ocr';
import { empresasPropias } from '@/app/lib/auditor-compras-datos';
import { rutPlanoProveedor } from '@/app/lib/compras-proveedores-validar';
import { proveedorPorRut, proveedoresObumaCompleto } from '@/app/lib/obuma';
import { CAMPOS_VACIOS, verificarCampos, proveedoresParecidos, rutConDigitoValido, type CamposProveedor, type Propios } from '@/app/lib/compras-proveedor-propuesta-core';

const crearChatIA = conModuloIA('compras', crearChatIABase);

export interface PropuestaProveedor {
  campos: CamposProveedor;
  /** De dónde salió cada dato lleno. */
  origen: Partial<Record<keyof CamposProveedor, 'ficha' | 'cotizacion'>>;
  documento: { url: string; nombre: string } | null;
  aviso: string | null;
  /** Ya está en Obuma con ese RUT. */
  existente: { rut: string; razonSocial: string } | null;
  parecidos: Array<{ rut: string; razonSocial: string }>;
}

const SISTEMA = `Lees una COTIZACIÓN que un proveedor nos envió y extraes los datos de QUIEN LA EMITE (el proveedor), nunca los del cliente que la recibe.
Campos: rut, razonSocial, giro, direccion, comuna, contacto (nombre de la persona que atiende o firma por el proveedor), telefono, email, banco, tipoCuenta, nroCuenta (datos para pagarle por transferencia).
Copia cada dato tal como está escrito. Si no está o dudas de a quién pertenece, usa null: NUNCA inventes ni deduzcas. Responde SOLO JSON con esos campos.`;

async function textoDeArchivo(url: string, nombre: string): Promise<string> {
  if (/\.(jpe?g|png|webp)(\?|$)/i.test(url)) {
    const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) return '';
    const buffer = Buffer.from(await r.arrayBuffer());
    const t = await ocrImagenConGlmOcr(buffer, /\.png/i.test(url) ? 'image/png' : 'image/jpeg').catch(() => '');
    return t.trim().length >= 20 ? t : await ocrImagenLocalTesseract(buffer).catch(() => '');
  }
  return (await descargarYExtraerTexto(url, nombre).catch(() => null))?.texto ?? '';
}

async function propios(): Promise<Propios> {
  const e = await empresasPropias();
  const [u] = await pool.query(`SELECT nombre, email FROM usuarios`).catch(() => [[]]) as any;
  return { ruts: e.ruts, nombres: [...e.nombres, ...(u as any[]).map(x => String(x.nombre || '')).filter(n => n.includes(' '))], correos: (u as any[]).map(x => String(x.email || '')).filter(Boolean) };
}

let catalogo: { en: number; datos: Array<{ rut: string; razonSocial: string }> } | null = null;
async function proveedoresDeObuma() {
  if (!catalogo || Date.now() - catalogo.en > 5 * 60_000) {
    const todos = await proveedoresObumaCompleto();
    catalogo = { en: Date.now(), datos: todos.map(p => ({ rut: String(p.proveedor_rut || ''), razonSocial: String(p.proveedor_razon_social || '') })).filter(p => p.razonSocial) };
  }
  return catalogo.datos;
}

export async function proponerProveedor(negocioId: number, proveedorNombre: string, proveedorRut: string | null): Promise<PropuestaProveedor> {
  const [cots] = await pool.query(
    `SELECT proveedor_id, proveedor_rut, texto_documento, descripcion_libre, archivo_url, archivo_nombre FROM compras_cotizacion
      WHERE negocio_id = ? AND (proveedor_nombre = ? OR (? IS NOT NULL AND proveedor_rut = ?))
      ORDER BY (archivo_url LIKE '%.pdf%') DESC, created_at DESC`,
    [negocioId, proveedorNombre, proveedorRut, proveedorRut],
  ) as any;
  const lista = cots as any[];
  const conArchivo = lista.find(c => c.archivo_url);
  const fichaId = lista.find(c => c.proveedor_id)?.proveedor_id ?? null;
  const [[ficha]] = fichaId ? await pool.query(
    `SELECT rut, nombre_empresa, giro, direccion, comuna, contacto_nombre, telefono, correo FROM compras_proveedor WHERE id = ?`, [fichaId]) as any : [[null]];

  let texto = lista.map(c => c.texto_documento).find(t => String(t || '').trim().length >= 50) ?? '';
  if (!texto && conArchivo) texto = await textoDeArchivo(conArchivo.archivo_url, conArchivo.archivo_nombre || 'cotizacion');
  if (!texto) texto = lista.map(c => c.descripcion_libre || '').join('\n');

  let leidos = { ...CAMPOS_VACIOS };
  let aviso: string | null = null;
  if (texto.trim().length < 30) aviso = 'No pude leer la cotización: completa los datos mirando el documento.';
  else {
    const mios = await propios();
    try {
      const nuestros = (await empresasPropias()).nombres.join(', ');
      const r: any = await crearChatIA({
        messages: [
          { role: 'system', content: SISTEMA },
          { role: 'user', content: `EL CLIENTE QUE RECIBE LA COTIZACIÓN (sus datos NO se extraen): ${nuestros}\n\nCOTIZACIÓN:\n${texto.slice(0, 12_000)}` },
        ],
        temperature: 0, stream: false, max_tokens: 600, response_format: { type: 'json_object' },
      }, { timeoutMs: 45_000, modeloPreferido: 'glm-4.7', soloGlm: true });
      leidos = verificarCampos(parseJsonIA(String(r.choices?.[0]?.message?.content ?? '')) || {}, texto, mios);
    } catch (e) {
      console.error('[compras-proveedor-propuesta] la IA no respondió:', String(e).slice(0, 200));
      aviso = 'La IA no respondió: completa los datos mirando el documento.';
    }
  }

  // Una proforma trae el RUT del comprador: un RUT de nuestras empresas guardado como del proveedor no se propone.
  const nuestrosRuts = new Set((await empresasPropias()).ruts.map(rutPlanoProveedor));
  const guardado = [proveedorRut, ...lista.map(c => c.proveedor_rut), ficha?.rut].filter(Boolean).map(String);
  const rutGuardado = guardado.find(r => !nuestrosRuts.has(rutPlanoProveedor(r))) || '';
  if (!rutGuardado && guardado.length) aviso = [aviso, 'El RUT guardado es de tu propia empresa: escribe el del proveedor.'].filter(Boolean).join(' ');
  const deFicha: Partial<CamposProveedor> = {
    rut: rutGuardado,
    giro: ficha?.giro || '', direccion: ficha?.direccion || '', comuna: ficha?.comuna || '', contacto: ficha?.contacto_nombre || '', telefono: ficha?.telefono || '', email: ficha?.correo || '',
  };
  const campos = { ...CAMPOS_VACIOS };
  const origen: PropuestaProveedor['origen'] = {};
  for (const k of Object.keys(campos) as (keyof CamposProveedor)[]) {
    if (deFicha[k]) { campos[k] = String(deFicha[k]); origen[k] = 'ficha'; }
    else if (leidos[k]) { campos[k] = leidos[k]; origen[k] = 'cotizacion'; }
  }
  if (!aviso && !Object.entries(origen).some(([k, v]) => v === 'cotizacion' && k !== 'razonSocial')) aviso = 'En la cotización no aparecen datos del proveedor (RUT, correo, teléfono): búscalos y escríbelos.';
  if (!campos.razonSocial) campos.razonSocial = proveedorNombre.replace(/^\(por completar\)\s*/i, '');

  const [porRut, todos] = await Promise.all([
    rutConDigitoValido(campos.rut) ? proveedorPorRut(campos.rut).catch(() => null) : null,
    proveedoresDeObuma().catch(() => { aviso = [aviso, 'No pude leer la lista de proveedores de Obuma para buscar parecidos.'].filter(Boolean).join(' '); return []; }),
  ]);
  return {
    campos, origen, aviso,
    documento: conArchivo ? { url: conArchivo.archivo_url, nombre: conArchivo.archivo_nombre || 'Cotización' } : null,
    existente: porRut ? { rut: campos.rut, razonSocial: porRut.proveedor_razon_social } : null,
    parecidos: porRut ? [] : proveedoresParecidos(campos.razonSocial, todos),
  };
}
