// app/lib/anexos-claude-api.ts
// «Generar con Claude»: los anexos se hacen en el servidor con la API de Anthropic (ANTHROPIC_API_KEY), usando las
// herramientas de anexos-claude-mcp.ts. Corre en segundo plano (migration-228).
// Multiempresa: la llave es una sola y es de Grupo ICA; para otro cliente hay que darle la suya.
import Anthropic from '@anthropic-ai/sdk';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { retirarBorrador, type Sellos } from '@/app/lib/anexos-claude';
import { herramientasPdf } from '@/app/lib/anexos-claude-pdf';
import { herramientasDe, negocioListo, type UsuarioConector } from '@/app/lib/anexos-claude-mcp';
import { INSTRUCCIONES } from '@/app/lib/anexos-claude-core';
import { AvisoMcp } from '@/app/lib/mcp-protocolo';
import { conUsuarioIA, registrarUsoIA } from '@/app/lib/ia-uso';

const MODELO = process.env.ANEXOS_API_MODELO || 'claude-sonnet-5-5';
const TOPE_USD = Number(process.env.ANEXOS_API_TOPE_USD) || 3;
const MAX_VUELTAS = 60;
// Solo lo necesario para llenar anexos: sin guardar ni borrar reglas (no hay una persona que las confirme).
const HERRAMIENTAS = new Set(['estado_negocio', 'costeo_negocio', 'auditor_negocio', 'listar_anexos', 'listar_empresas',
  'leer_documento_empresa', 'ver_anexo', 'leer_bases', 'guardar_borrador']);
/** US$ por millón de tokens: entrada, salida, lectura y escritura de caché. Un modelo que no esté acá se cobra como Opus. */
const PRECIOS: Record<string, { entrada: number; salida: number; lectura: number; escritura: number }> = {
  'claude-sonnet-5-5': { entrada: 2, salida: 10, lectura: 0.1, escritura: 2.5 },
  'claude-opus-5-5': { entrada: 4, salida: 20, lectura: 0.2, escritura: 5 },
};
const PRECIO = PRECIOS[MODELO] ?? PRECIOS['claude-opus-5-5'];

const SIN_CONVERSACION = `

ESTA VEZ TRABAJAS SOLO, sin conversación: nadie puede contestarte. No preguntes. Guarda todos los anexos que correspondan; lo que falte queda en blanco y lo listas al final. Fuente «persona» solo para lo que diga la nota de quien pide, la pauta o una regla aprendida. "aprendido" va vacío.
PAUTA: si viene, la revisó una persona y manda sobre lo que encuentres en otra parte. El plazo y la garantía se copian de ahí tal cual, con fuente «persona» y su renglón en "cita"; la marca y el modelo, igual, solo donde la casilla quedó vacía. Si un anexo ya trae otro plazo o garantía, corrígelo con "correcciones". Un producto que no se oferta no lleva datos. Lo que figura «SIN DEFINIR» o «sin resolver» queda en blanco y lo nombras en el informe.
ANEXOS EN PDF: listar_anexos solo muestra Word y Excel. Revisa SIEMPRE además listar_pdf: si los formatos vienen en PDF, llénalos con ver_pdf y guardar_pdf.
- Primero guardar=false, mira cómo quedó y corrige las posiciones; recién después guardar=true, una vez por documento.
- El texto va dentro de la casilla o sobre su raya, sin tapar lo impreso. Lo que no esté en la ficha, el costeo, las bases, la nota, la pauta o una regla queda en blanco.
- Los precios salen solo del costeo y respetan lo que pida el formulario (neto o con IVA incluido). Si el total supera el presupuesto de las bases, dilo en el informe.
- Fecha: la «fecha_hoy» de la ficha. Firma solo donde hay lugar para firmar; timbre SOLO si el formulario lo pide por escrito («timbre»): una casilla de «firma» a secas no lo pide.
- Formas de pago: la cuenta de la empresa viene en «cuenta». Marca el banco y el tipo, y donde va el número escribe {{banco_numero}} (LICITANK pone el número; nunca escribas uno tú).
Tu último mensaje es el informe que se lee en la pantalla: corto, en texto plano (sin Markdown ni enlaces): anexos guardados, lo que decidiste, lo que quedó en blanco y lo que hay que revisar.`;

export const hayLlave = () => !!process.env.ANTHROPIC_API_KEY;

export interface Generacion { estado: 'EN_CURSO' | 'HECHO' | 'ERROR'; resumen: string | null; costoUsd: number; pidio: string | null }

/** La última corrida del negocio. null también si falta la migration-228. Una corrida cortada por un reinicio se ve como error. */
export async function ultimaGeneracion(clienteId: number, negocioId: number): Promise<Generacion | null> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT g.estado, g.resumen, g.costo_usd, u.nombre AS pidio, g.actualizado_en < NOW() - INTERVAL 15 MINUTE AS cortada
         FROM claude_generacion g LEFT JOIN usuarios u ON u.id = g.usuario_id
        WHERE g.cliente_id = ? AND g.negocio_id = ? ORDER BY g.id DESC LIMIT 1`,
      [clienteId, negocioId],
    );
    const r = rows[0];
    if (!r) return null;
    const cortada = r.estado === 'EN_CURSO' && !!r.cortada;
    return {
      estado: cortada ? 'ERROR' : r.estado, resumen: cortada ? 'Se interrumpió a medias. Revisa los borradores y vuelve a generar.' : r.resumen,
      costoUsd: Number(r.costo_usd), pidio: r.pidio,
    };
  } catch (e) {
    if ((e as { code?: string }).code === 'ER_NO_SUCH_TABLE') return null;
    throw e;
  }
}

/** Crea la corrida. null si ese negocio ya tiene una andando (una sola a la vez: cada una cuesta plata). */
export async function crearGeneracion(clienteId: number, negocioId: number, usuarioId: number): Promise<number | null> {
  const [r] = await pool.query<ResultSetHeader>(
    `INSERT INTO claude_generacion (cliente_id, negocio_id, usuario_id)
     SELECT ?, ?, ? FROM DUAL WHERE NOT EXISTS (
       SELECT 1 FROM claude_generacion WHERE cliente_id = ? AND negocio_id = ? AND estado = 'EN_CURSO' AND actualizado_en >= NOW() - INTERVAL 15 MINUTE)`,
    [clienteId, negocioId, usuarioId, clienteId, negocioId],
  );
  return r.affectedRows ? r.insertId : null;
}

const costoDe = (u: Anthropic.Beta.BetaUsage) => (
  u.input_tokens * PRECIO.entrada + u.output_tokens * PRECIO.salida
  + (u.cache_read_input_tokens ?? 0) * PRECIO.lectura + (u.cache_creation_input_tokens ?? 0) * PRECIO.escritura
) / 1_000_000;

/** Lo que se ve en la tarjeta mientras trabaja. */
const PASOS: Record<string, string> = {
  estado_negocio: 'Revisando el estado del negocio', costeo_negocio: 'Revisando el costeo', auditor_negocio: 'Revisando el Auditor',
  listar_anexos: 'Buscando los anexos', listar_pdf: 'Buscando los anexos en PDF', listar_empresas: 'Leyendo la ficha de la empresa',
  leer_documento_empresa: 'Leyendo documentos de la empresa', leer_bases: 'Leyendo las bases', ver_anexo: 'Leyendo un anexo',
  ver_pdf: 'Mirando las hojas de un PDF', guardar_borrador: 'Llenando y guardando un anexo',
};

export interface Pedido { id: number; codigo: string; sellos: Sellos; nota: string; /** La pauta que revisó quien los pide (anexos-pauta-core.ts). */ pauta?: string }

const comoFirmar = ({ firma, timbre }: Sellos) => (firma ? (timbre ? 'CON firma y timbre' : 'CON firma y SIN timbre') : timbre ? 'SIN firma y CON timbre' : 'SIN firma ni timbre');

/** El bucle: Claude pide herramientas, LICITANK las ejecuta, hasta que entrega el informe. No lanza: el error queda en la fila. */
export async function generarAnexos(usuario: UsuarioConector, p: Pedido, client: Anthropic = new Anthropic()): Promise<void> {
  let costo = 0;
  let guardados = 0;
  const firmar = !!p.sellos.firma || p.sellos.timbre;
  const borradorDe = new Map<string, string>(); // anexo → su último borrador de esta corrida
  const pasos = ['Empezando'];
  /** Mientras corre, `resumen` lleva los pasos; al cerrar lo reemplaza el informe. */
  const anotar = async (nombre: string, args: Record<string, unknown>) => {
    const paso = nombre === 'guardar_pdf' ? (args.guardar === true ? 'Guardando un borrador PDF' : 'Llenando un PDF y revisando cómo queda') : PASOS[nombre];
    if (!paso || paso === pasos[pasos.length - 1]) return;
    pasos.push(paso);
    await pool.query('UPDATE claude_generacion SET resumen = ?, actualizado_en = NOW() WHERE id = ? AND cliente_id = ?',
      [pasos.join('\n').slice(-4000), p.id, usuario.clienteId]);
  };
  const cerrar = (estado: 'HECHO' | 'ERROR', resumen: string) => pool.query(
    'UPDATE claude_generacion SET estado = ?, resumen = ?, costo_usd = ? WHERE id = ? AND cliente_id = ?',
    [estado, resumen.replace(/\*\*/g, '').slice(0, 8000), costo, p.id, usuario.clienteId],
  );
  try {
    const herramientas = herramientasDe(usuario, p.sellos).filter(h => HERRAMIENTAS.has(h.name));
    const pdf = herramientasPdf(usuario, async () => ({ ...await negocioListo(usuario, p.codigo), sellos: p.sellos }), firmar);
    const todas = [...herramientas, ...pdf];
    const tools = todas.map(h => ({ name: h.name, description: h.description, input_schema: h.inputSchema as Anthropic.Beta.BetaTool.InputSchema }));
    const messages: Anthropic.Beta.BetaMessageParam[] = [{
      role: 'user',
      content: `Crea los anexos de la licitación ${p.codigo}, ${comoFirmar(p.sellos)}.${p.nota ? `\nNota de quien los pide: ${p.nota}` : ''}${p.pauta ? `\n\n${p.pauta}` : ''}`,
    }];

    for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
      const t0 = Date.now();
      const respuesta = await client.beta.messages.stream({
        model: MODELO, max_tokens: 32_000, system: INSTRUCCIONES + SIN_CONVERSACION, tools, messages,
        cache_control: { type: 'ephemeral' }, output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      }).finalMessage();
      const u = respuesta.usage, costoVuelta = costoDe(u);
      costo += costoVuelta;
      await conUsuarioIA({ usuarioId: usuario.id, licitacion: p.codigo }, async () => registrarUsoIA({
        modelo: MODELO, respaldo: false, tokensIn: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        tokensOut: u.output_tokens, costoUSD: costoVuelta, ms: Date.now() - t0, etiqueta: 'anexos.claude' }));
      // Sin tocar los bloques (incluido el razonamiento): la API exige devolverlos tal cual.
      messages.push({ role: 'assistant', content: respuesta.content });

      const informe = respuesta.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
      if (respuesta.stop_reason === 'pause_turn') continue;
      if (respuesta.stop_reason !== 'tool_use') {
        const bien = respuesta.stop_reason === 'end_turn' && guardados > 0;
        await cerrar(bien ? 'HECHO' : 'ERROR', informe || 'Claude terminó sin guardar anexos.');
        return;
      }
      if (costo >= TOPE_USD) {
        await cerrar('ERROR', `Se detuvo al llegar al tope de US$ ${TOPE_USD} con ${guardados} borrador(es) guardado(s). Revísalos.`);
        return;
      }

      const resultados: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      // En serie: el motor es pesado y el pool de la base, chico.
      for (const b of respuesta.content) {
        if (b.type !== 'tool_use') continue;
        const h = todas.find(x => x.name === b.name);
        // El negocio y la firma los fija quien apretó el botón, no el modelo.
        const args: Record<string, unknown> = { ...(b.input as Record<string, unknown>), codigo: p.codigo };
        if (b.name === 'guardar_borrador') Object.assign(args, { firmar, aprendido: [] });
        try {
          if (!h) throw new AvisoMcp('Herramienta desconocida');
          await anotar(b.name, args);
          const content = await h.ejecutar(args);
          resultados.push({ type: 'tool_result', tool_use_id: b.id, content });
          if (b.name === 'guardar_pdf' && args.guardar === true) guardados++;
          if (b.name === 'guardar_borrador') {
            // Si Claude corrige y vuelve a guardar el mismo anexo, queda solo la última versión.
            const anexo = String(args.documento_id), anterior = borradorDe.get(anexo);
            borradorDe.set(anexo, JSON.parse(content as string).borrador.url);
            if (anterior) await retirarBorrador(p.codigo, anterior).catch(e => console.warn('[anexos-api] borrador repetido:', String(e)));
            else guardados++;
          }
        } catch (e) {
          if (!(e instanceof AvisoMcp)) console.error('[anexos-api]', b.name, String(e));
          resultados.push({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: e instanceof AvisoMcp ? e.message : 'No se pudo completar la acción en LICITANK.' });
        }
      }
      messages.push({ role: 'user', content: resultados });
      await pool.query('UPDATE claude_generacion SET costo_usd = ?, actualizado_en = NOW() WHERE id = ? AND cliente_id = ?', [costo, p.id, usuario.clienteId]);
    }
    await cerrar('ERROR', `Se detuvo después de ${MAX_VUELTAS} pasos con ${guardados} borrador(es) guardado(s).`);
  } catch (e) {
    console.error('[anexos-api]', p.codigo, String(e));
    const motivo = e instanceof Anthropic.AuthenticationError ? 'La llave de la API no es válida.'
      : e instanceof Anthropic.RateLimitError ? 'La API está al límite de uso. Intenta en unos minutos.'
      : e instanceof Anthropic.APIError && /credit balance/i.test(e.message) ? 'No queda saldo en la cuenta de la API.'
      : 'No se pudo generar. Intenta de nuevo.';
    await cerrar('ERROR', motivo).catch(err => console.error('[anexos-api]', String(err)));
  }
}
