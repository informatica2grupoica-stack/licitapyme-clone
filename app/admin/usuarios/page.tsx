'use client';

import { useState, useEffect } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { IconUsers as Users, IconPlus as Plus, IconShieldCheck as ShieldCheck, IconSettings as Settings, IconUser as User, IconCircleCheck as CheckCircle, IconCircleX as XCircle, IconLoader2 as Loader2, IconTrash as Trash2, IconEdit as Edit3, IconX as X, IconAlertCircle as AlertCircle, IconMail as Mail, IconLock as Lock, IconBriefcase as Briefcase, IconEye as Eye, IconEyeOff as EyeOff, IconCalendar as Calendar, IconWand as Sparkles, IconSchool as GraduationCap, IconPhone as Phone, IconId as IdCard, IconBadge as Badge, IconBrandWhatsapp as Whatsapp } from '@tabler/icons-react';
import { formatearRut, formatearTelefono } from '@/app/lib/perfil-datos';
import { TIPOS_AVISO, type TipoAviso } from '@/app/lib/whatsapp-avisos-core';
import { alertaAplicaAPerfil } from '@/app/lib/avisos-reglas';
import { useSession } from '@/app/lib/session-context';
import { useConfirm } from '@/app/components/ui/confirm';
import { useToast } from '@/app/components/ui/toast';
import { Select } from '@/app/components/ui/Select';
import { Switch } from '@/app/components/ui/Switch';
import { Encabezado, Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Tooltip } from '@/app/components/ui/Tooltip';

const ICONO = 'flex h-8 w-8 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 ';

interface Permisos {
  ver_otros_negocios?: boolean;
  fuera_de_metricas?: boolean; // cuenta demo o de prueba: no cuenta en el Dashboard
  perfiles_visibles?: number[]; // límite de «ver otros»: vacío = todos
  acceso_radar?: boolean;
  comentar_viabilidad?: boolean;
  exportar?: boolean;
  alertas_anexos?: boolean;
  aprobar_comercial?: boolean;
  entrega_proyectos?: boolean;
  viabilidad_automatica?: boolean;
  repartir_puente?: boolean;
  recibe_licitaciones?: boolean;
  compras?: boolean;
  compras_administracion?: boolean;
  compras_pagar?: boolean;
  compras_pagar_propios?: boolean;
  compras_pagos_ver?: boolean;
  compras_sin_pagos?: boolean;
  anexos_claude?: boolean;
  compras_bodega?: boolean;
  compras_todo?: boolean;
  solo_compras?: boolean;
  compras_ver?: boolean;
  compras_auditor?: boolean;
  costeo_editor?: boolean;
  costeo_ver?: boolean;
  auditor_tecnico?: boolean;
  auditor_compra?: boolean;
  auditor_aprobar?: boolean;
  anexos?: boolean;
  costeo_exportar?: boolean;
  costeo_agregar_fila?: boolean;
  costeo_agregar_gasto?: boolean;
  costeo_agregar_adicional?: boolean;
  costeo_editar_postulado?: boolean;
  reglas_ia?: boolean;
  chat_licitacion?: boolean;
  chat_global?: boolean;
  admin_usuarios?: boolean;
  admin_etiquetas?: boolean;
  admin_palabras_clave?: boolean;
  ver_descartadas?: boolean;
  analisis_licitacion?: boolean;
  dashboard_admin?: boolean;
  memoria_experiencia?: boolean;
  buscador_precios?: boolean;
  enriquecer_radar?: boolean;
  reasignar_negocios?: boolean;
  aprobar_linea_tecnica?: boolean;
  anexos_feedback?: boolean;
  config_empresa?: boolean;
  soporte_tecnico?: boolean;
  avisos_admin?: boolean;
  leer_portal_mp?: boolean;
  editar_otros_negocios?: boolean;
  retroceder_pipeline?: boolean;
  buscador_licitaciones?: boolean;
  ver_analizadas?: boolean;
  ver_historial?: boolean;
}

interface UsuarioAdmin {
  id: number;
  email: string;
  nombre: string | null;
  empresa: string | null;
  telefono?: string | null;
  rut?: string | null;
  cargo?: string | null;
  area?: string | null;
  tiene_foto?: boolean | number | null;
  rol: 'admin' | 'usuario' | 'externo';
  permisos?: Permisos | string | null;
  modo_principiante?: boolean | number | null;
  activo: boolean;
  ultimo_login: string | null;
  created_at: string;
}

type CategoriaPermiso = 'auditor' | 'acceso' | 'viabilidad' | 'gestion' | 'compras' | 'sistema';

// Grupos del modal (05-oct-2026, pedido explícito: "más específico para ir dándole los permisos").
// "Auditor y Anexos" va primero y a lo ancho: es lo que más se otorga a los asistentes.
const CATEGORIAS_PERMISOS: { key: CategoriaPermiso; label: string; resumen: string; icon: React.ElementType }[] = [
  { key: 'auditor',    label: 'Auditor y Anexos',       resumen: 'Trabajar una licitación por dentro: costeo, auditores, aprobación y anexos.', icon: ShieldCheck },
  { key: 'acceso',     label: 'Acceso y visibilidad',   resumen: 'Qué licitaciones y pantallas ve.', icon: Eye },
  { key: 'viabilidad', label: 'Viabilidad y alertas',   resumen: 'Análisis de viabilidad y avisos que recibe.', icon: Sparkles },
  { key: 'gestion',    label: 'Aprobaciones y reparto', resumen: 'Jefatura: aprobar negocios, repartir trabajo y entregas.', icon: Briefcase },
  { key: 'compras',    label: 'Compras',                resumen: 'Módulo de Compras de los negocios ganados.', icon: Briefcase },
  { key: 'sistema',    label: 'Administración y sistema', resumen: 'Lo que antes hacía solo un administrador: usuarios, empresa, líneas de negocio, pantallas de análisis y soporte técnico.', icon: Settings },
];

const CATALOGO_PERMISOS: { key: keyof Permisos; label: string; desc: string; categoria: CategoriaPermiso }[] = [
  // ── Auditor y Anexos ──
  { key: 'costeo_editor',       label: 'Costeo',                         desc: 'Ve y guarda la pestaña "Costeo" del negocio.', categoria: 'auditor' },
  { key: 'costeo_ver',          label: 'Costeo — solo ver',              desc: 'Ve la pestaña "Costeo" de cualquier negocio sin poder modificar nada (ni Costo REAL ni Links ni filas). Si tiene "Costeo" completo, ese manda.', categoria: 'auditor' },
  { key: 'costeo_exportar',    label: 'Exportar costeo a Excel',        desc: 'Botón "Exportar Excel" del Costeo digital (requiere también el permiso Costeo para abrir la pestaña).', categoria: 'auditor' },
  { key: 'costeo_agregar_fila',      label: 'Costeo: Agregar fila',           desc: 'Botón "Agregar fila" del Costeo digital: un ítem ofertado (con precio de venta). En Compras también lo guarda.', categoria: 'auditor' },
  { key: 'costeo_agregar_gasto',     label: 'Costeo: Agregar gasto extra',    desc: 'Botón "Agregar gasto extra": un costo que no se vendió (flete, horas extra). Suma al costo real.', categoria: 'auditor' },
  { key: 'costeo_agregar_adicional', label: 'Costeo: Agregar costo adicional', desc: 'Botón "Agregar costo adicional": se escribe el Costo total neto a mano; baja el margen y no se vende.', categoria: 'auditor' },
  { key: 'costeo_editar_postulado', label: 'Costeo: editar negocio postulado/adjudicado', desc: 'Puede seguir editando y guardando el Costeo digital cuando el negocio ya se postuló o adjudicó (normalmente queda congelado, de solo lectura). Requiere también el permiso Costeo.', categoria: 'auditor' },
  { key: 'auditor_tecnico',     label: 'Auditor Técnico',              desc: 'Ve y carga el checklist técnico/comercial y el comparador de fichas, Pre-postulación y Postulación. También puede "Enviar al Auditor" desde Documentos.', categoria: 'auditor' },
  { key: 'auditor_compra',      label: 'Auditor de Compra', desc: 'Ve y trabaja la pestaña "Auditor · compra y técnico" (opciones, links, precios, cotizaciones), Pre-postulación y Postulación.', categoria: 'auditor' },
  { key: 'auditor_aprobar',     label: 'Aprobar en el Auditor',          desc: 'Aprueba, observa o rechaza puntos y opciones del Auditor. En Aprobaciones ve solo esas opciones, nada comercial ni de Compras.', categoria: 'auditor' },
  { key: 'anexos',              label: 'Anexos (generar, separar, rellenar)', desc: 'Usa el creador de anexos en Documentos: separar, rellenar uno o todos, firmar y vista previa. Gasta IA.', categoria: 'auditor' },
  { key: 'anexos_claude',       label: 'Generar anexos con Claude',      desc: 'Botón «Generar con Claude» en Pre-postulación: hace los anexos en el servidor y permite elegir firma y timbre. Gasta IA.', categoria: 'auditor' },
  // ── Acceso y visibilidad ──
  { key: 'ver_otros_negocios',  label: 'Ver licitaciones de otros perfiles', desc: 'Sin esto solo ve las suyas y las sin asignar; no puede abrir (ni auditar) las asignadas a otro.', categoria: 'acceso' },
  { key: 'acceso_radar',        label: 'Radar',                          desc: 'Entra al Radar de licitaciones.', categoria: 'acceso' },
  { key: 'exportar',            label: 'Exportar a Excel',               desc: 'Descarga listados en Excel.', categoria: 'acceso' },
  { key: 'chat_licitacion',     label: 'Chat IA de la licitación',       desc: 'Burbuja de chat dentro de una licitación: responde sobre sus documentos, viabilidad, auditor, costeo y compras (solo las licitaciones que el usuario puede ver). Gasta IA.', categoria: 'acceso' },
  { key: 'chat_global',         label: 'Chat IA general',                desc: 'Burbuja de chat sobre TODAS las licitaciones: rankings, competencia y búsqueda por contenido en documentos, incluso de negocios de otros perfiles. Gasta IA.', categoria: 'acceso' },
  // ── Viabilidad y alertas ──
  { key: 'comentar_viabilidad', label: 'Corregir viabilidad',            desc: 'Comenta y corrige el análisis de viabilidad.', categoria: 'viabilidad' },
  { key: 'reglas_ia',           label: 'Reglas de la IA (CA)',           desc: 'Solo CA: crea las reglas que aprende la IA de viabilidad y entra a la pantalla de reglas (ver y desactivar). NO lo tiene un admin por serlo: otórgalo al Asesor y al superusuario.', categoria: 'viabilidad' },
  { key: 'viabilidad_automatica', label: 'Viabilidad automática',        desc: 'Piloto: sus licitaciones asignadas se analizan solas, sin apretar "Analizar".', categoria: 'viabilidad' },
  { key: 'alertas_anexos',      label: 'Alertas de etapa ANEXOS',        desc: 'Recibe campana y correo cuando una licitación pasa a ANEXOS.', categoria: 'viabilidad' },
  // ── Aprobaciones y reparto ──
  { key: 'aprobar_comercial',   label: 'Jefe de ventas (aprobar Información Comercial)', desc: 'Bandeja de Aprobaciones, aprobar en el Auditor y acceso a Compras como jefatura.', categoria: 'gestion' },
  { key: 'repartir_puente',     label: 'Puente (repartir trabajo)',      desc: 'Empuja licitaciones del Radar al Puente y las reparte entre perfiles.', categoria: 'gestion' },
  { key: 'recibe_licitaciones', label: 'Recibe licitaciones (aparece en el Puente)', desc: 'Trabaja licitaciones: aparece en «Repartir a» del Puente. Sirve también para un admin. Si nunca se toca, aparece salvo que esté encerrado en Compras o sea externo.', categoria: 'gestion' },
  { key: 'entrega_proyectos',   label: 'Entrega de Proyectos',          desc: 'Recibe el aviso cuando ganamos y debe acusar recibo del proyecto.', categoria: 'gestion' },
  // ── Compras ──
  { key: 'compras',             label: 'Encargado de Compras',           desc: 'Entra al pool de asignación de negocios ganados y opera todo el negocio.', categoria: 'compras' },
  { key: 'compras_administracion', label: 'Administración (pagos/facturación)', desc: 'Solo el Proceso Administrativo: OC emitida, pago, anticipo, factura, carpeta y fondos.', categoria: 'compras' },
  { key: 'compras_pagar',       label: 'Subir los pagos de todos',       desc: '«Pagos por hacer» completo: sube al banco o rechaza los pagos de cualquier persona, y registra pagos a mano. Todo admin ya puede.', categoria: 'compras' },
  { key: 'compras_pagar_propios', label: 'Subir sus propios pagos',      desc: 'Sube al banco los pagos que esa persona manda. No ve los de otros, ni registra pagos a mano.', categoria: 'compras' },
  { key: 'compras_pagos_ver',   label: 'Ver pagos y conciliación (solo lectura)', desc: 'Ve todo el ciclo del pago («Pagos por hacer», «Conciliación» y los pagos de cada licitación) sin hacer nada: no manda a pago, no sube, no rechaza, no busca en el banco ni registra. Vale aunque tenga todo Compras. Si además sube pagos, manda ese permiso.', categoria: 'compras' },
  { key: 'compras_sin_pagos',   label: 'Sin pagos (restricción)',        desc: 'Opera Compras, pero no puede mandar a pago, subir pagos ni buscarlos en el banco. Vale también para un administrador, que además deja de ver la Conciliación. A un usuario, quítale también «Administración».', categoria: 'compras' },
  { key: 'compras_bodega',      label: 'Bodega',                         desc: 'Solo la verificación física de la entrega.', categoria: 'compras' },
  // ÚNICO permiso que se muestra también a un admin (ver el comentario largo en app/lib/api-auth.ts).
  { key: 'compras_todo',        label: 'Todo el módulo de Compras',      desc: 'Ve y opera Compras completo (si no, solo los negocios donde es encargado). Todo admin ya lo tiene.', categoria: 'compras' },
  { key: 'compras_ver',         label: 'Compras solo lectura',           desc: 'Ve Compras, Proyectos, Órdenes de compra, Proveedores y Fleteros sin poder modificar.', categoria: 'compras' },
  { key: 'compras_auditor',     label: 'Auditor de Compras (perfil)',    desc: 'Opera Compras desde que se aprueba la compra (directa o cuadro): crea SKU, emite OC, logística, entrega y cierre. No ve Tareas ni Costeo y auditoría; el costeo digital («Ver costeo») lo ve solo lectura. Ve Proveedores, Proyectos y OC.', categoria: 'compras' },
  // Restricción, no privilegio: no se activa con "Activar todo".
  // ── Administración y sistema (23-nov-2026) ──
  { key: 'admin_usuarios', label: 'Administrar usuarios y permisos', desc: 'Menú «Administrar usuarios»: crear, editar, activar/desactivar y borrar usuarios, darles o quitarles permisos y elegir qué avisos de WhatsApp recibe cada uno. Ojo: con esto puede darse cualquier permiso a sí mismo; entrégalo solo a quien administra al equipo.', categoria: 'sistema' },
  { key: 'config_empresa', label: 'Configurar Mi empresa', desc: 'Mi empresa: perfil y datos de la empresa, firmas y representantes, cuentas de correo y conexiones (Mercado Público, Obuma, WhatsApp) y las etapas propias del negocio.', categoria: 'sistema' },
  { key: 'admin_etiquetas', label: 'Líneas de negocio', desc: 'Menú «Líneas de negocio»: crear, renombrar y borrar las líneas, y ponérselas a los negocios.', categoria: 'sistema' },
  { key: 'admin_palabras_clave', label: 'Palabras clave del Radar', desc: 'Radar: crear, editar y borrar las palabras clave con que el sistema busca licitaciones nuevas. Cambiarlas cambia lo que le llega a todo el equipo.', categoria: 'sistema' },
  { key: 'reasignar_negocios', label: 'Reasignar negocios y encargados', desc: 'Cambiar el responsable de un negocio ya asignado, y cambiar el encargado de Compras de un negocio que ya tiene uno. (Asignar el primer encargado lo hace el Jefe de ventas.)', categoria: 'sistema' },
  { key: 'aprobar_linea_tecnica', label: 'Aprobar líneas con causales abiertas', desc: 'Aprobar una línea técnica aunque el comparador de fichas deje causales de inadmisibilidad abiertas o pendientes. Sin esto, esa línea no se puede aprobar hasta cerrarlas.', categoria: 'sistema' },
  { key: 'editar_otros_negocios', label: 'Modificar negocios de otros perfiles', desc: 'Cambiar datos, estado y etapa de negocios asignados a otra persona. Sin esto, solo modifica los suyos.', categoria: 'sistema' },
  { key: 'retroceder_pipeline', label: 'Retroceder etapas del pipeline', desc: 'Mover un negocio hacia atrás, quitarle la etapa o sacarlo de «Descartada». Sin esto, solo puede avanzarlo o descartarlo.', categoria: 'sistema' },
  { key: 'buscador_licitaciones', label: 'Buscador de licitaciones', desc: 'Pantalla «Buscador» (inicio) y la búsqueda rápida ⌘K: buscar licitaciones en todo Mercado Público.', categoria: 'sistema' },
  { key: 'ver_analizadas', label: 'Ver Analizadas', desc: 'Pantalla «Analizadas»: el análisis de viabilidad de todos los negocios del equipo.', categoria: 'sistema' },
  { key: 'ver_historial', label: 'Historial de actividad', desc: 'Pantalla «Historial»: quién hizo qué en el sistema, de todo el equipo.', categoria: 'sistema' },
  { key: 'ver_descartadas', label: 'Ver Descartadas', desc: 'Pantalla «Descartadas»: todas las licitaciones que el equipo descartó, quién las descartó, el motivo y la fecha.', categoria: 'sistema' },
  { key: 'analisis_licitacion', label: 'Análisis de licitación', desc: 'Pantalla «Análisis de licitación»: estadísticas por perfil (KPIs, gráficos, tasa de adjudicación) y la lista de sus licitaciones.', categoria: 'sistema' },
  { key: 'dashboard_admin', label: 'Dashboard de administrador', desc: 'Dashboard con el panorama de TODO el equipo en vez de la vista personal.', categoria: 'sistema' },
  { key: 'leer_portal_mp', label: 'Leer el portal de Mercado Público', desc: 'Forzar ahora la lectura del portal: ofertas de la competencia, apertura y documentos del acta de adjudicación. Es una operación cara contra Mercado Público.', categoria: 'sistema' },
  { key: 'enriquecer_radar', label: 'Enriquecer el Radar', desc: 'Lanzar el enriquecimiento masivo de todas las licitaciones activas (ítems, categoría, descripción). Gasta llamadas a Mercado Público.', categoria: 'sistema' },
  { key: 'buscador_precios', label: 'Buscador de precios', desc: 'Buscador de precios de mercado: un producto o una cotización por lote, para costeo y re-precio.', categoria: 'sistema' },
  { key: 'memoria_experiencia', label: 'Casos de experiencia', desc: 'Memoria de experiencia (OC ↔ factura): cargar, actualizar y borrar casos.', categoria: 'sistema' },
  { key: 'anexos_feedback', label: 'Enseñar al motor de anexos', desc: 'Corregir una casilla que el motor de anexos llenó mal: la corrección se convierte en regla para los análisis futuros de todo el equipo.', categoria: 'sistema' },
  { key: 'soporte_tecnico', label: 'Soporte técnico', desc: 'Bandeja de reportes de error de todos, prueba de correo (SMTP) y la conexión de WhatsApp (QR y cola de avisos).', categoria: 'sistema' },
  { key: 'fuera_de_metricas', label: 'No contar en las métricas', desc: 'Para cuentas de demostración o de prueba: sus negocios y descartes no entran en las cifras del Dashboard.', categoria: 'sistema' },
  { key: 'avisos_admin', label: 'Recibir avisos de administrador', desc: 'Recibe los avisos y resúmenes dirigidos al grupo «administrador» (por ejemplo el resumen global de la empresa).', categoria: 'sistema' },
  { key: 'solo_compras',        label: 'Encerrar en Compras (restricción)', desc: 'Su menú queda limitado a los módulos de Compras. Úsalo junto con los permisos de arriba.', categoria: 'compras' },
];

/** Permisos que "Activar todo" del grupo enciende/apaga (deja fuera las restricciones). */
const clavesDeGrupo = (cat: CategoriaPermiso) =>
  CATALOGO_PERMISOS.filter(p => p.categoria === cat && p.key !== 'solo_compras' && p.key !== 'compras_sin_pagos' && p.key !== 'compras_auditor' && p.key !== 'fuera_de_metricas').map(p => p.key);

const CLAVE_COMPRAS_TODO: keyof Permisos = 'compras_todo';

function parsePermisos(p: Permisos | string | null | undefined): Permisos {
  if (!p) return {};
  if (typeof p === 'string') { try { return JSON.parse(p) || {}; } catch { return {}; } }
  return p;
}

// ─── Modal para editar permisos de un usuario ──────────────────────────────
function ModalPermisos({ usuario, equipo, onGuardado, onCerrar }: {
  usuario: UsuarioAdmin; equipo: UsuarioAdmin[]; onGuardado: () => void; onCerrar: () => void;
}) {
  const [permisos, setPermisos] = useState<Permisos>(parsePermisos(usuario.permisos));
  const [modoPrincipiante, setModoPrincipiante] = useState(!!usuario.modo_principiante);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Avisos por WhatsApp de este perfil (tabla aparte, no son permisos): null = aún no cargados o sin migración 178.
  const [avisos, setAvisos] = useState<Record<TipoAviso, boolean> | null>(null);
  const [aviso, setAviso] = useState<{ telefono: string | null; activo: boolean; falla?: string } | null>(null);
  useEffect(() => {
    fetch(`/api/admin/whatsapp/avisos?usuario=${usuario.id}`).then(async r => {
      const j = await r.json();
      if (!r.ok) { setAviso({ telefono: null, activo: true, falla: j.error }); return; }
      setAvisos(j.avisos); setAviso({ telefono: j.telefono, activo: j.activo });
    }).catch(() => {});
  }, [usuario.id]);

  // `recibe_licitaciones` sin fijar equivale a «sí» salvo Compras-encerrado/externo (misma regla que el Puente).
  const valor = (k: keyof Permisos) =>
    k === 'recibe_licitaciones' && permisos[k] === undefined
      ? usuario.rol !== 'externo' && !permisos.solo_compras && !permisos.compras_auditor
      : !!permisos[k];
  const toggle = (k: keyof Permisos) => setPermisos(p => ({ ...p, [k]: !valor(k) }));
  const fijarGrupo = (cat: CategoriaPermiso, valor: boolean) =>
    setPermisos(p => ({ ...p, ...Object.fromEntries(clavesDeGrupo(cat).map(k => [k, valor])) }));

  const guardar = async () => {
    setCargando(true); setError(null);
    try {
      const res = await fetch('/api/admin/usuarios', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: usuario.id, permisos, modoPrincipiante }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'No se pudo guardar (¿falta la migración 28?)'); return; }
      if (avisos) {
        const rw = await fetch('/api/admin/whatsapp/avisos', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: usuario.id, avisos }) });
        if (!rw.ok) { setError((await rw.json()).error || 'Los permisos se guardaron, pero no los avisos de WhatsApp'); return; }
      }
      onGuardado();
    } catch { setError('Error de conexión'); }
    finally { setCargando(false); }
  };

  const iniciales = (usuario.nombre || usuario.email)[0].toUpperCase();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 overlay-in">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-flotante w-full max-w-6xl max-h-[92vh] flex flex-col modal-in">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-linea dark:border-slate-800 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full bg-teal-600 flex items-center justify-center text-white text-xs font-semibold flex-shrink-0">
              {iniciales}
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-tinta dark:text-slate-100 text-base leading-tight">Permisos</h3>
              <p className="text-xs text-tinta-2 dark:text-slate-400 truncate">{usuario.nombre || usuario.email}</p>
            </div>
          </div>
          <button onClick={onCerrar} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors flex-shrink-0">
            <X size={18} className="text-tinta-2 dark:text-slate-400" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="flex items-center gap-2 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 text-sm px-4 py-3 rounded-lg">
              <AlertCircle size={15} /> {error}
            </div>
          )}

          {usuario.rol === 'admin' ? (
            <>
              <p className="text-xs text-tinta-2 dark:text-slate-400">El resto de los permisos granulares no aplica: un admin ya los tiene todos implícitos. Las excepciones son Compras, «Recibe licitaciones» (quién aparece en el Puente) y «Sin pagos», que también le quita los pagos a un admin.</p>
              <div className="rounded-xl border border-linea dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 p-3">
                <div className="flex items-center gap-1.5 mb-1 text-xs font-semibold text-tinta-2 dark:text-slate-400">
                  <Briefcase size={12} /> Flujo comercial
                </div>
                <div className="divide-y divide-linea dark:divide-slate-800">
                  {CATALOGO_PERMISOS.filter(p => p.key === CLAVE_COMPRAS_TODO || p.key === 'recibe_licitaciones' || p.key === 'compras_sin_pagos').map(p => (
                    <div key={p.key} className="flex items-start justify-between gap-2 py-2.5">
                      <span className="min-w-0">
                        <span className="block text-[12.5px] font-medium text-tinta dark:text-slate-100 leading-snug">{p.label}</span>
                        <span className="block text-xs text-tinta-2 dark:text-slate-400 leading-snug mt-0.5">{p.desc}</span>
                      </span>
                      <Switch checked={valor(p.key)} onChange={() => toggle(p.key)} label={p.label} />
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-tinta-2 dark:text-slate-400">Activa lo que este usuario podrá hacer. Sin permisos, solo ve sus licitaciones asignadas.</p>
              <div className="grid grid-cols-1 @4xl:grid-cols-2 gap-4">
                {CATEGORIAS_PERMISOS.map(cat => {
                  const claves = clavesDeGrupo(cat.key);
                  const activos = claves.filter(k => valor(k)).length;
                  const todos = activos === claves.length;
                  const destacado = cat.key === 'auditor';
                  return (
                    <div key={cat.key} className={`rounded-xl border p-4 ${destacado
                      ? '@4xl:col-span-2 border-blue-200 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/[0.06]'
                      : 'border-linea dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40'}`}>
                      <div className="flex items-start justify-between gap-3 mb-1">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[15px] font-semibold text-tinta dark:text-slate-100">
                            <cat.icon size={17} className={destacado ? 'text-teal-600 dark:text-teal-400' : 'text-tinta-2 dark:text-slate-400'} />
                            {cat.label}
                            <span className="text-xs font-medium text-tinta-2 dark:text-slate-400">{activos} de {claves.length}</span>
                          </div>
                          <p className="text-[13px] text-tinta-2 dark:text-slate-400 mt-0.5">{cat.resumen}</p>
                        </div>
                        <button type="button" onClick={() => fijarGrupo(cat.key, !todos)}
                          className={`flex-shrink-0 px-3 py-1.5 rounded-lg text-[13px] font-semibold transition-colors ${todos
                            ? 'border border-linea dark:border-slate-800 text-tinta-2 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800'
                            : destacado ? 'bg-teal-600 hover:bg-teal-700 text-white' : 'border border-blue-200 dark:border-blue-500/30 text-teal-700 dark:text-teal-300 hover:bg-blue-50 dark:hover:bg-blue-500/10'}`}>
                          {todos ? 'Quitar todo' : destacado ? 'Dar acceso completo al Auditor' : 'Activar todo'}
                        </button>
                      </div>
                      {cat.key === 'compras' && (
                        <div className="flex items-center justify-between gap-3 rounded-lg border border-teal-200 dark:border-teal-500/30 bg-teal-50/60 dark:bg-teal-500/[0.06] px-3 py-2 mb-2">
                          <span className="text-[12.5px] text-teal-900 dark:text-teal-200 leading-snug"><b>Perfil Auditor de Compras:</b> opera desde la aprobación de la compra hasta el cierre, encerrado en Compras.</span>
                          <button type="button" onClick={() => setPermisos(p => ({ ...p, compras_auditor: !p.compras_auditor, solo_compras: !p.compras_auditor }))}
                            className="flex-shrink-0 px-3 py-1.5 rounded-lg text-[13px] font-semibold bg-teal-600 hover:bg-teal-700 text-white">
                            {permisos.compras_auditor ? 'Quitar perfil' : 'Aplicar perfil'}
                          </button>
                        </div>
                      )}
                      <div className={`grid gap-x-6 ${destacado ? '@2xl:grid-cols-2' : ''}`}>
                        {CATALOGO_PERMISOS.filter(p => p.categoria === cat.key).map(p => (
                          <div key={p.key} className="flex items-start justify-between gap-3 py-3 border-t border-linea dark:border-white/[0.06]">
                            <span className="min-w-0">
                              <span className="block text-sm font-semibold text-tinta dark:text-slate-100 leading-snug">{p.label}</span>
                              <span className="block text-[12.5px] text-tinta-2 dark:text-slate-400 leading-snug mt-0.5">{p.desc}</span>
                            </span>
                            <Switch checked={valor(p.key)} onChange={() => toggle(p.key)} label={p.label} />
                          </div>
                        ))}
                      </div>
                      {cat.key === 'acceso' && valor('ver_otros_negocios') && (
                        <fieldset className="border-t border-linea dark:border-white/[0.06] pt-3">
                          <legend className="sr-only">Perfiles que puede ver</legend>
                          <span className="block text-sm font-semibold text-tinta dark:text-slate-100">Ver solo estos perfiles</span>
                          <span className="block text-[12.5px] text-tinta-2 dark:text-slate-400 mt-0.5">Sin ninguno marcado ve a todos. Con marcas, ve lo suyo y lo de ellos.</span>
                          <div className="grid gap-x-4 gap-y-1.5 grid-cols-2 mt-2">
                            {equipo.filter(u => u.id !== usuario.id && (u.activo || permisos.perfiles_visibles?.includes(u.id))).map(u => (
                              <label key={u.id} className="flex items-center gap-2 text-[13px] text-tinta dark:text-slate-100 cursor-pointer">
                                <input type="checkbox" className="h-4 w-4 accent-teal-600"
                                  checked={!!permisos.perfiles_visibles?.includes(u.id)}
                                  onChange={e => setPermisos(p => ({ ...p, perfiles_visibles: e.target.checked
                                    ? [...(p.perfiles_visibles || []), u.id]
                                    : (p.perfiles_visibles || []).filter(x => x !== u.id) }))} />
                                <span className="truncate">{u.nombre || u.email}</span>
                              </label>
                            ))}
                          </div>
                        </fieldset>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {aviso && !aviso.falla && avisos && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-500/[0.05] p-3">
              <div className="flex items-center gap-1.5 mb-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <Whatsapp size={12} /> Avisos por WhatsApp
              </div>
              <p className="text-xs text-tinta-2 dark:text-slate-400 leading-snug mb-1">
                {usuario.rol === 'externo'
                  ? 'Recibe estos avisos solo de las licitaciones que tiene asignadas.'
                  : 'Cada aviso le llega solo si le corresponde por su cargo (encargado de la licitación, administrador, Área Compras o Mercado Público) y lo tiene activado aquí.'}
                {' '}Se envían al celular de su perfil{aviso.telefono ? <> (<b>{formatearTelefono(aviso.telefono)}</b>)</> : ''}.
              </p>
              {!aviso.telefono && <p className="text-xs font-semibold text-amber-600 mb-1">Este perfil no tiene un celular válido: sin él no recibirá avisos. Se agrega en Mi perfil.</p>}
              {!aviso.activo && <p className="text-xs font-semibold text-amber-600 mb-1">La cuenta está desactivada: no recibirá avisos.</p>}
              <div className="divide-y divide-linea dark:divide-slate-800">
                {TIPOS_AVISO.filter(t => alertaAplicaAPerfil(t.tipo, { rol: usuario.rol, area: usuario.area, avisosAdmin: !!parsePermisos(usuario.permisos).avisos_admin })).map(t => (
                  <div key={t.tipo} className="flex items-start justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-medium text-tinta dark:text-slate-100">{t.label}</span>
                      <span className="block text-xs text-tinta-2 dark:text-slate-400 mt-0.5 leading-snug">{t.desc}</span>
                    </span>
                    <Switch checked={avisos[t.tipo]} onChange={() => setAvisos(a => a && ({ ...a, [t.tipo]: !a[t.tipo] }))} label={t.label} />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-linea dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 p-3">
            <div className="flex items-center gap-1.5 mb-1 text-xs font-semibold text-tinta-2 dark:text-slate-400">
              <GraduationCap size={12} /> Onboarding
            </div>
            <div className="flex items-start justify-between gap-3 py-1.5">
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium text-tinta dark:text-slate-100">Modo principiante</span>
                <span className="block text-xs text-tinta-2 dark:text-slate-400 mt-0.5 leading-snug">
                  Al abrir un análisis, ve primero solo la Tarjeta de Decisión (resumen); el detalle completo queda a un clic. El propio usuario puede salir de este modo desde ahí.
                </span>
              </span>
              <Switch checked={modoPrincipiante} onChange={() => setModoPrincipiante(v => !v)} label="Modo principiante" />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex gap-3 px-6 py-4 border-t border-linea dark:border-slate-800 flex-shrink-0">
          <button onClick={onCerrar} className="flex-1 py-2 border border-linea dark:border-slate-800 text-tinta-2 dark:text-slate-400 rounded-lg text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">Cancelar</button>
          <button onClick={guardar} disabled={cargando}
            className="flex-1 py-2 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors">
            {cargando ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} Guardar permisos
          </button>
        </div>
      </div>
    </div>
  );
}

interface FormNuevo {
  telefono: string;
  rut: string;
  cargo: string;
  area: string;
  email: string;
  password: string;
  nombre: string;
  empresa: string;
  rol: 'admin' | 'usuario' | 'externo';
}

// ─── Modal para crear usuario ──────────────────────────────────────────────
function ModalNuevoUsuario({
  onCreado,
  onCerrar,
}: {
  onCreado: () => void;
  onCerrar: () => void;
}) {
  const [form, setForm] = useState<FormNuevo>({ email: '', password: '', nombre: '', empresa: '', rol: 'usuario', telefono: '', rut: '', cargo: '', area: '' });
  const [mostrarPass, setMostrarPass] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCargando(true);
    try {
      const res = await fetch('/api/admin/usuarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error); return; }
      onCreado();
    } catch { setError('Error de conexión'); }
    finally { setCargando(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 overlay-in">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-flotante w-full max-w-2xl modal-in">
        <div className="flex items-center justify-between px-6 py-4 border-b border-linea dark:border-slate-800">
          <h3 className="font-semibold text-tinta dark:text-slate-100 text-lg">Nuevo usuario</h3>
          <button onClick={onCerrar} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors">
            <X size={18} className="text-tinta-2 dark:text-slate-400" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="flex items-center gap-2 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 text-sm px-4 py-3 rounded-lg">
              <AlertCircle size={15} /> {error}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Nombre</label>
            <div className="relative">
              <User size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
              <input type="text" value={form.nombre} onChange={e => setForm(p => ({ ...p, nombre: e.target.value }))}
                placeholder="Juan Pérez" className="w-full pl-8 pr-3 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Empresa</label>
            <div className="relative">
              <Briefcase size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
              <input type="text" value={form.empresa} onChange={e => setForm(p => ({ ...p, empresa: e.target.value }))}
                placeholder="Mi Empresa SpA" className="w-full pl-8 pr-3 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Email *</label>
            <div className="relative">
              <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
              <input type="email" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
                placeholder="usuario@empresa.cl" required className="w-full pl-8 pr-3 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {([
              { k: 'telefono', label: 'Teléfono', icon: Phone, ph: '+56 9 1234 5678', type: 'tel' },
              { k: 'rut', label: 'RUT', icon: IdCard, ph: '12.345.678-5', type: 'text' },
              { k: 'cargo', label: 'Cargo', icon: Badge, ph: 'Ejecutivo comercial', type: 'text' },
              { k: 'area', label: 'Área', icon: Briefcase, ph: 'Compras', type: 'text' },
            ] as const).map(({ k, label, icon: Icon, ph, type }) => (
              <div key={k}>
                <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">{label}</label>
                <div className="relative">
                  <Icon size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
                  <input type={type} value={form[k]} onChange={e => setForm(p => ({ ...p, [k]: e.target.value }))}
                    placeholder={ph} maxLength={k === 'cargo' || k === 'area' ? 100 : 20}
                    className="w-full pl-8 pr-3 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
                </div>
              </div>
            ))}
          </div>
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Contraseña *</label>
            <div className="relative">
              <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
              <input type={mostrarPass ? 'text' : 'password'} value={form.password} onChange={e => setForm(p => ({ ...p, password: e.target.value }))}
                placeholder="Mín. 8 caracteres" required minLength={8}
                className="w-full pl-8 pr-9 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
              <button type="button" onClick={() => setMostrarPass(!mostrarPass)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-tinta-2 hover:text-tinta">
                {mostrarPass ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Rol</label>
            <Select value={form.rol} onChange={v => setForm(p => ({ ...p, rol: v as any }))}
              options={[
                { value: 'usuario', label: 'Usuario' },
                { value: 'externo', label: 'Trabajador externo', description: 'Acceso restringido a lo asignado' },
                { value: 'admin', label: 'Administrador' },
              ]} />
            {form.rol === 'externo' && (
              <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Solo ve las licitaciones que le asignes; sin logo, sin dashboard, sin buscador. Puede correr la viabilidad pero no re-analizar.</p>
            )}
          </div>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onCerrar}
              className="flex-1 py-2 border border-linea dark:border-slate-800 text-tinta-2 dark:text-slate-400 rounded-lg text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={cargando || !form.email || !form.password}
              className="flex-1 py-2 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white rounded-lg text-sm font-semibold transition-colors flex items-center justify-center gap-1.5">
              {cargando ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              Crear usuario
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Modal para editar usuario (datos + resetear contraseña) ────────────────
function ModalEditarUsuario({ usuario, onGuardado, onCerrar }: {
  usuario: UsuarioAdmin; onGuardado: () => void; onCerrar: () => void;
}) {
  const [form, setForm] = useState({
    nombre: usuario.nombre || '',
    empresa: usuario.empresa || '',
    email: usuario.email,
    rol: usuario.rol,
    telefono: formatearTelefono(usuario.telefono),
    rut: formatearRut(usuario.rut),
    cargo: usuario.cargo || '',
    area: usuario.area || '',
  });
  const [password, setPassword] = useState('');           // vacío = no cambiar la clave
  const [mostrarPass, setMostrarPass] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password && password.length < 8) { setError('La contraseña debe tener al menos 8 caracteres'); return; }
    setCargando(true);
    try {
      const body: any = { id: usuario.id, nombre: form.nombre, empresa: form.empresa, email: form.email, rol: form.rol };
      // Solo si cambió algo: un PATCH con estos campos exige la migración 125.
      if (form.telefono !== formatearTelefono(usuario.telefono)) body.telefono = form.telefono;
      if (form.rut !== formatearRut(usuario.rut)) body.rut = form.rut;
      if (form.cargo !== (usuario.cargo || '')) body.cargo = form.cargo;
      if (form.area !== (usuario.area || '')) body.area = form.area;
      if (password) body.password = password;  // solo se envía si el admin escribió una clave
      const res = await fetch('/api/admin/usuarios', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'No se pudo guardar'); return; }
      onGuardado();
    } catch { setError('Error de conexión'); }
    finally { setCargando(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 overlay-in">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-flotante w-full max-w-2xl modal-in">
        <div className="flex items-center justify-between px-6 py-4 border-b border-linea dark:border-slate-800">
          <h3 className="font-semibold text-tinta dark:text-slate-100 text-lg">Editar usuario</h3>
          <button onClick={onCerrar} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors">
            <X size={18} className="text-tinta-2 dark:text-slate-400" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="flex items-center gap-2 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 text-sm px-4 py-3 rounded-lg">
              <AlertCircle size={15} /> {error}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Nombre</label>
            <div className="relative">
              <User size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
              <input type="text" value={form.nombre} onChange={e => setForm(p => ({ ...p, nombre: e.target.value }))}
                placeholder="Juan Pérez" className="w-full pl-8 pr-3 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Empresa</label>
            <div className="relative">
              <Briefcase size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
              <input type="text" value={form.empresa} onChange={e => setForm(p => ({ ...p, empresa: e.target.value }))}
                placeholder="Mi Empresa SpA" className="w-full pl-8 pr-3 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Email *</label>
            <div className="relative">
              <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
              <input type="email" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
                required className="w-full pl-8 pr-3 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {([
              { k: 'telefono', label: 'Teléfono', icon: Phone, ph: '+56 9 1234 5678', type: 'tel' },
              { k: 'rut', label: 'RUT', icon: IdCard, ph: '12.345.678-5', type: 'text' },
              { k: 'cargo', label: 'Cargo', icon: Badge, ph: 'Ejecutivo comercial', type: 'text' },
              { k: 'area', label: 'Área', icon: Briefcase, ph: 'Compras', type: 'text' },
            ] as const).map(({ k, label, icon: Icon, ph, type }) => (
              <div key={k}>
                <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">{label}</label>
                <div className="relative">
                  <Icon size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
                  <input type={type} value={form[k]} onChange={e => setForm(p => ({ ...p, [k]: e.target.value }))}
                    placeholder={ph} maxLength={k === 'cargo' || k === 'area' ? 100 : 20}
                    className="w-full pl-8 pr-3 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
                </div>
              </div>
            ))}
          </div>
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Rol</label>
            <Select value={form.rol} onChange={v => setForm(p => ({ ...p, rol: v as any }))}
              options={[
                { value: 'usuario', label: 'Usuario' },
                { value: 'externo', label: 'Trabajador externo', description: 'Acceso restringido a lo asignado' },
                { value: 'admin', label: 'Administrador' },
              ]} />
          </div>
          <div>
            <label className="block text-sm font-medium text-tinta-2 dark:text-slate-400 mb-1">Nueva contraseña</label>
            <div className="relative">
              <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 dark:text-slate-400" />
              <input type={mostrarPass ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}
                placeholder="Dejar en blanco para no cambiarla" minLength={8}
                className="w-full pl-8 pr-9 py-2 border border-linea dark:border-slate-800 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none" />
              <button type="button" onClick={() => setMostrarPass(!mostrarPass)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-tinta-2 hover:text-tinta">
                {mostrarPass ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Solo se cambia si escribes una clave nueva (mín. 8 caracteres).</p>
          </div>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onCerrar}
              className="flex-1 py-2 border border-linea dark:border-slate-800 text-tinta-2 dark:text-slate-400 rounded-lg text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">Cancelar</button>
            <button type="submit" disabled={cargando || !form.email}
              className="flex-1 py-2 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white rounded-lg text-sm font-semibold transition-colors flex items-center justify-center gap-1.5">
              {cargando ? <Loader2 size={14} className="animate-spin" /> : <Edit3 size={14} />} Guardar cambios
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Página principal ──────────────────────────────────────────────────────
export default function AdminUsuariosPage() {
  const { usuario } = useSession();
  const [usuarios, setUsuarios] = useState<UsuarioAdmin[]>([]);
  const [cargando, setCargando] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [accionando, setAccionando] = useState<number | null>(null);
  const confirmar = useConfirm();
  const toast = useToast();
  const [permisosUser, setPermisosUser] = useState<UsuarioAdmin | null>(null);
  const [editUser, setEditUser] = useState<UsuarioAdmin | null>(null);

  const cargarUsuarios = async () => {
    setCargando(true);
    try {
      const res = await fetch('/api/admin/usuarios');
      const data = await res.json();
      if (data.success) setUsuarios(data.usuarios);
    } catch (e) { console.error('[admin/usuarios] no se pudo cargar la lista:', e); }
    finally { setCargando(false); }
  };

  useEffect(() => { cargarUsuarios(); }, []);

  const toggleActivo = async (u: UsuarioAdmin) => {
    setAccionando(u.id);
    try {
      const res = await fetch('/api/admin/usuarios', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: u.id, activo: !u.activo }),
      });
      if (!res.ok) throw new Error();
      toast.success(u.activo ? 'Usuario desactivado' : 'Usuario activado');
      await cargarUsuarios();
    } catch { toast.error('No se pudo cambiar el estado del usuario'); }
    finally { setAccionando(null); }
  };

  const eliminar = async (u: UsuarioAdmin) => {
    const ok = await confirmar({
      titulo: `¿Eliminar a ${u.nombre || u.email}?`,
      mensaje: 'Esta acción no se puede deshacer.',
      confirmarLabel: 'Eliminar',
      peligro: true,
    });
    if (!ok) return;
    setAccionando(u.id);
    try {
      const res = await fetch(`/api/admin/usuarios?id=${u.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      toast.info('Usuario eliminado');
      await cargarUsuarios();
    } catch { toast.error('No se pudo eliminar el usuario'); }
    finally { setAccionando(null); }
  };

  const formatFecha = (f: string | null) => {
    if (!f) return 'Nunca';
    return new Date(f).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  return (
    <AppLayout breadcrumb={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Usuarios' }]}>
      <div className="@container p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto">
        <Encabezado
          titulo="Administración de usuarios"
          descripcion={cargando ? 'Cargando usuarios…' : usuarios.length + ' usuario' + (usuarios.length !== 1 ? 's' : '') + ' registrado' + (usuarios.length !== 1 ? 's' : '')}
          acciones={<Boton variante="primario" onClick={() => setShowModal(true)} icono={<Plus size={16} stroke={1.75} />}>Nuevo usuario</Boton>}
        />

        {/* Tabla */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-linea dark:border-slate-800 shadow-tarjeta overflow-hidden">
          {cargando ? (
            <div className="space-y-2 p-4">{[1, 2, 3, 4, 5].map(i => <Esqueleto key={i} className="h-11 rounded-lg" />)}</div>
          ) : usuarios.length === 0 ? (
            <div className="p-5"><Vacio icono={<Users size={28} stroke={1.75} />} titulo="No hay usuarios registrados" texto="Crea el primero con «Nuevo usuario»." /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-linea dark:border-slate-800">
                    <th className="px-4 h-10 text-left text-[11px] font-medium text-tinta-2 dark:text-slate-400">Usuario</th>
                    <th className="px-4 h-10 text-left text-[11px] font-medium text-tinta-2 dark:text-slate-400">Empresa</th>
                    <th className="px-4 h-10 text-left text-[11px] font-medium text-tinta-2 dark:text-slate-400">Rol</th>
                    <th className="px-4 h-10 text-left text-[11px] font-medium text-tinta-2 dark:text-slate-400">Estado</th>
                    <th className="px-4 h-10 text-left text-[11px] font-medium text-tinta-2 dark:text-slate-400">Último acceso</th>
                    <th className="px-4 h-10 text-left text-[11px] font-medium text-tinta-2 dark:text-slate-400">Registro</th>
                    <th className="px-4 h-10 text-right text-[11px] font-medium text-tinta-2 dark:text-slate-400">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-linea dark:divide-slate-800">
                  {usuarios.map(u => (
                    <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          {u.tiene_foto ? (
                            <img src={`/api/perfil/foto?id=${u.id}`} alt="" className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-teal-600 flex items-center justify-center text-white text-xs font-semibold flex-shrink-0">
                              {(u.nombre || u.email)[0].toUpperCase()}
                            </div>
                          )}
                          <div>
                            <p className="text-sm font-medium text-tinta dark:text-slate-100">{u.nombre || '—'}</p>
                            <p className="text-xs text-tinta-2 dark:text-slate-400">{u.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-sm text-tinta-2 dark:text-slate-400">{u.empresa || '—'}</span>
                        {(u.cargo || u.telefono) && (
                          <p className="text-xs text-tinta-2 dark:text-slate-400">
                            {[u.cargo, u.telefono ? formatearTelefono(u.telefono) : null].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-xs font-medium text-tinta dark:text-slate-200">
                          <Estado color={u.rol === 'admin' ? '#d97706' : u.rol === 'externo' ? '#0891b2' : '#64748b'}>
                            {u.rol === 'admin' ? 'Admin' : u.rol === 'externo' ? 'Externo' : 'Usuario'}
                          </Estado>
                        </span>
                        {u.rol !== 'admin' && parsePermisos(u.permisos).compras_auditor && (
                          <span className="ml-3 text-xs font-medium text-marca">Auditor de Compras</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-xs font-medium text-tinta dark:text-slate-200">
                          <Estado color={u.activo ? '#16a34a' : '#dc2626'}>{u.activo ? 'Activo' : 'Inactivo'}</Estado>
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-tinta-2 dark:text-slate-400">{formatFecha(u.ultimo_login)}</td>
                      <td className="px-4 py-3 text-xs text-tinta-2 dark:text-slate-400">{formatFecha(u.created_at)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1 justify-end">
                          {/* Editar datos / resetear contraseña */}
                          <Tooltip label="Editar / resetear contraseña">
                            <button onClick={() => setEditUser(u)} aria-label="Editar / resetear contraseña"
                              className={ICONO + 'text-slate-400 hover:bg-slate-100 hover:text-tinta dark:hover:bg-slate-800'}>
                              <Edit3 size={16} stroke={1.75} />
                            </button>
                          </Tooltip>
                          {/* Editar permisos: para admin solo se ve el modo principiante (los
                              permisos granulares son moot, el admin ya los tiene todos implícitos) */}
                          <Tooltip label={u.rol === 'admin' ? 'Modo principiante' : 'Editar permisos'}>
                            <button onClick={() => setPermisosUser(u)} aria-label={u.rol === 'admin' ? 'Modo principiante' : 'Editar permisos'}
                              className={ICONO + 'text-slate-400 hover:bg-slate-100 hover:text-marca dark:hover:bg-slate-800'}>
                              <ShieldCheck size={16} stroke={1.75} />
                            </button>
                          </Tooltip>
                          {/* No se puede desactivar a sí mismo */}
                          {u.id !== usuario?.id && (
                            <Tooltip label={u.activo ? 'Desactivar' : 'Activar'}>
                              <button onClick={() => toggleActivo(u)} disabled={accionando === u.id} aria-label={u.activo ? 'Desactivar' : 'Activar'}
                                className={ICONO + 'disabled:opacity-50 text-slate-400 ' + (u.activo ? 'hover:bg-amber-50 hover:text-alerta dark:hover:bg-amber-950/30' : 'hover:bg-emerald-50 hover:text-exito dark:hover:bg-emerald-950/30')}>
                                {accionando === u.id ? <Loader2 size={16} className="animate-spin" /> :
                                  u.activo ? <XCircle size={16} stroke={1.75} /> : <CheckCircle size={16} stroke={1.75} />}
                              </button>
                            </Tooltip>
                          )}
                          {/* Eliminar usuario: admin-only ya (esta página entera lo es); confirmación
                              obligatoria ya vive en eliminar() de arriba. */}
                          {u.id !== usuario?.id && (
                            <Tooltip label="Eliminar">
                              <button onClick={() => eliminar(u)} disabled={accionando === u.id} aria-label="Eliminar usuario"
                                className={ICONO + 'text-slate-400 hover:bg-red-50 hover:text-urgente disabled:opacity-50 dark:hover:bg-red-950/40'}>
                                <Trash2 size={16} stroke={1.75} />
                              </button>
                            </Tooltip>
                          )}
                          {u.id === usuario?.id && (
                            <span className="text-xs text-tinta-2 dark:text-slate-400 pr-1">(tú)</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {showModal && (
        <ModalNuevoUsuario
          onCreado={() => { setShowModal(false); cargarUsuarios(); }}
          onCerrar={() => setShowModal(false)}
        />
      )}

      {permisosUser && (
        <ModalPermisos
          usuario={permisosUser}
          equipo={usuarios}
          onGuardado={() => { setPermisosUser(null); cargarUsuarios(); }}
          onCerrar={() => setPermisosUser(null)}
        />
      )}

      {editUser && (
        <ModalEditarUsuario
          usuario={editUser}
          onGuardado={() => { setEditUser(null); cargarUsuarios(); toast.success('Usuario actualizado'); }}
          onCerrar={() => setEditUser(null)}
        />
      )}
    </AppLayout>
  );
}
