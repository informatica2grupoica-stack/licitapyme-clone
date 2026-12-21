// app/lib/anexos-claude-mcp.ts
// Herramientas que ve Claude a través del conector. Todo se filtra por la persona dueña de la clave.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { permisosDeUsuario, permisosCrudosDeUsuario, usuarioPuedeVerLicitacion, perfilesVisibles } from '@/app/lib/api-auth';
import { yaCongelado } from '@/app/lib/congelamiento';
import { registrarActividad } from '@/app/lib/actividad';
import { AvisoMcp, type Herramienta } from '@/app/lib/mcp-protocolo';
import { anexosDeLicitacion, verAnexo, guardarBorrador, textoBasesCompleto, type NegocioAnexo } from '@/app/lib/anexos-claude';
import { paqueteDeNegocio, PaqueteNoDisponible } from '@/app/lib/postulacion-paquete';
import type { Propuesta } from '@/app/lib/anexos-claude-core';
import type { Correccion } from '@/app/lib/anexos-claude-corregir';
import { reglasPara, guardarReglas, olvidarRegla } from '@/app/lib/claude-notas';
import { pedidosPendientes, resolverPedido } from '@/app/lib/claude-pedidos';
import type { UsuarioConector } from '@/app/lib/claude-conexion';
import { documentosDeEmpresa, textoDeDocumento, empresasParaClaude } from '@/app/lib/claude-empresa';
import { candadoDelNegocio, migracionAplicada, armarPrePostulacionCompartida } from '@/app/lib/auditor-prepostulacion';
import { armarEstado } from '@/app/lib/anexos-claude-estado-core';
import { resumenCosteo } from '@/app/lib/anexos-claude-costeo-core';
import { resumenAuditor } from '@/app/lib/anexos-claude-auditor-core';
import { armarHistorial, armarDetalleResultado, type NegocioHistorial, type AdjuntosPorCodigo } from '@/app/lib/anexos-claude-historial-core';
import { enriquecer, respuestaDesdeCache } from '@/app/lib/adjudicacion';
import { MARGEN_VENTA_DEFECTO, type EstadoCosteoEditor } from '@/app/lib/costeo-editor';

const TROZO_BASES = 80_000;
/** Un texto largo, en trozos: Claude pide el siguiente con "sigue_desde". */
const trozo = (texto: string, desde: unknown) => {
  const i = Math.max(0, Number(desde) || 0);
  return { largo_total: texto.length, sigue_desde: i + TROZO_BASES < texto.length ? i + TROZO_BASES : null, texto: texto.slice(i, i + TROZO_BASES) };
};
const ETAPAS_EN_PREPARACION = ['ASIGNADO', 'EN_PROCESO', 'ANEXOS', 'ANEXO_LISTO', 'VISADO'];

async function negocioDe(u: UsuarioConector, codigo: unknown) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT n.id, n.licitacion_codigo, n.licitacion_nombre, n.empresa_id, n.estado_pipeline, e.razon_social
       FROM negocios n LEFT JOIN empresas e ON e.id = n.empresa_id
      WHERE n.licitacion_codigo = ? AND n.cliente_id = ? AND n.activo = TRUE LIMIT 1`,
    [String(codigo ?? '').trim(), u.clienteId],
  );
  const n = rows[0];
  if (!n || !(await usuarioPuedeVerLicitacion(u, n.licitacion_codigo))) throw new AvisoMcp('No encontré esa licitación entre tus negocios.');
  return n;
}

export async function negocioListo(u: UsuarioConector, codigo: unknown): Promise<NegocioAnexo> {
  const n = await negocioDe(u, codigo);
  if (!n.empresa_id) throw new AvisoMcp('Falta elegir en LICITANK la empresa que postula a esta licitación.');
  return { id: n.id, clienteId: u.clienteId, codigo: n.licitacion_codigo, empresaId: n.empresa_id, estadoPipeline: n.estado_pipeline };
}

/** Mismos permisos que la pestaña Costeo: administrar o trabajarlo ('completo'), o solo mirarlo ('lectura', sin costo real). */
async function accesoCosteo(u: UsuarioConector): Promise<'completo' | 'lectura' | null> {
  if (u.rol === 'admin') return 'completo';
  const p = await permisosCrudosDeUsuario(u.id);
  if (p.costeo_editor) return 'completo';
  return p.compras_ver || p.compras_todo || p.compras || p.compras_auditor || p.costeo_ver ? 'lectura' : null;
}
/** Mismos permisos que las rutas del Auditor: administrador, «Auditor Técnico» o «Auditor de Compra». */
async function accesoAuditor(u: UsuarioConector): Promise<boolean> {
  if (u.rol === 'admin') return true;
  const p = await permisosCrudosDeUsuario(u.id);
  return !!(p.auditor_compra || p.auditor_tecnico);
}

const texto = (descripcion: string) => ({ type: 'string', description: descripcion });
const CODIGO = texto('Código de la licitación, p. ej. 2981-334-LE26');
const DOCUMENTO = texto('documento_id que entrega listar_anexos');
const REGLA = {
  type: 'object', required: ['regla', 'solo_esta_empresa'],
  properties: {
    regla: texto('Una frase que sirva para otras licitaciones, sin precios ni datos de esta oferta'),
    solo_esta_empresa: { type: 'boolean', description: 'true si es un dato de la empresa que postula; false si es cómo se llena cualquier anexo' },
  },
};

/** Los pedidos del equipo los aprueba un administrador: a los demás ni se les muestran. */
function herramientasDePedidos(u: UsuarioConector): Herramienta[] {
  if (u.rol !== 'admin') return [];
  return [
    {
      name: 'listar_pedidos_anexos', title: 'Pedidos de anexos pendientes',
      description: 'Anexos que el equipo pidió en LICITANK y esperan aprobación, primero los que cierran antes: quién lo pidió, la empresa que postula, si van firmados y su nota.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      ejecutar: async () => JSON.stringify(await pedidosPendientes(u.clienteId)),
    },
    {
      name: 'resolver_pedido_anexos', title: 'Cerrar un pedido de anexos',
      description: 'Marca un pedido como hecho (con sus borradores ya guardados) o rechazado. Solo lo que la persona aprobó o rechazó. Quien lo pidió ve el resumen en LICITANK.',
      inputSchema: {
        type: 'object',
        properties: {
          pedido_id: { type: 'integer', description: 'pedido_id de listar_pedidos_anexos' },
          resultado: { type: 'string', enum: ['hecho', 'rechazado'] },
          resumen: texto('Para quien lo pidió: qué quedó en blanco y qué revisar, o por qué se rechazó'),
        },
        required: ['pedido_id', 'resultado', 'resumen'],
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      ejecutar: async ({ pedido_id, resultado, resumen }) => {
        if (resultado !== 'hecho' && resultado !== 'rechazado') throw new AvisoMcp('El resultado es "hecho" o "rechazado".');
        const ok = await resolverPedido(u.clienteId, Number(pedido_id) || 0, resultado === 'hecho', String(resumen ?? ''), u.id);
        if (!ok) throw new AvisoMcp('No encontré ese pedido pendiente.');
        return JSON.stringify({ cerrado: true });
      },
    },
  ];
}

export function herramientasDe(u: UsuarioConector): Herramienta[] {
  return [
    ...herramientasDePedidos(u),
    {
      name: 'listar_licitaciones', title: 'Listar licitaciones',
      description: 'Licitaciones en preparación (antes de postular) que puedes ver, primero las que cierran antes. Se puede buscar por código, nombre u organismo.',
      inputSchema: { type: 'object', properties: { buscar: texto('Opcional') } },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ buscar }) => {
        const todas = u.rol === 'admin' || (!!(await permisosDeUsuario(u.id, u.rol)).ver_otros_negocios && !(await perfilesVisibles(u.id, u.rol)));
        const q = `%${String(buscar ?? '').trim()}%`;
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT licitacion_codigo AS codigo, licitacion_nombre AS nombre, licitacion_organismo AS organismo,
                  licitacion_cierre AS cierre, estado_pipeline AS etapa
             FROM negocios
            WHERE cliente_id = ? AND activo = TRUE AND estado_pipeline IN (?) ${todas ? '' : 'AND asignado_a = ?'}
              AND (licitacion_codigo LIKE ? OR licitacion_nombre LIKE ? OR licitacion_organismo LIKE ?)
            ORDER BY licitacion_cierre < NOW(), licitacion_cierre ASC LIMIT 30`,
          [u.clienteId, ETAPAS_EN_PREPARACION, ...(todas ? [] : [u.id]), q, q, q],
        );
        return JSON.stringify(rows);
      },
    },
    {
      name: 'estado_negocio', title: 'Estado del negocio',
      description: 'En qué etapa está una licitación en LICITANK (en preparación, postulada, con resultado o descartada), si ya se postuló, la fecha de cierre y las horas que quedan, el encargado, la empresa que postula, si todavía se pueden crear anexos y qué falta. Llámala ANTES de decir que algo "ya no se puede postular" o de empezar a preparar una oferta.',
      inputSchema: { type: 'object', properties: { codigo: CODIGO }, required: ['codigo'] },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo }) => {
        const n0 = await negocioDe(u, codigo);
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT n.licitacion_cierre, n.licitacion_estado, n.postulada_en, us.nombre AS encargado
             FROM negocios n LEFT JOIN usuarios us ON us.id = n.asignado_a
            WHERE n.id = ? AND n.cliente_id = ?`,
          [n0.id, u.clienteId],
        );
        const r = rows[0] ?? {};
        const candado = await candadoDelNegocio(n0.id, n0.licitacion_codigo);
        return JSON.stringify({
          licitacion: n0.licitacion_nombre, codigo: n0.licitacion_codigo,
          ...armarEstado({
            etapa: n0.estado_pipeline, cierre: r.licitacion_cierre ? new Date(r.licitacion_cierre) : null,
            postuladaEn: r.postulada_en ? new Date(r.postulada_en) : null, ahora: new Date(),
            encargado: r.encargado ?? null, empresaQuePostula: n0.razon_social ?? null, estadoMercadoPublico: r.licitacion_estado ?? null,
            congelado: await yaCongelado(n0.id, u.rol),
            causalesPrePostulacion: candado ? candado.causales.map(c => c.descripcion) : null,
          }),
        });
      },
    },
    {
      name: 'costeo_negocio', title: 'Costeo del negocio',
      description: 'El costeo digital de una licitación, solo de lo que se oferta: por línea el costo, el precio de venta neto y el margen (sobre la venta), los totales y las líneas con margen bajo o sin costo cargado. Úsala para preguntas de precio y margen. No inventes ni cambies precios: el costeo manda.',
      inputSchema: {
        type: 'object',
        properties: { codigo: CODIGO, margen_minimo: { type: 'number', description: 'Margen sobre la venta (%) bajo el cual una línea se marca como baja. Por defecto 20.' } },
        required: ['codigo'],
      },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo, margen_minimo }) => {
        const n = await negocioDe(u, codigo);
        const acceso = await accesoCosteo(u);
        if (!acceso) throw new AvisoMcp('Tu perfil no tiene acceso al costeo. Pídele a un administrador el permiso de costeo.');
        const [rows] = await pool.query<RowDataPacket[]>('SELECT modalidad, datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1', [n.id]);
        if (!rows[0]) throw new AvisoMcp('Este negocio todavía no tiene costeo digital en LICITANK.');
        const datos = typeof rows[0].datos_json === 'string' ? JSON.parse(rows[0].datos_json) : rows[0].datos_json;
        const estado: EstadoCosteoEditor = {
          modalidad: rows[0].modalidad, margenVenta: Number(datos?.margenVenta) || MARGEN_VENTA_DEFECTO,
          grupos: (datos?.grupos || []).map((g: { ofertamos?: boolean }) => ({ ...g, ofertamos: g.ofertamos !== false })),
        };
        const m = Number(margen_minimo);
        return JSON.stringify({
          licitacion: n.licitacion_nombre, codigo: n.licitacion_codigo,
          ...resumenCosteo(estado, { margenMinimo: Number.isFinite(m) ? m : undefined, verCostoReal: acceso === 'completo' }),
        });
      },
    },
    {
      name: 'auditor_negocio', title: 'Auditor y Pre-postulación del negocio',
      description: 'Lo que dice el Auditor de una licitación: por línea si hay opción aprobada, el certificado de admisibilidad (qué exigencias no cumplen o están pendientes y cómo cerrarlas), los compromisos técnico-administrativos sin confirmar, los documentos de la oferta con o sin archivo y el candado de anexos. Úsala para «qué falta», riesgos de inadmisibilidad y revisar antes de postular. No entrega marca ni modelo.',
      inputSchema: { type: 'object', properties: { codigo: CODIGO }, required: ['codigo'] },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo }) => {
        const n = await negocioDe(u, codigo);
        if (!(await accesoAuditor(u))) throw new AvisoMcp('Tu perfil no tiene acceso al Auditor. Pídele a un administrador el permiso «Auditor Técnico» o «Auditor de Compra».');
        if (!(await migracionAplicada())) throw new AvisoMcp('La Pre-postulación todavía no está habilitada en este sistema.');
        const dto = await armarPrePostulacionCompartida(n.id, n.licitacion_codigo);
        return JSON.stringify({ licitacion: n.licitacion_nombre, codigo: n.licitacion_codigo, ...resumenAuditor(dto) });
      },
    },
    {
      name: 'historial_resultados', title: 'Historial de resultados',
      description: 'Qué hemos ganado y perdido (según el acta de Mercado Público): efectividad, quién nos ganó y por cuánto, en qué organismos y productos perdemos y las últimas licitaciones resueltas. Con "codigo" explica una licitación: quién ganó cada línea, a qué precio, cuántos oferentes hubo y cómo se compara nuestra oferta. Úsala para «por qué perdimos», competencia y para afinar una oferta nueva. Solo lectura; no inventes precios de competidores que no estén aquí.',
      inputSchema: {
        type: 'object',
        properties: {
          codigo: texto('Opcional. Código de una licitación para ver su detalle (quién ganó cada línea y a qué precio).'),
          organismo: texto('Opcional. Filtra el panorama por organismo (parte del nombre).'),
          limite: { type: 'integer', minimum: 1, maximum: 30, description: 'Cuántos competidores, organismos, productos y licitaciones mostrar (10 por defecto).' },
        },
      },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo, organismo, limite }) => {
        const cod = String(codigo ?? '').trim();
        const todas = u.rol === 'admin' || (!!(await permisosDeUsuario(u.id, u.rol)).ver_otros_negocios && !(await perfilesVisibles(u.id, u.rol)));
        if (cod) await negocioDe(u, cod); // mismo acceso que el resto: solo licitaciones que la persona puede ver
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT n.id, n.licitacion_codigo, n.licitacion_nombre, n.licitacion_organismo, COALESCE(n.estado_pipeline,'ASIGNADO') AS estado_pipeline,
                  n.monto_ofertado, e.razon_social AS empresa_nombre, ac.*
             FROM negocios n
             LEFT JOIN empresas e ON e.id = n.empresa_id
             LEFT JOIN adjudicacion_cache ac ON ac.licitacion_codigo = n.licitacion_codigo
            WHERE n.cliente_id = ? AND n.activo = TRUE ${cod ? 'AND n.licitacion_codigo = ?' : `AND n.estado_pipeline IN (?) ${todas ? '' : 'AND n.asignado_a = ?'}`}
            ORDER BY n.id DESC ${cod ? 'LIMIT 1' : 'LIMIT 3000'}`,
          cod ? [u.clienteId, cod] : [u.clienteId, ['POSTULADA', 'ADJUDICADA', 'PERDIDA', 'POSIBLE_ADJ'], ...(todas ? [] : [u.id])],
        );
        const negocios: NegocioHistorial[] = [];
        const adj: AdjuntosPorCodigo = {};
        for (const r of rows) {
          negocios.push({
            id: r.id, licitacion_codigo: r.licitacion_codigo, licitacion_nombre: r.licitacion_nombre, licitacion_organismo: r.licitacion_organismo,
            estado_pipeline: r.estado_pipeline, empresa_nombre: r.empresa_nombre, monto_ofertado: r.monto_ofertado != null ? Number(r.monto_ofertado) : undefined,
          });
          // Con LEFT JOIN, sin fila de adjudicación todas las columnas de ac vienen null.
          if (r.es_adjudicada == null) { adj[r.licitacion_codigo] = null; continue; }
          const rich = await enriquecer(respuestaDesdeCache(r.licitacion_codigo, r), u.clienteId);
          adj[r.licitacion_codigo] = { ...rich, urlActa: rich.adjudicacion?.urlActa ?? null, tipoAdjudicacion: rich.adjudicacion?.tipo ?? null };
        }
        if (cod) {
          const n = negocios[0];
          if (!n) throw new AvisoMcp('No encontré esa licitación entre tus negocios.');
          return JSON.stringify(armarDetalleResultado(n, adj[cod] ?? null));
        }
        return JSON.stringify({
          alcance: todas ? 'Todos los negocios de la empresa' : 'Solo los negocios que tienes asignados',
          ...armarHistorial(negocios, adj, { organismo: String(organismo ?? ''), limite: Number(limite) || undefined }),
        });
      },
    },
    {
      name: 'paquete_postulacion', title: 'Paquete para postular en Mercado Público',
      description: 'Arma, SOLO PARA LEER, lo que lleva el formulario «Realizar Oferta» de Mercado Público: nombre y descripción de la oferta, por línea la especificación y el precio unitario NETO (del costeo), y los archivos de anexos con su nombre acortado a 70 caracteres. Dice qué falta y si el Auditor permite postular. No postula, no firma la declaración jurada ni envía nada: eso lo hace una persona en Mercado Público.',
      inputSchema: { type: 'object', properties: { codigo: CODIGO }, required: ['codigo'] },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo }) => {
        const n = await negocioDe(u, codigo);
        if (u.rol !== 'admin') throw new AvisoMcp('La Postulación en LICITANK es solo para administradores. Pídele a un administrador que prepare este paquete.');
        if (!(await accesoCosteo(u))) throw new AvisoMcp('Tu perfil no tiene acceso al costeo, de donde salen los precios. Pídele a un administrador el permiso de costeo.');
        try { return JSON.stringify(await paqueteDeNegocio({ id: n.id, licitacion_codigo: n.licitacion_codigo, licitacion_nombre: n.licitacion_nombre, estado_pipeline: n.estado_pipeline, razon_social: n.razon_social })); } // sin direcciones de archivos: eso es solo para la extensión
        catch (e) { if (e instanceof PaqueteNoDisponible) throw new AvisoMcp(e.message); throw e; }
      },
    },
    {
      name: 'listar_anexos', title: 'Listar anexos',
      description: 'Anexos Word y Excel de una licitación, la empresa que postula, la etapa del negocio y las reglas aprendidas que hay que aplicar al llenarlos. Para el detalle del plazo y lo que falta, usa estado_negocio.',
      inputSchema: { type: 'object', properties: { codigo: CODIGO }, required: ['codigo'] },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo }) => {
        const n = await negocioDe(u, codigo);
        const anexos = await anexosDeLicitacion(n.licitacion_codigo);
        const est = armarEstado({ etapa: n.estado_pipeline, cierre: null, postuladaEn: null, ahora: new Date(), encargado: null, empresaQuePostula: n.razon_social ?? null, estadoMercadoPublico: null, congelado: false, causalesPrePostulacion: null });
        return JSON.stringify({
          licitacion: n.licitacion_nombre, etapa: est.etapa_nombre, ya_postulada: est.ya_postulada,
          empresa_que_postula: n.razon_social ?? 'sin elegir', empresa_id: n.empresa_id ? String(n.empresa_id) : null,
          anexos: anexos.map(a => ({ documento_id: String(a.id), nombre: a.nombre })),
          reglas_aprendidas: await reglasPara(u.clienteId, n.empresa_id),
        });
      },
    },
    {
      name: 'listar_empresas', title: 'Listar las empresas',
      description: 'Las empresas que postulan: ficha, qué firma, timbre y logo tienen cargados y sus documentos.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      ejecutar: async () => JSON.stringify(await empresasParaClaude(u.clienteId)),
    },
    {
      name: 'leer_documento_empresa', title: 'Leer un documento de la empresa',
      description: `Texto de un documento de una empresa (certificado, programa de integridad, experiencia), en trozos de ${TROZO_BASES} caracteres.`,
      inputSchema: {
        type: 'object',
        properties: { empresa_id: texto('empresa_id de listar_empresas'), documento_id: texto('documento_id de esa empresa'), desde: { type: 'integer', minimum: 0 } },
        required: ['empresa_id', 'documento_id'],
      },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ empresa_id, documento_id, desde }) => {
        const d = (await documentosDeEmpresa(u.clienteId, Number(empresa_id) || 0)).find(x => String(x.id) === String(documento_id));
        if (!d) throw new AvisoMcp('No encontré ese documento en esa empresa.');
        const contenido = await textoDeDocumento(d);
        if (!contenido) throw new AvisoMcp(`No se pudo leer el texto de «${d.titulo}» (puede ser una imagen o no tener archivo). Pídele a la persona que lo revise.`);
        return JSON.stringify({ titulo: d.titulo, ...trozo(contenido, desde) });
      },
    },
    {
      name: 'ver_anexo', title: 'Ver un anexo',
      description: 'Pasa un anexo por el motor de LICITANK y entrega las casillas que quedaron en blanco (también las para marcar, con sus opciones), dónde se firma, el documento ya llenado como «id|texto» (para corregir cualquier parte) y las fuentes (ficha, costeo, Auditor).',
      inputSchema: { type: 'object', properties: { codigo: CODIGO, documento_id: DOCUMENTO }, required: ['codigo', 'documento_id'] },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo, documento_id }) => JSON.stringify(await verAnexo(await negocioListo(u, codigo), String(documento_id))),
    },
    {
      name: 'leer_bases', title: 'Leer las bases',
      description: `Texto de las bases administrativas y técnicas, en trozos de ${TROZO_BASES} caracteres. Si "sigue_desde" no es null, vuelve a llamar con ese número.`,
      inputSchema: { type: 'object', properties: { codigo: CODIGO, desde: { type: 'integer', minimum: 0 } }, required: ['codigo'] },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo, desde }) => {
        const n = await negocioDe(u, codigo);
        const bases = await textoBasesCompleto(n.licitacion_codigo);
        if (!bases) throw new AvisoMcp('Esta licitación no tiene texto de bases leído en LICITANK.');
        return JSON.stringify(trozo(bases, desde));
      },
    },
    {
      name: 'guardar_borrador', title: 'Guardar borrador de un anexo',
      description: 'Genera el anexo con el motor más tus respuestas, con firma y timbre si "firmar" es true, y lo guarda en LICITANK como borrador nuevo (no pisa nada; parte siempre del original, así que manda todas las respuestas y correcciones). Devuelve "como_quedo" y los avisos: revísalos y, si algo está mal, corrígelo y vuelve a guardar.',
      inputSchema: {
        type: 'object',
        properties: {
          codigo: CODIGO, documento_id: DOCUMENTO,
          firmar: { type: 'boolean', description: 'true si la persona quiere el anexo con la firma de la empresa y el timbre donde lo pida' },
          respuestas: {
            type: 'array',
            items: {
              type: 'object', required: ['id', 'valor', 'fuente', 'cita'],
              properties: {
                id: texto('id de la casilla, tal como lo entrega ver_anexo'), valor: texto('Lo que se escribe; en casillas para marcar, el id de la opción'),
                fuente: { type: 'string', enum: ['ficha', 'costeo', 'auditor', 'bases', 'documento', 'persona', 'decision'] },
                cita: texto('Fragmento literal de la fuente; en "persona", lo que respondió; en "decision", el sustento'),
                documento_id: texto('Solo con fuente "documento": documento_id de listar_empresas'),
              },
            },
          },
          correcciones: {
            type: 'array', description: 'Cambios a cualquier párrafo o celda que no sea una casilla en blanco',
            items: {
              type: 'object', required: ['id', 'texto'],
              properties: { id: texto('id de «documento» en ver_anexo (párrafo de Word o celda de Excel)'), texto: texto('Cómo queda el párrafo o la celda completos') },
            },
          },
          aprendido: { type: 'array', items: REGLA, description: 'Lo que aprendiste haciendo este anexo (correcciones y respuestas de la persona) y aún no está en reglas_aprendidas. Vacío si nada.' },
        },
        required: ['codigo', 'documento_id', 'respuestas', 'firmar', 'aprendido'],
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      ejecutar: async ({ codigo, documento_id, respuestas, correcciones, firmar, aprendido }) => {
        const n = await negocioListo(u, codigo);
        if (await yaCongelado(n.id, u.rol)) throw new AvisoMcp('Este negocio ya se postuló: no se pueden crear más anexos.');
        const lista = (Array.isArray(respuestas) ? respuestas : []).filter(
          (r): r is Propuesta => !!r && typeof r.id === 'string' && typeof r.valor === 'string',
        );
        const cambios = (Array.isArray(correcciones) ? correcciones : []).filter(
          (c): c is Correccion => !!c && typeof c.id === 'string' && typeof c.texto === 'string',
        );
        const r = await guardarBorrador(n, String(documento_id), lista, cambios, firmar === true, u.id);
        const aprendidas = await guardarReglas(u.clienteId, n.empresaId, u.id, Array.isArray(aprendido) ? aprendido : []);
        registrarActividad({
          usuarioId: u.id, accion: 'anexo_relleno', entidadTipo: 'licitacion', entidadId: n.codigo,
          descripcion: `Creó con su Claude el borrador "${r.borrador.nombre}" (${r.casillas_llenas} casillas, ${r.escritas_por_ti.length} propuestas por Claude, ${r.decididas_por_ti_para_revisar.length} decididas por Claude). ${r.firma}`,
          metadata: { licitacion_codigo: n.codigo, de_claude: r.escritas_por_ti, correcciones: cambios, aprendidas, firmar: firmar === true },
        });
        return JSON.stringify({ ...r, reglas_guardadas: aprendidas });
      },
    },
    {
      name: 'guardar_regla', title: 'Aprender una regla',
      description: 'Guarda en LICITANK algo que aprendiste y debe aplicarse en los próximos anexos: una corrección o una respuesta de la persona. Úsala apenas te corrija, aunque no guardes un borrador.',
      inputSchema: { type: 'object', properties: { codigo: CODIGO, reglas: { type: 'array', items: REGLA } }, required: ['codigo', 'reglas'] },
      annotations: { readOnlyHint: false, destructiveHint: false },
      ejecutar: async ({ codigo, reglas }) => {
        const n = await negocioDe(u, codigo);
        return JSON.stringify({ reglas_guardadas: await guardarReglas(u.clienteId, n.empresa_id, u.id, Array.isArray(reglas) ? reglas : []) });
      },
    },
    {
      name: 'olvidar_regla', title: 'Olvidar una regla',
      description: 'Borra una regla aprendida que la persona diga que está mal o ya no vale.',
      inputSchema: { type: 'object', properties: { regla_id: texto('regla_id de reglas_aprendidas') }, required: ['regla_id'] },
      annotations: { readOnlyHint: false, destructiveHint: true },
      ejecutar: async ({ regla_id }) => {
        if (!(await olvidarRegla(u.clienteId, Number(regla_id) || 0))) throw new AvisoMcp('No encontré esa regla.');
        return JSON.stringify({ olvidada: true });
      },
    },
  ];
}
