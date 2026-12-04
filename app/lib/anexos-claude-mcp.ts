// app/lib/anexos-claude-mcp.ts
// Herramientas que ve Claude a través del conector. Todo se filtra por la persona dueña de la clave.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { permisosDeUsuario, usuarioPuedeVerLicitacion } from '@/app/lib/api-auth';
import { yaCongelado } from '@/app/lib/congelamiento';
import { registrarActividad } from '@/app/lib/actividad';
import { AvisoMcp, type Herramienta } from '@/app/lib/mcp-protocolo';
import { anexosWord, verAnexo, guardarBorrador, textoBasesCompleto, type NegocioAnexo } from '@/app/lib/anexos-claude';
import type { Propuesta } from '@/app/lib/anexos-claude-core';
import type { UsuarioConector } from '@/app/lib/claude-conexion';
import { notasParaClaude, crearNota } from '@/app/lib/claude-notas';
import { documentosDeEmpresa, textoDeDocumento, guiaDe } from '@/app/lib/claude-empresa';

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

async function negocioListo(u: UsuarioConector, codigo: unknown): Promise<NegocioAnexo> {
  const n = await negocioDe(u, codigo);
  if (!n.empresa_id) throw new AvisoMcp('Falta elegir en LICITANK la empresa que postula a esta licitación.');
  return { id: n.id, codigo: n.licitacion_codigo, empresaId: n.empresa_id, estadoPipeline: n.estado_pipeline };
}

const dondeNota = (u: UsuarioConector, n: RowDataPacket) => ({ clienteId: u.clienteId, codigo: n.licitacion_codigo, empresaId: n.empresa_id });

const texto = (descripcion: string) => ({ type: 'string', description: descripcion });
const CODIGO = texto('Código de la licitación, p. ej. 2981-334-LE26');
const DOCUMENTO = texto('documento_id que entrega listar_anexos');

export function herramientasDe(u: UsuarioConector): Herramienta[] {
  return [
    {
      name: 'listar_licitaciones', title: 'Listar licitaciones',
      description: 'Licitaciones en preparación (antes de postular) que puedes ver, primero las que cierran antes. Se puede buscar por código, nombre u organismo.',
      inputSchema: { type: 'object', properties: { buscar: texto('Opcional') } },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ buscar }) => {
        const todas = u.rol === 'admin' || !!(await permisosDeUsuario(u.id, u.rol)).ver_otros_negocios;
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
      name: 'listar_anexos', title: 'Listar anexos',
      description: 'Anexos Word de una licitación, empresa que postula (con su guía de llenado y sus documentos) y notas del equipo.',
      inputSchema: { type: 'object', properties: { codigo: CODIGO }, required: ['codigo'] },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo }) => {
        const n = await negocioDe(u, codigo);
        const anexos = await anexosWord(n.licitacion_codigo);
        const [guia, documentos] = n.empresa_id
          ? await Promise.all([guiaDe(u.clienteId, n.empresa_id), documentosDeEmpresa(u.clienteId, n.empresa_id)]) : ['', []];
        return JSON.stringify({
          licitacion: n.licitacion_nombre, empresa_que_postula: n.razon_social ?? 'sin elegir',
          anexos: anexos.map(a => ({ documento_id: String(a.id), nombre: a.nombre })),
          guia_de_llenado: guia || null,
          documentos_de_la_empresa: documentos.map(d => ({ documento_id: String(d.id), tipo: d.tipo, titulo: d.titulo, descripcion: d.descripcion, tiene_archivo: !!d.url })),
          notas_del_equipo: await notasParaClaude(dondeNota(u, n)),
        });
      },
    },
    {
      name: 'leer_documento_empresa', title: 'Leer un documento de la empresa',
      description: `Texto de un documento de la empresa que postula (certificado, programa de integridad, experiencia), en trozos de ${TROZO_BASES} caracteres.`,
      inputSchema: {
        type: 'object',
        properties: { codigo: CODIGO, documento_id: texto('documento_id de documentos_de_la_empresa'), desde: { type: 'integer', minimum: 0 } },
        required: ['codigo', 'documento_id'],
      },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo, documento_id, desde }) => {
        const n = await negocioListo(u, codigo);
        const d = (await documentosDeEmpresa(u.clienteId, n.empresaId)).find(x => String(x.id) === String(documento_id));
        if (!d) throw new AvisoMcp('Ese documento no es de la empresa que postula a esta licitación.');
        const contenido = await textoDeDocumento(d);
        if (!contenido) throw new AvisoMcp(`No se pudo leer el texto de «${d.titulo}» (puede ser una imagen o no tener archivo). Pídele a la persona que lo revise.`);
        return JSON.stringify({ titulo: d.titulo, ...trozo(contenido, desde) });
      },
    },
    {
      name: 'ver_anexo', title: 'Ver un anexo',
      description: 'Pasa un anexo por el motor de LICITANK y entrega las casillas que quedaron en blanco, su texto y las fuentes (ficha, costeo, Auditor).',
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
        return JSON.stringify({
          ...(!Number(desde) && { notas_del_equipo: await notasParaClaude(dondeNota(u, n)) }),
          ...trozo(bases, desde),
        });
      },
    },
    {
      name: 'proponer_nota', title: 'Proponer una nota para recordar',
      description: 'Propone una nota corta para las próximas veces (una corrección de la persona o algo aprendido). Queda pendiente hasta que alguien la apruebe en LICITANK.',
      inputSchema: {
        type: 'object',
        properties: {
          codigo: CODIGO, texto: texto('La nota, en una o dos frases'),
          alcance: { type: 'string', enum: ['licitacion', 'empresa'], description: 'Solo esta licitación, o todas las de la empresa que postula' },
        },
        required: ['codigo', 'texto', 'alcance'],
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      ejecutar: async ({ codigo, texto: nota, alcance }) => {
        const motivo = await crearNota(dondeNota(u, await negocioDe(u, codigo)), u.id, nota, alcance, true);
        if (motivo) throw new AvisoMcp(motivo);
        return 'Nota propuesta. No se usará hasta que una persona la apruebe en LICITANK (Pre-postulación › Anexos con tu Claude).';
      },
    },
    {
      name: 'guardar_borrador', title: 'Guardar borrador de un anexo',
      description: 'Genera el anexo con el motor más tus respuestas y lo guarda en LICITANK como borrador nuevo (no pisa nada). Cada respuesta debe copiar el valor de una cita literal de su fuente. "respuestas" puede ir vacío.',
      inputSchema: {
        type: 'object',
        properties: {
          codigo: CODIGO, documento_id: DOCUMENTO,
          respuestas: {
            type: 'array',
            items: {
              type: 'object', required: ['id', 'valor', 'fuente', 'cita'],
              properties: {
                id: texto('id de la casilla, tal como lo entrega ver_anexo'), valor: texto('Lo que se escribe'),
                fuente: { type: 'string', enum: ['ficha', 'costeo', 'auditor', 'bases'] }, cita: texto('Fragmento literal de la fuente que contiene el valor'),
              },
            },
          },
        },
        required: ['codigo', 'documento_id', 'respuestas'],
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      ejecutar: async ({ codigo, documento_id, respuestas }) => {
        const n = await negocioListo(u, codigo);
        if (await yaCongelado(n.id, u.rol)) throw new AvisoMcp('Este negocio ya se postuló: no se pueden crear más anexos.');
        const lista = (Array.isArray(respuestas) ? respuestas : []).filter(
          (r): r is Propuesta => !!r && typeof r.id === 'string' && typeof r.valor === 'string',
        );
        const r = await guardarBorrador(n, String(documento_id), lista, u.id);
        registrarActividad({
          usuarioId: u.id, accion: 'anexo_relleno', entidadTipo: 'licitacion', entidadId: n.codigo,
          descripcion: `Creó con su Claude el borrador "${r.borrador.nombre}" (${r.casillas_llenas} casillas, ${r.escritas_por_ti.length} propuestas por Claude)`,
          metadata: { licitacion_codigo: n.codigo, de_claude: r.escritas_por_ti },
        });
        return JSON.stringify(r);
      },
    },
  ];
}
