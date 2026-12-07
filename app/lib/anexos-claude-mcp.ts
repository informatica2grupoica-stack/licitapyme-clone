// app/lib/anexos-claude-mcp.ts
// Herramientas que ve Claude a través del conector. Todo se filtra por la persona dueña de la clave.
import type { RowDataPacket } from 'mysql2';
import pool from '@/app/lib/db';
import { permisosDeUsuario, usuarioPuedeVerLicitacion } from '@/app/lib/api-auth';
import { yaCongelado } from '@/app/lib/congelamiento';
import { registrarActividad } from '@/app/lib/actividad';
import { AvisoMcp, type Herramienta } from '@/app/lib/mcp-protocolo';
import { anexosDeLicitacion, verAnexo, guardarBorrador, textoBasesCompleto, type NegocioAnexo } from '@/app/lib/anexos-claude';
import type { Propuesta } from '@/app/lib/anexos-claude-core';
import type { Correccion } from '@/app/lib/anexos-claude-corregir';
import { reglasPara, guardarReglas, olvidarRegla } from '@/app/lib/claude-notas';
import type { UsuarioConector } from '@/app/lib/claude-conexion';
import { documentosDeEmpresa, textoDeDocumento, empresasParaClaude } from '@/app/lib/claude-empresa';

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
  return { id: n.id, clienteId: u.clienteId, codigo: n.licitacion_codigo, empresaId: n.empresa_id, estadoPipeline: n.estado_pipeline };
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
      description: 'Anexos Word y Excel de una licitación, la empresa que postula y las reglas aprendidas que hay que aplicar al llenarlos.',
      inputSchema: { type: 'object', properties: { codigo: CODIGO }, required: ['codigo'] },
      annotations: { readOnlyHint: true },
      ejecutar: async ({ codigo }) => {
        const n = await negocioDe(u, codigo);
        const anexos = await anexosDeLicitacion(n.licitacion_codigo);
        return JSON.stringify({
          licitacion: n.licitacion_nombre, empresa_que_postula: n.razon_social ?? 'sin elegir', empresa_id: n.empresa_id ? String(n.empresa_id) : null,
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
