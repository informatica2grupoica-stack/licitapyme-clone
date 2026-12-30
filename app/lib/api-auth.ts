// app/lib/api-auth.ts
// Autenticación/locks/rate-limit para API Routes (runtime nodejs).
//
// DEFENSA EN PROFUNDIDAD: aunque proxy.ts (middleware) ya inyecta x-user-id/x-user-rol
// desde el JWT verificado, las rutas sensibles NO deben confiar solo en ese header.
// getAuthedUser() vuelve a verificar el JWT de la cookie dentro de la propia ruta,
// de modo que un eventual bypass del middleware no convierta el header en falsificable.

import { type NextRequest } from 'next/server';
import { getSessionFromRequest, type UsuarioSession } from '@/app/lib/auth-edge';
import pool from '@/app/lib/db';
import { estadoVigente } from '@/app/lib/rol-vigente';
import { sesionRevocada } from '@/app/lib/sesiones-revocadas';
import { fichaCliente } from '@/app/lib/tenant';
import { permisosPermitidos } from '@/app/lib/modulos';
import { limiteDePerfiles } from '@/app/lib/perfiles-visibles-core';

/** Usuario autenticado verificando el JWT de la cookie (fuente de verdad). */
export async function getAuthedUser(req: NextRequest): Promise<UsuarioSession | null> {
  const u = await getSessionFromRequest(req);
  if (!u) return null;
  if (await sesionRevocada(u.jti, u.id, u.iat)) return null; // sesión cerrada con «Salir» o anterior a un cambio de clave
  const v = await estadoVigente(u.id, u.rol, u.clienteId);
  if (!v.activo) return null; // cuenta desactivada: el JWT viejo ya no vale
  return { ...u, rol: v.rol, clienteId: v.clienteId };
}

/** Falta la empresa en la sesión: la petición no se puede atender (falla cerrado). */
export class SinClienteError extends Error {
  constructor() { super('Sin empresa en la sesión'); }
}

/** Empresa-cliente de la petición (multi-cliente), verificada contra la BD. NUNCA leerla de un parámetro o body.
 *  Lanza `SinClienteError` si no hay sesión válida. */
export async function getClienteId(req: NextRequest): Promise<number> {
  const u = await getAuthedUser(req);
  if (!u || !u.clienteId) throw new SinClienteError();
  return u.clienteId;
}

/** Igual que `getClienteId`, pero devuelve null en vez de lanzar. */
export async function clienteIdOrNull(req: NextRequest): Promise<number | null> {
  try { return await getClienteId(req); } catch { return null; }
}

/** Multi-cliente: un cliente (≠ Grupo ICA) solo puede tener los permisos de los módulos que contrató y con la cuenta vigente.
 *  Grupo ICA queda tal cual. Es el ÚNICO punto donde se aplica la máscara, así que la UI y el servidor coinciden. */
async function aplicarModulosDeCliente(userId: number, rol: string | null | undefined, p: Permisos): Promise<Permisos> {
  const v = await estadoVigente(userId, (rol as 'admin' | 'usuario' | 'externo') ?? 'usuario');
  if (v.clienteId === 1) return p;
  const f = await fichaCliente(v.clienteId);
  const ok = f.vigente ? permisosPermitidos(f.modulos) : new Set<string>();
  const out: Permisos = {};
  for (const [k, val] of Object.entries(p)) if (val && ok.has(k)) (out as Record<string, boolean>)[k] = true;
  return out;
}

/** ¿Es admin? Verificado contra el JWT (no contra el header del cliente). */
export async function esAdmin(req: NextRequest): Promise<boolean> {
  const u = await getAuthedUser(req);
  return u?.rol === 'admin';
}

/** ¿Es trabajador externo? (rol restringido: solo sus licitaciones asignadas). */
export async function esExterno(req: NextRequest): Promise<boolean> {
  const u = await getAuthedUser(req);
  return u?.rol === 'externo';
}

/** Perfiles a los que está limitado este usuario (null = sin límite). Lee lo guardado. Ante error, solo lo suyo. */
export async function perfilesVisibles(userId: number, rol?: string | null): Promise<number[] | null> {
  if (rol === 'admin') return null;
  try {
    const [rows] = await pool.query('SELECT permisos FROM usuarios WHERE id = ? LIMIT 1', [userId]);
    return limiteDePerfiles((rows as any[])[0]?.permisos, userId, rol);
  } catch {
    return [userId];
  }
}

/**
 * GUARD CENTRAL: ¿este usuario puede ver/operar ESTA licitación?
 *  · admin o quien tenga ver_otros_negocios → sí (acceso amplio).
 *  · externo → SOLO si la licitación está asignada a él (negocios.asignado_a); ni siquiera ve
 *    las sin asignar (su UI está acotada por completo a lo suyo).
 *  · usuario normal → ve las SIN asignar (a cualquiera) y las asignadas A ÉL; si están
 *    asignadas a OTRO perfil, se bloquea (no se puede "curiosear" el trabajo ajeno entrando
 *    por URL directa — ver decisión 2026-07-23).
 * Evita que cualquiera abra `/licitacion/CUALQUIER-CODIGO` escribiendo la URL a mano para ver
 * la gestión interna (estado, historial, responsable) de un negocio ajeno.
 * Fail-closed: ante error de BD, DENIEGA (no filtra licitaciones ajenas por accidente).
 */
export async function puedeVerLicitacion(req: NextRequest, codigo: string): Promise<boolean> {
  const u = await getAuthedUser(req);
  return !!u && usuarioPuedeVerLicitacion(u, codigo);
}

/** El mismo guard para quien entra sin cookie de sesión (conector MCP). El usuario ya tiene que venir verificado contra la BD. */
export async function usuarioPuedeVerLicitacion(u: Pick<UsuarioSession, 'id' | 'rol' | 'clienteId'>, codigo: string): Promise<boolean> {
  if (u.rol === 'admin') return true;
  const p = await permisosDeUsuario(u.id, u.rol);
  // Con perfiles limitados no hay acceso amplio: se revisa de quién es la licitación.
  const limite = p.ver_otros_negocios ? await perfilesVisibles(u.id, u.rol) : null;
  if (p.ver_otros_negocios && !limite) return true;

  if (u.rol === 'externo') {
    try {
      const [rows] = await pool.query(
        `SELECT 1 FROM negocios WHERE licitacion_codigo = ? AND asignado_a = ? AND activo = TRUE AND cliente_id = ? LIMIT 1`,
        [codigo, u.id, u.clienteId],
      );
      return (rows as any[]).length > 0;
    } catch {
      return false; // fail-closed: sin certeza de asignación, no mostrar
    }
  }

  // Usuario normal: sin dueño → cualquiera puede verla; con dueño → solo el dueño.
  try {
    const [rows] = await pool.query(
      `SELECT asignado_a FROM negocios WHERE licitacion_codigo = ? AND activo = TRUE AND cliente_id = ? LIMIT 1`,
      [codigo, u.clienteId],
    );
    const fila = (rows as any[])[0];
    if (!fila) return true; // sin asignar: pública para cualquier perfil normal
    if (fila.asignado_a === u.id || limite?.includes(fila.asignado_a)) return true;

    // Encargado de Compras de este negocio (Módulo de Compras, spec §3.5: "toda la documentación
    // del proyecto" viaja con él) — puede ser una persona DISTINTA del dueño comercial original,
    // que quedaría bloqueado sin este caso. Mismo círculo que puedeOperarCompras: el propio
    // encargado, o cualquiera con permiso `compras`/`aprobar_comercial`.
    if (p.compras || p.aprobar_comercial) return true;
    try {
      const [compRows] = await pool.query(
        `SELECT 1 FROM compras_asignacion WHERE licitacion_codigo = ? AND asignado_a = ? LIMIT 1`,
        [codigo, u.id],
      );
      if ((compRows as any[]).length > 0) return true;
    } catch { /* tabla de compras no disponible: no bloquea el resto del chequeo */ }

    return false;
  } catch {
    return false; // fail-closed
  }
}

/** ¿Puede usar el chat IA sobre esta licitación? (20-oct-2026). Más estricta que puedeVerLicitacion:
 *  · admin → sí, cualquier licitación.
 *  · Compras (permiso `compras`, `compras_todo` o `aprobar_comercial`, o encargado asignado a ese negocio) → sí, igual que
 *    para entrar a licitaciones de cualquier perfil.
 *  · perfil normal → SOLO sus licitaciones (dueño de algún negocio activo con ese código). `ver_otros_negocios` NO abre el
 *    chat y las licitaciones sin dueño tampoco. Fail-closed ante error de BD. */
export async function puedeChatearLicitacion(req: NextRequest, codigo: string): Promise<boolean> {
  const u = await getAuthedUser(req);
  if (!u) return false;
  if (u.rol === 'admin') return true;
  const p = await permisosDeUsuario(u.id, u.rol);
  if (p.compras || p.compras_todo || p.aprobar_comercial) return true;
  try {
    const [propios] = await pool.query(
      `SELECT 1 FROM negocios WHERE licitacion_codigo = ? AND asignado_a = ? AND activo = TRUE AND cliente_id = ? LIMIT 1`,
      [codigo, u.id, u.clienteId],
    );
    if ((propios as any[]).length > 0) return true;
    const [enc] = await pool.query(
      `SELECT 1 FROM compras_asignacion WHERE licitacion_codigo = ? AND asignado_a = ? LIMIT 1`,
      [codigo, u.id],
    );
    return (enc as any[]).length > 0;
  } catch {
    return false;
  }
}

// ─── Permisos granulares ─────────────────────────────────────────────────────────
// El admin es "super": tiene TODOS los permisos implícitamente. Un usuario normal solo
// tiene los que el admin le haya otorgado (columna usuarios.permisos JSON). Catálogo:
//   ver_otros_negocios · acceso_radar · comentar_viabilidad · exportar · alertas_anexos
//   aprobar_comercial → visar los puntos de Información Comercial (rol "asesor"). El admin
//                       lo tiene implícito; se otorga para que otro perfil pueda aprobar.
//   entrega_proyectos → entrar al circuito de Entrega de Proyectos (Frente F.1): recibe el aviso
//                       de proyecto ganado y debe acusar recibo. El responsable del negocio y los
//                       admin están dentro siempre; este permiso suma a los demás.
//   repartir_puente → usar el Puente del Radar: empujar licitaciones a la bandeja y repartirlas
//                       entre varios perfiles (equitativo, por carga, por categoría, por monto...).
//                       Es el permiso del "asesor": reparte trabajo sin ser admin.
//   viabilidad_automatica → piloto (2026-08): al asignarle una licitación a este perfil, el cron
//                       de sistema la analiza sola (sin esperar el botón "Analizar"). Ver
//                       app/api/cron/viabilidad-perfil/route.ts. Empieza con un solo perfil
//                       (el "Asesor") para validar que no dispare falsos positivos de costo/calidad
//                       antes de ofrecerlo a todos.
//   compras           → candidato a "Encargado de Compras" (Módulo de Compras, sep-2026): entra al
//                       pool de asignación (manual por jefe de ventas, o automática por menor carga
//                       si vence el plazo de 3h hábiles) y puede operar TODO el negocio una vez
//                       ganado — es el perfil "compras y entrega" de la spec §2.2, el dueño
//                       operativo. "Jefe de ventas" reusa `aprobar_comercial` (ya es quien aprueba
//                       el negocio comercial) — no se creó un permiso nuevo para eso.
//   compras_administracion → perfil "administración (pagos y facturación)" de §2.2 (sep-2026,
//                       cuando ya había uso real del módulo — antes la spec pedía esperar "a que el
//                       sistema esté andando"). ADITIVO sobre `compras`, no lo reemplaza: solo abre
//                       acceso angosto al Proceso Administrativo §11 (hitos de OBUMA: OC emitida,
//                       pago, anticipo, factura, carpeta de proyecto, provisión de fondos) para
//                       alguien que NO es el encargado de compras/entrega del negocio.
//   compras_pagar     → (28-dic-2026, pedido del dueño) revisar las OC mandadas a pago, subirlas al banco, devolverlas y registrar pagos a mano
//                       («Pagos por hacer»). Todo admin puede; a un no-admin (el contador) se le marca en Editar permisos.
//   compras_pagar_propios → (30-dic-2026, pedido del dueño: los pagos ya no pasan por el contador) subir al banco SOLO los pagos que esa persona mandó. No ve los de otros,
//                       ni rechaza, ni registra o quita pagos a mano. `compras_pagar` manda sobre este. Ver `alcancePagos`.
//   compras_pagos_ver → (30-dic-2026, pedido del dueño: perfil de Carla) ver «Pagos por hacer» (los de todos) y «Conciliación» SOLO LECTURA, y en cada licitación ve el estado de sus pagos sin mandar a pago, buscar en el banco ni confirmar. `compras_pagar` y `compras_pagar_propios` mandan sobre este. Ver `soloVePagos`.
//   compras_sin_pagos → (29-dic-2026, pedido del dueño) restricción: opera Compras, pero no manda a pago ni busca pagos en el banco, aunque tenga compras_todo.
//   anexos_claude     → (29-dic-2026) generar anexos con Claude; antes era solo del rol admin.
//   compras_bodega    → perfil "bodega" de §2.2, mismo momento. ADITIVO: abre solo la verificación
//                       física de la entrega (§16.4, "hoy la ejecuta el propio encargado de
//                       compras; cuando exista bodeguero, él dará el visto bueno").
//   compras_todo      → (30-sep-2026: TODO admin lo tiene; a los no-admin se les otorga desde /admin/usuarios.)
//                       Historia: el 10-sep se restringió a "solo asesor y yo" — ya no. CASO ESPECIAL (sep-2026, pedido explícito del usuario): "antes se podía ver
//                       [Compras] por todos los admin, ahora solo el perfil de asesor... y yo el
//                       super user". A diferencia de TODOS los demás permisos de esta lista, este
//                       NO se hereda gratis por ser admin — ver el comentario en permisosDeUsuario
//                       más abajo. Sirve para separar "cualquier admin de la cuenta" de "las dos
//                       personas que de verdad deben ver el módulo completo" (hoy: Asesor y el
//                       dueño del proyecto) sin tocar ningún otro permiso admin en el resto del
//                       sistema. Los perfiles operativos (compras/compras_administracion/
//                       compras_bodega/aprobar_comercial, o ser el encargado asignado a un negocio
//                       puntual) siguen funcionando exactamente igual, sean o no admin.
//   costeo_editor      → (28-sep-2026, pedido explícito) el Costeo del sistema (pestaña "Costeo"
//                       del negocio) era admin-only "mientras se seguía trabajando" — con esto un
//                       asistente puntual puede trabajarlo igual que un admin (ver y guardar), sin
//                       abrirlo a todo el mundo. Se otorga desde /admin/usuarios.
//   auditor_tecnico    → mismo criterio que costeo_editor, pero para la pestaña "Auditor Técnico"
//                       (checklist técnico/comercial, comparador de fichas). Deja CARGAR ítems;
//                       APROBAR sigue exigiendo `aprobar_comercial` (o admin) como siempre — esto
//                       no toca esa regla.
//   auditor_compra     → mismo criterio, pero para la pestaña "Auditor de Compra" (28-sep-2026):
//                       aparece recién cuando el negocio ganó (hayGanado), debajo del Auditor
//                       Técnico — cada producto del Costeo con su link/precio web, si se cotizó y,
//                       si se cotizó fuera de la web, el documento de cotización formal.
//   auditor_aprobar    → (05-oct-2026, pedido explícito) aprobar/visar DENTRO del Auditor (checklist técnico/
//                       comercial, comparador de fichas, opciones del Auditor unificado) sin ser jefe de
//                       ventas: `aprobar_comercial` además abre la bandeja de Aprobaciones y Compras.
//   reglas_ia          → (07-oct-2026, spec viabilidad v4.0 P12) "CA": crear/ver/desactivar las reglas aprendidas de viabilidad y entrar a /admin/reglas-ia.
//                       Como `compras_todo` en su día, NO se auto-otorga a todo admin: `permisosDeUsuario` lo deja en false para admin y
//                       `esCA()` lee el valor GUARDADO. Se otorga solo al Asesor y al superusuario del dueño.
//   costeo_ver         → (09-nov-2026, pedido del dueño: perfil de Carla) ver el Costeo digital de cualquier negocio SOLO LECTURA: sin Costo REAL, Links ni filas, aunque tenga compras_todo. `costeo_editor` manda sobre este.
//   costeo_exportar    → (16-oct-2026, pedido explícito) botón "Exportar Excel" del Costeo digital (era admin-only).
//   costeo_agregar_*   → (30-oct-2026, pedido explícito) botones del Costeo digital «Agregar fila» / «Agregar gasto extra» /
//                       «Agregar costo adicional», uno por permiso. Admin siempre; Compras los guarda por servidor (costeo-compras.ts).
//   costeo_editar_postulado → (02-nov-2026, pedido explícito) seguir editando el Costeo digital de un negocio YA postulado/adjudicado (congelado). Antes solo el rol admin se saltaba el bloqueo.
//   chat_licitacion    → (20-oct-2026) burbuja de chat IA dentro de una licitación (documentos, viabilidad, auditor, costeo, compras).
//   chat_global        → (20-oct-2026) chat IA sobre TODAS las licitaciones (rankings, competencia, búsqueda por contenido).
//   anexos             → (05-oct-2026, pedido explícito) generar, separar y rellenar anexos (el creador de
//                       anexos era admin-only "mientras se decidía quiénes más lo usaban").
export type Permiso = 'ver_otros_negocios' | 'acceso_radar' | 'comentar_viabilidad' | 'exportar' | 'alertas_anexos' | 'aprobar_comercial' | 'entrega_proyectos' | 'viabilidad_automatica' | 'repartir_puente' | 'compras' | 'compras_administracion' | 'compras_pagar' | 'compras_pagar_propios' | 'compras_pagos_ver' | 'compras_sin_pagos' | 'anexos_claude' | 'compras_bodega' | 'compras_todo' | 'solo_compras' | 'compras_ver' | 'compras_auditor' | 'costeo_editor' | 'costeo_ver' | 'auditor_tecnico' | 'auditor_compra' | 'auditor_aprobar' | 'anexos' | 'reglas_ia' | 'costeo_exportar' | 'costeo_agregar_fila' | 'costeo_agregar_gasto' | 'costeo_agregar_adicional' | 'costeo_editar_postulado' | 'chat_licitacion' | 'chat_global'
  // Administración (23-nov-2026, pedido del dueño): lo que antes hacía solo el rol admin, ahora con casilla propia. Admin = todos; un perfil «usuario» los recibe uno a uno.
  | 'admin_usuarios' | 'admin_etiquetas' | 'admin_palabras_clave' | 'ver_descartadas' | 'analisis_licitacion' | 'dashboard_admin' | 'memoria_experiencia' | 'buscador_precios' | 'enriquecer_radar' | 'reasignar_negocios' | 'aprobar_linea_tecnica' | 'anexos_feedback' | 'config_empresa' | 'soporte_tecnico' | 'avisos_admin' | 'leer_portal_mp' | 'editar_otros_negocios' | 'retroceder_pipeline' | 'buscador_licitaciones' | 'ver_analizadas' | 'ver_historial';
export type Permisos = Partial<Record<Permiso, boolean>>;
const PERMISOS_ADMIN: Record<Permiso, boolean> = {
  ver_otros_negocios: true, acceso_radar: true, comentar_viabilidad: true, exportar: true, alertas_anexos: true,
  aprobar_comercial: true, entrega_proyectos: true, viabilidad_automatica: true, repartir_puente: true, compras: true,
  compras_administracion: true, compras_pagar: true, compras_pagar_propios: true, compras_bodega: true,
  compras_ver: true,
  compras_auditor: false, // perfil acotado (Auditor de Compras): no se hereda por ser admin; el admin ya tiene compras_todo.
  costeo_editor: true, costeo_ver: true, auditor_tecnico: true, auditor_compra: true, auditor_aprobar: true, anexos: true, costeo_exportar: true,
  costeo_agregar_fila: true, costeo_agregar_gasto: true, costeo_agregar_adicional: true, costeo_editar_postulado: true,
  admin_usuarios: true, admin_etiquetas: true, admin_palabras_clave: true, ver_descartadas: true, analisis_licitacion: true, dashboard_admin: true, memoria_experiencia: true, buscador_precios: true, enriquecer_radar: true, reasignar_negocios: true, aprobar_linea_tecnica: true, anexos_feedback: true, config_empresa: true, soporte_tecnico: true, avisos_admin: true, leer_portal_mp: true, editar_otros_negocios: true, retroceder_pipeline: true, buscador_licitaciones: true, ver_analizadas: true, ver_historial: true, // 23-nov-2026: administración con casilla propia (ver el comentario de arriba).
  chat_licitacion: true, chat_global: true, // 20-oct-2026: burbuja de chat IA (de la licitación / general). Admin siempre; el resto desde Editar permisos.
  reglas_ia: false,    // 07-oct-2026 (P12, spec v4.0): "solo CA" crea/ve las reglas aprendidas. NO se hereda por ser admin: se otorga desde /admin/usuarios (Asesor + superusuario).
  compras_sin_pagos: false, // restricción, no privilegio.
  compras_pagos_ver: false, // solo lectura: un admin ya ve y opera los pagos.
  anexos_claude: true,
  solo_compras: false, // restricción, no privilegio: un admin nunca queda encerrado en Compras.
  compras_todo: true,  // 30-sep-2026 (pedido explícito): TODO admin ve y opera el módulo de Compras completo. Revierte el "solo asesor y yo" del 10-sep.
};

/** Lo que pierde un admin con «Sin pagos» marcado. */
const ADMIN_SIN_PAGOS: Permisos = { compras_sin_pagos: true, compras_pagar: false, compras_pagar_propios: false, compras_administracion: false };

/** Permisos SIN el auto-otorgamiento de admin — lee lo que de verdad tiene guardado el usuario,
 *  sea admin o no. Úsalo cuando "ser admin" NO debe bastar por sí solo (hoy: todo el círculo de
 *  acceso del módulo de Compras, ver el comentario de `compras_todo` más arriba) — si usaras
 *  `permisosDeUsuario` ahí, un admin cualquiera seguiría entrando igual por `compras` o
 *  `aprobar_comercial`, que SÍ se auto-otorgan a todo admin; esta función es la única forma de
 *  evitar ese auto-otorgamiento para un permiso puntual. */
export async function permisosCrudosDeUsuario(userId: number): Promise<Permisos> {
  try {
    const [rows] = await pool.query('SELECT permisos, rol FROM usuarios WHERE id = ? LIMIT 1', [userId]);
    const fila = (rows as any[])[0];
    const raw = fila?.permisos;
    const p = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {};
    const base: Permisos = (p && typeof p === 'object') ? p : {};
    // Todo admin tiene `compras_todo` (30-sep-2026): es el ÚNICO permiso que se hereda por ser admin en esta lectura "cruda";
    // `compras`, `aprobar_comercial`, etc. siguen sin auto-otorgarse (los gates de Compras lo aceptan con `compras_todo`).
    return aplicarModulosDeCliente(userId, fila?.rol, fila?.rol === 'admin' ? { ...base, compras_todo: true } : base);
  } catch {
    return {}; // columna aún no existe (migración pendiente) → sin permisos extra
  }
}

/** «Sin pagos (restricción)»: no ve ni manda pagos. Vale también para un admin que la tenga marcada (dueño, 30-dic-2026). */
export async function sinPagos(userId: number): Promise<boolean> {
  return !!(await permisosCrudosDeUsuario(userId)).compras_sin_pagos;
}

/** Qué pagos puede subir al banco: todos (administradores y `compras_pagar`), solo los que mandó (`compras_pagar_propios`), o ninguno. */
export async function alcancePagos(userId: number, rol: string | null): Promise<'todos' | 'propios' | null> {
  const p = await permisosCrudosDeUsuario(userId);
  if (p.compras_sin_pagos) return null;
  return rol === 'admin' || p.compras_pagar ? 'todos' : p.compras_pagar_propios ? 'propios' : null;
}

/** Mira todo el ciclo del pago sin poder tocar nada (`compras_pagos_ver`), aunque tenga `compras_todo` o `compras_administracion`. Va aparte de `alcancePagos` para que ninguna ruta que sube pagos lo deje pasar. */
export async function soloVePagos(userId: number, rol: string | null): Promise<boolean> {
  return !(await alcancePagos(userId, rol)) && !!(await permisosDeUsuario(userId, rol)).compras_pagos_ver;
}

/** Lee los permisos efectivos de un usuario por id+rol. Admin → todos, incluido `compras_todo`
 *  (desde el 30-sep-2026 todo admin ve y opera el módulo de Compras completo). */
export async function permisosDeUsuario(userId: number, rol?: string | null): Promise<Permisos> {
  if (rol === 'admin') return aplicarModulosDeCliente(userId, rol, { ...PERMISOS_ADMIN, ...(await sinPagos(userId) ? ADMIN_SIN_PAGOS : {}) });
  return permisosCrudosDeUsuario(userId);
}

/**
 * ¿Puede VER/operar un negocio YA cargado (tenemos su asignado_a)?
 *  · admin → sí.
 *  · el propio asignado → sí.
 *  · quien tenga ver_otros_negocios (ej. perfil privilegiado tipo Fernando) → sí.
 * Se usa en el DETALLE del negocio y su hilo de comentarios, donde el guard por
 * asignación dejaba fuera a los perfiles con ver_otros_negocios (podían ver la fila
 * en la lista pero no abrirla).
 */
export async function puedeVerNegocioAsignado(
  userId: number, rol: string | null | undefined, asignadoA: number | null | undefined,
): Promise<boolean> {
  if (rol === 'admin') return true;
  if (asignadoA != null && Number(asignadoA) === Number(userId)) return true;
  const p = await permisosDeUsuario(userId, rol);
  if (!p.ver_otros_negocios) return false;
  const limite = await perfilesVisibles(userId, rol);
  return !limite || limite.includes(Number(asignadoA));
}

/** ¿El request tiene el permiso dado? (admin siempre sí). Verificado contra el JWT. */
export async function tienePermiso(req: NextRequest, permiso: Permiso): Promise<boolean> {
  const u = await getAuthedUser(req);
  if (!u) return false;
  if (permiso === 'reglas_ia') return esCA(u.id);   // nunca por ser admin
  if (u.rol === 'admin') return true;
  const p = await permisosDeUsuario(u.id, u.rol);
  return !!p[permiso];
}

/** ¿Es "CA" (reglas aprendidas de viabilidad)? Lee el permiso GUARDADO: ser admin no basta. */
export async function esCA(userId: number): Promise<boolean> {
  const p = await permisosCrudosDeUsuario(userId);
  return !!p.reglas_ia;
}

/** ¿Es el DUEÑO del sistema (superadmin)? Solo él puede cerrar o cancelar licitaciones a mano en Compras (decisión del dueño, 11-nov-2026). */
export async function esDueno(userId: number): Promise<boolean> {
  try {
    const [rows] = await pool.query("SELECT es_superadmin FROM usuarios WHERE id = ? AND activo = 1 LIMIT 1", [userId]);
    return Number((rows as any[])[0]?.es_superadmin) === 1;
  } catch { return false; }
}

// ─── Lock distribuido + rate-limit (best-effort sobre Upstash Redis) ─────────────
// Si Redis no está configurado (p.ej. notebook sin Upstash), TODO degrada a permitir:
// nunca bloqueamos al usuario por falta de infraestructura opcional.

function redisDisponible(): boolean {
  return !!(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

/**
 * Intenta tomar un lock con TTL. Devuelve true si lo tomó, false si ya estaba tomado.
 * Si Redis no está disponible o falla, devuelve true (no bloquea el flujo).
 */
export async function tomarLock(key: string, ttlSegundos = 300): Promise<boolean> {
  if (!redisDisponible()) return true;
  try {
    const { redis } = await import('@/app/lib/redis');
    // SET key value NX EX ttl → null si ya existía.
    const res = await redis.set(`lock:${key}`, '1', { nx: true, ex: ttlSegundos });
    return res === 'OK';
  } catch {
    return true; // ante fallo de infraestructura, no bloquear
  }
}

export async function liberarLock(key: string): Promise<void> {
  if (!redisDisponible()) return;
  try {
    const { redis } = await import('@/app/lib/redis');
    await redis.del(`lock:${key}`);
  } catch { /* best-effort */ }
}

/**
 * Rate-limit por ventana fija: máx `limite` peticiones por `ventanaSegundos`.
 * Devuelve true si la petición se permite. Si Redis no está disponible, permite.
 */
export async function permitido(key: string, limite: number, ventanaSegundos: number): Promise<boolean> {
  if (!redisDisponible()) return true;
  try {
    const { redis } = await import('@/app/lib/redis');
    const k = `rl:${key}`;
    const n = await redis.incr(k);
    if (n === 1) await redis.expire(k, ventanaSegundos);
    return n <= limite;
  } catch {
    return true;
  }
}
