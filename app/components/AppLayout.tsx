'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { IconLayoutDashboard as LayoutDashboard, IconSearch as Search, IconUsers as Users, IconLogout as LogOut, IconUser as User, IconMenu as MenuIcon, IconX as X, IconRadar as Radar, IconChevronRight as ChevronRight, IconBriefcase as Briefcase, IconBell as Bell, IconTag as Tag, IconStack2 as Layers, IconHistory as History, IconSettings as Settings, IconCommand as Command, IconBan as Ban, IconActivity as Activity, IconSend as Send, IconBuilding as Building2, IconTrophy as Trophy, IconLayoutSidebarLeftCollapse as PanelLeftClose, IconLayoutSidebarLeftExpand as PanelLeftOpen, IconClipboardCheck as ClipboardCheck, IconShoppingCart as ShoppingCart, IconLibrary as Library, IconStar as Star, IconFolderOpen as FolderOpen, IconReceipt as Receipt, IconBuildingBank as Bank, IconCash as Cash, IconFileInvoice as FileInvoice,IconArrowsShuffle as Shuffle, IconSun as Sun, IconMoon as Moon, IconTruck as Truck, IconFolders as Folders, IconBug as Bug, IconLifebuoy as Lifebuoy, IconCoin as Coin, IconBrain as Brain, IconLock as Lock, IconBrandWhatsapp as Whatsapp, IconChartDots3 as ChartDots, IconBuildingStore as BuildingStore, IconBuildingSkyscraper as BuildingSkyscraper, IconBuildingCommunity as BuildingCommunity } from '@tabler/icons-react';
import { LicitankIcon } from '@/app/components/LicitankLogo';
import { Tooltip } from '@/app/components/ui/Tooltip';
import { suscribirRealtime } from '@/app/lib/use-realtime';
import { useSession, tieneModulo } from '@/app/lib/session-context';
import { moduloDeRuta, NOMBRE_MODULO, type Modulo } from '@/app/lib/modulos';
import { useToast } from '@/app/components/ui/toast';
import { useTheme } from '@/app/lib/theme-context';
import { veOrdenesComoCliente } from '@/app/lib/accesos-cliente-core';
import { EntregaPendienteModal } from '@/app/components/EntregaPendienteModal';
import { CierreVencidoModal } from '@/app/components/CierreVencidoModal';
import { AprobacionPendienteModal } from '@/app/components/AprobacionPendienteModal';
import { AvisoComprasModal } from '@/app/components/AvisoComprasModal';
import { ModalFundamentoCancelacion } from '@/app/components/ModalFundamentoCancelacion';
import { pedirResumenAprobaciones } from '@/app/lib/aprobaciones-resumen';

function tiempoRel(iso?: string) {
  if (!iso) return '';
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'ahora';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

interface BreadcrumbItem { label: string; href?: string; }
interface AppLayoutProps { children: React.ReactNode; breadcrumb?: BreadcrumbItem[]; title?: string; }
interface NavItem { label: string; href: string; icon: React.ReactNode; adminOnly?: boolean; badge?: number | string; exact?: boolean; bloqueado?: Modulo; }
interface NavGroup { label: string; items: NavItem[]; }

// PRINCIPAL sigue el ciclo REAL del negocio, en el orden en que ocurre (31-jul-2026, pedido
// explícito: "la idea es que el sidebar tenga una correlación óptima de flujo de trabajo" —
// antes Aprobaciones y Compras vivían en ADMIN, lejos de Postuladas/Entregas con las que forman
// una sola cadena, y el orden se sentía desparramado):
//   Negocios (se trabaja) → Aprobaciones (visado comercial en etapa ANEXOS, ANTES de postular)
//   → Postuladas (POSTULADA — acá se congela el Auditor Técnico) → Compras (lo que quedó
//   congelado) → Ganadas/Perdidas (resultado del acta) → Entregas (post-adjudicación).
// Ni Aprobaciones ni Compras son "solo administración": son un paso del mismo flujo que
// Postuladas/Entregas, con su propia bandeja de trabajo — por eso ahora viven acá, no en ADMIN.
//
// 28-oct-2026 (pedido del dueño, "ordenar el menú con lo que es cada cosa"): grupos por etapa.
// PRINCIPAL = ciclo de la licitación hasta el acta; EJECUCIÓN = comprar y entregar lo ganado
// (con sus catálogos de proveedores/fleteros); OPORTUNIDADES = lo que aún no es negocio;
// ANÁLISIS; MI EMPRESA = configuración del cliente; ADMINISTRACIÓN = sistema; SOPORTE al final.
const NAV_GROUPS: NavGroup[] = [
  {
    label: 'PRINCIPAL',
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: <LayoutDashboard size={17} />, exact: true },
      { label: 'Negocios',  href: '/negocios',  icon: <Briefcase size={17} /> },
      // Ruta real es /aprobaciones (sin prefijo /admin): proxy.ts bloquea /admin/* a quien no
      // sea rol==='admin', y un asesor/CA típico es rol='usuario' con permiso aprobar_comercial
      // — quedaría afuera de su propia bandeja si la ruta llevara ese prefijo.
      { label: 'Aprobaciones', href: '/aprobaciones', icon: <ClipboardCheck size={17} />, adminOnly: true },
      { label: 'Postuladas', href: '/postuladas', icon: <Send size={17} /> },
      { label: 'Ganadas/Perdidas', href: '/adjudicadas', icon: <Trophy size={17} /> },
    ],
  },
  {
    label: 'EJECUCIÓN',
    items: [
      { label: 'Compras',    href: '/compras',    icon: <ShoppingCart size={17} />, adminOnly: true },
      // Proyectos (Obuma): puesto justo debajo de Compras a propósito (pedido del usuario,
      // 22-sep-2026: "no sé dónde lo metiste" cuando vivía en GESTIÓN, lejos de Compras).
      { label: 'Proyectos (Obuma)', href: '/compras/proyectos', icon: <Folders size={17} />, adminOnly: true },
      // Vista transversal de las OC de las dos empresas (ver app/lib/ordenes-compra.ts). Admin-only
      // porque toca RUT/montos de ambas empresas a la vez, igual criterio que Compras.
      { label: 'Órdenes de compra', href: '/ordenes-compra', icon: <Receipt size={17} />, adminOnly: true },
      // Facturas de proveedores que llegaron este mes (de Obuma), con su OC. Pedido del dueño 15-dic-2026: menú aparte, junto a las OC.
      { label: 'Facturas recibidas', href: '/compras/facturas-recibidas', icon: <FileInvoice size={17} />, adminOnly: true },
      // Órdenes mandadas a pago: revisar, subir al banco y ver lo que falta que realice el jefe. Admin y quien tenga «Subir pagos al banco» (2026-12-28).
      { label: 'Pagos por hacer', href: '/compras/pagos', icon: <Cash size={17} />, adminOnly: true },
      // Todo lo que salió de los bancos, con su OC y factura. Lo ve el admin y quien tenga «Administración de Compras» (2026-12-28).
      { label: 'Conciliación', href: '/compras/conciliacion', icon: <Bank size={17} />, adminOnly: true },
      // OC que Comercial MP emite desde Licitank (migration-180), de todas las licitaciones, con su factura. Pedido del dueño 05-nov-2026.
      { label: 'OC Comercial MP', href: '/compras/oc-comercial-mp', icon: <FileInvoice size={17} />, adminOnly: true },
      // «Entregas» salió del menú (2026-11-24, pedido del dueño): el acuse de proyecto ganado ya llega solo con
      // EntregaPendienteModal; el detalle y el seguimiento viven en /entregas, al que se entra desde ese aviso y
      // desde Ganadas/Perdidas («Acuses de recibo», admin).
      // Proveedores: catálogo de A QUIÉN LE COMPRAMOS productos (ficha completa: contacto,
      // categoría, datos bancarios) — se puebla solo al registrar cotizaciones en el Auditor de
      // Compras (spec §8.4, trazabilidad del proveedor local) y alimenta directo la emisión real de
      // la OC a Obuma. Nada que ver con Fleteros (a quién le pagamos el FLETE, no el producto).
      { label: 'Proveedores', href: '/compras/proveedores', icon: <BuildingStore size={17} /> },
      // Fleteros (spec §13.3): catálogo de transporte/flete — mismo círculo de acceso que Compras,
      // concepto distinto a Proveedores (arriba). No cuelga de una licitación puntual.
      { label: 'Fleteros', href: '/logistica/fleteros', icon: <Truck size={17} />, adminOnly: true },
      { label: 'Notas de venta', href: '/logistica/notas-venta', icon: <FileInvoice size={17} />, adminOnly: true },
      // Guías de Obuma que la revisión automática no pudo dejar en un negocio (1-dic-2026).
      { label: 'Guías sin licitación', href: '/logistica/guias-sin-licitacion', icon: <Truck size={17} />, adminOnly: true },
    ],
  },
  {
    label: 'OPORTUNIDADES',
    items: [
      { label: 'Radar',      href: '/radar',      icon: <Radar size={17} />, adminOnly: true },
      // Puente: la bandeja de reparto. La ve el admin y quien tenga el permiso `repartir_puente`
      // (el asesor), igual criterio que Aprobaciones — reparte trabajo sin ser administrador.
      { label: 'Puente',     href: '/puente',     icon: <Shuffle size={17} />, adminOnly: true },
      { label: 'Analizadas', href: '/analizadas', icon: <Layers size={17} />, adminOnly: true },
      { label: 'Descartadas', href: '/descartadas', icon: <Ban size={17} />, adminOnly: true },
    ],
  },
  {
    label: 'ANÁLISIS',
    items: [
      { label: 'Análisis de licitación', href: '/analisis-licitacion', icon: <Activity size={17} />, adminOnly: true },
      // Competencia y mercado (2026-11-23): quién nos ganó y cuánto se llevó. Lee lo mismo que Ganadas/Perdidas, por eso va con Negocios.
      { label: 'Competencia', href: '/competencia', icon: <ChartDots size={17} />, adminOnly: true },
      // Memoria (F.3): visible para todo perfil interno — orienta el trabajo de cualquiera que
      // cotice o postule, no solo del admin. Cargar experiencia sí es admin (lo bloquea la API).
      { label: 'Memoria', href: '/memoria', icon: <Library size={17} /> },
    ],
  },
  {
    label: 'MI EMPRESA',
    items: [
      { label: 'Perfil de mi empresa', href: '/mi-empresa', icon: <BuildingSkyscraper size={17} />, adminOnly: true },
      { label: 'Empresas',       href: '/empresas',        icon: <Building2 size={17} />, adminOnly: true },
      { label: 'Mi equipo',      href: '/equipo',          icon: <Users size={17} />, adminOnly: true },
      { label: 'Líneas negocio', href: '/admin/etiquetas', icon: <Tag size={17} />, adminOnly: true },
      // Reglas que aprende la IA de viabilidad (v4.0, P12): solo CA (permiso `reglas_ia`, no heredado por admin).
      { label: 'Reglas de la IA', href: '/reglas-ia', icon: <Brain size={17} />, adminOnly: true },
    ],
  },
  {
    label: 'ADMINISTRACIÓN',
    items: [
      { label: 'Usuarios',       href: '/admin/usuarios',  icon: <Users size={17} />, adminOnly: true },
      { label: 'Avisos por WhatsApp', href: '/admin/whatsapp', icon: <Whatsapp size={17} />, adminOnly: true },
      { label: 'Empresas-cliente', href: '/admin/clientes', icon: <BuildingCommunity size={17} />, adminOnly: true },
      // Historial de actividad (quién hizo qué): es auditoría del sistema, no análisis de licitaciones — movido desde ANÁLISIS el 2026-11-25.
      { label: 'Historial', href: '/alertas', icon: <History size={17} />, adminOnly: true },
      // Reportes del botón flotante "Reportar error" (components/ReportarErrorBoton) de todos los perfiles.
      { label: 'Errores reportados', href: '/admin/errores', icon: <Bug size={17} />, adminOnly: true },
      // Cuánto gasta cada perfil en IA (viabilidad, consultas, auditor…): tabla ia_uso, ver app/lib/ia-uso.ts.
      { label: 'Gasto de IA', href: '/admin/gasto-ia', icon: <Coin size={17} />, adminOnly: true },
      // Fallos que avisa la extensión de BancoEstado desde cualquier computador.
      { label: 'Avisos de la extensión', href: '/admin/avisos-extension', icon: <Bug size={17} />, adminOnly: true },
    ],
  },
  {
    label: 'SOPORTE',
    items: [
      // Mis reportes: los errores que YO reporté con el botón rojo flotante y cómo se resolvió
      // cada uno. Todo perfil (incluido externo) — cualquiera puede reportar.
      { label: 'Mis reportes de error', href: '/mis-reportes', icon: <Bug size={17} /> },
    ],
  },
  {
    // Atención a clientes (tickets por empresa): aparte de los reportes de error de la plataforma.
    label: 'ATENCIÓN A CLIENTES',
    items: [
      // Tickets de soporte de todas las empresas (y de quien escribió sin poder entrar): bandeja del equipo de LICITANK.
      { label: 'Soporte técnico', href: '/admin/soporte', icon: <Lifebuoy size={17} />, adminOnly: true },
      // Tickets: abrir uno y conversar con el equipo de LICITANK (el admin de una empresa ve también los de su empresa).
      { label: 'Soporte', href: '/soporte', icon: <Lifebuoy size={17} /> },
    ],
  },
];

// Perfil de Compras: ítems del menú visibles y prefijos de página permitidos. Las páginas de
// detalle de negocio/licitación quedan permitidas (van enlazadas desde Compras) pero sin ítem propio.
// Entradas que antes eran «solo admin» y ahora se muestran a quien tenga su casilla (menú de privilegios, 23-nov-2026).
const PERMISO_DE_NAV: Record<string, 'ver_descartadas' | 'analisis_licitacion' | 'ver_analizadas' | 'ver_historial' | 'buscador_licitaciones' | 'admin_etiquetas' | 'admin_usuarios' | 'soporte_tecnico' | 'config_empresa'> = {
  '/descartadas': 'ver_descartadas', '/analisis-licitacion': 'analisis_licitacion', '/analizadas': 'ver_analizadas', '/alertas': 'ver_historial',
  '/': 'buscador_licitaciones', '/admin/etiquetas': 'admin_etiquetas', '/admin/usuarios': 'admin_usuarios',
  '/admin/errores': 'soporte_tecnico', '/admin/soporte': 'soporte_tecnico', '/admin/avisos-extension': 'soporte_tecnico', '/admin/whatsapp': 'soporte_tecnico', '/empresas': 'config_empresa',
};
const HREFS_SOLO_COMPRAS = ['/compras', '/compras/cerradas', '/compras/proyectos', '/compras/proveedores', '/compras/oc-comercial-mp', '/compras/facturas-recibidas', '/compras/conciliacion', '/compras/pagos', '/logistica/fleteros', '/logistica/notas-venta', '/logistica/guias-sin-licitacion', '/ordenes-compra', '/entregas', '/mis-reportes', '/soporte'];
const PAGINAS_SOLO_COMPRAS = ['/compras', '/logistica', '/ordenes-compra', '/entregas', '/perfil', '/mis-reportes', '/soporte', '/negocios/', '/licitacion/'];

const AVATAR_BG: Record<string, string> = {
  indigo: 'bg-teal-600', violet: 'bg-cyan-600', cyan: 'bg-cyan-600',
  teal: 'bg-teal-600', grape: 'bg-slate-600', blue: 'bg-teal-600',
};
const AVATAR_SEEDS = ['indigo', 'violet', 'cyan', 'teal', 'grape', 'blue'];
function colorDe(seed: string) { return AVATAR_SEEDS[(seed?.charCodeAt(0) || 0) % AVATAR_SEEDS.length]; }

function AvatarIcon({ initials, color, size = 34, fotoUrl }: { initials: string; color: string; size?: number; fotoUrl?: string | null }) {
  if (fotoUrl) return <img src={fotoUrl} alt="" className="rounded-lg object-cover flex-shrink-0" style={{ width: size, height: size }} />;
  return (
    <div
      className={`rounded-lg flex items-center justify-center text-white font-semibold flex-shrink-0 ${AVATAR_BG[color] || 'bg-teal-600'}`}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {initials}
    </div>
  );
}

function UserMenu({ dark = false, angosto = false }: { dark?: boolean; angosto?: boolean }) {
  const { usuario, logout } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  if (!usuario) return null;
  const initials = usuario.nombre
    ? usuario.nombre.split(' ').map((n: string) => n[0]).slice(0, 2).join('').toUpperCase()
    : usuario.email[0].toUpperCase();

  return (
    <div ref={ref} className="relative">
      <Tooltip label={usuario.nombre || usuario.email} disabled={!angosto}>
        <button
          onClick={() => setOpen(o => !o)}
          className={`w-full rounded-xl p-2 transition-colors text-left ${dark ? 'hover:bg-white/[0.06]' : 'hover:bg-slate-100'}`}
        >
          <div className={`flex items-center gap-2.5 ${angosto ? 'lg:justify-center lg:gap-0' : ''}`}>
            <AvatarIcon initials={initials} color={colorDe(usuario.email)} fotoUrl={usuario.tieneFoto ? `/api/perfil/foto?id=${usuario.id}` : null} />
            <div className={`min-w-0 overflow-hidden flex-1 transition-all duration-300
              ${angosto ? 'lg:flex-none lg:w-0 lg:opacity-0' : 'opacity-100'}`}>
              <p className={`text-[12.5px] font-semibold truncate leading-tight ${dark ? 'text-slate-100' : 'text-slate-800'}`}>
                {usuario.nombre?.split(' ')[0] || usuario.email.split('@')[0]}
              </p>
              <p className={`text-[11px] truncate leading-tight ${dark ? 'text-slate-500' : 'text-slate-400'}`}>
                {usuario.rol === 'admin' ? 'Administrador' : usuario.empresa || usuario.email}
              </p>
            </div>
          </div>
        </button>
      </Tooltip>

      {open && (
        <div className="absolute bottom-full left-0 mb-2 w-[230px] bg-white dark:bg-[#1c1f26] border border-slate-200 dark:border-white/[0.08] rounded-xl shadow-flotante py-1 z-50">
          <p className="px-3 py-1.5 text-[11px] text-slate-400 dark:text-slate-500 font-medium truncate">{usuario.email}</p>
          <div className="h-px bg-slate-100 dark:bg-white/[0.07] my-1" />
          <Link href="/perfil" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.06] transition-colors">
            <User size={15} className="text-slate-400" /> Mi perfil
          </Link>
          {/* Favoritos y Mis documentos: herramientas personales (licitaciones marcadas, archivos
              que subiste), no organizacionales — por eso viven acá y no en el sidebar principal.
              Ocultas para "externo" porque dependen del buscador/radar, al que no tiene acceso. */}
          {usuario.rol !== 'externo' && (
            <>
              <Link href="/favoritos" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.06] transition-colors">
                <Star size={15} className="text-slate-400" /> Favoritos
              </Link>
              <Link href="/documentos" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.06] transition-colors">
                <FolderOpen size={15} className="text-slate-400" /> Mis documentos
              </Link>
            </>
          )}
          {(!!usuario.permisos?.admin_usuarios || !!usuario.permisos?.admin_etiquetas) && (
            <>
              {/* La administración de usuarios es de Grupo ICA; una empresa-cliente no la ve (el servidor también la bloquea). */}
              {!!usuario.permisos?.admin_usuarios && (usuario.clienteId == null || usuario.clienteId === 1) && (
                <Link href="/admin/usuarios" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.06] transition-colors">
                  <Users size={15} className="text-slate-400" /> Administrar usuarios
                </Link>
              )}
              {!!usuario.permisos?.admin_etiquetas && <Link href="/admin/etiquetas" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.06] transition-colors">
                <Tag size={15} className="text-slate-400" /> Líneas de negocio
              </Link>}
            </>
          )}
          <div className="h-px bg-slate-100 dark:bg-white/[0.07] my-1" />
          <button
            onClick={() => { setOpen(false); logout(); }}
            className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors w-full text-left"
          >
            <LogOut size={15} /> Cerrar sesión
          </button>
        </div>
      )}
    </div>
  );
}

// Sidebar angostable.
//
// El colapso es SOLO de escritorio (>=1024px): en móvil es un cajón que se abre entero, donde
// una tira de iconos no tendría sentido y además no hay hover para los tooltips. Por eso todo
// lo que cambia al colapsar va con el prefijo `lg:` y el móvil ni se entera.
//
// La animación es CSS pura (transition-[width] en el <aside> + opacidad/ancho de las
// etiquetas), no framer-motion: animar el ancho con estilos en línea también encogería el
// cajón móvil. Los tooltips sí usan framer-motion — ver components/ui/Tooltip.
const CLAVE_COLAPSO = 'sidebar-colapsado';
const ANCHO_COLAPSADO = 'lg:w-[76px]';

// Recuerda la preferencia FUERA del componente.
//
// Cada página renderiza su propio <AppLayout> (no está en layout.tsx), así que al navegar el
// Sidebar se DESMONTA y se vuelve a montar — verificado: el <aside> es un nodo nuevo. Con el
// estado dentro del componente, cada cambio de menú lo devolvía a "expandido" y el efecto lo
// encogía después: se veía el menú abrirse a 256px y achicarse a 76px, animado, en cada clic.
// Al vivir en el módulo, el valor ya se conoce en el primer render tras remontar → sin salto.
//
// `null` = todavía no se ha leído localStorage (solo antes del primer montaje del cliente).
let colapsadoCache: boolean | null = null;
// Cada página monta su propio AppLayout, así que el menú se recrea al navegar y su scroll
// volvía arriba. Se recuerda aquí (el módulo sobrevive a la navegación) y se restaura al montar.
let scrollNavCache = 0;
// Grupos del menú plegados (2026-11-25, «re-organiza todo ese menú»: eran 7 grupos y ~30 ítems y había que hacer scroll).
// Por defecto quedan abiertos los del día a día y plegados los de consulta/configuración; el grupo de la página actual
// siempre se ve. Se recuerda en localStorage y, como el menú se remonta al navegar, también en el módulo (sin parpadeo).
const CLAVE_GRUPOS = 'licitank_nav_grupos_cerrados';
const GRUPOS_CERRADOS_INICIO = ['ANÁLISIS', 'MI EMPRESA', 'ADMINISTRACIÓN', 'SOPORTE'];
let gruposCerradosCache: string[] | null = null;

function Sidebar({ mobileOpen, onCloseMobile }: { mobileOpen: boolean; onCloseMobile: () => void }) {
  const navScrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (navScrollRef.current) navScrollRef.current.scrollTop = scrollNavCache;
  }, []);
  const pathname = usePathname();
  const { usuario } = useSession();
  const calza = (item: NavItem) => (item.exact ? pathname === item.href : pathname.startsWith(item.href));
  // Si un ítem más específico también calza (/compras/proyectos dentro de /compras), se marca solo ese.
  const isActive = (item: NavItem) => calza(item)
    && !NAV_GROUPS.some(g => g.items.some(o => o.href.length > item.href.length && o.href.startsWith(item.href) && calza(o)));

  // Si el módulo ya sabe la preferencia (o sea: no es la primera carga), se arranca con ella.
  // En la primera carga arranca en false para coincidir con el HTML del servidor, que no puede
  // leer localStorage; el efecto de abajo la corrige.
  const [colapsado, setColapsado] = useState(() => colapsadoCache ?? false);
  // Solo se anima el ancho cuando ya conocemos el valor. Así la corrección de la primera carga
  // (expandido → colapsado) es instantánea en vez de un barrido de 300ms.
  const [animarAncho, setAnimarAncho] = useState(colapsadoCache !== null);

  useEffect(() => {
    if (colapsadoCache === null) {
      try { colapsadoCache = localStorage.getItem(CLAVE_COLAPSO) === '1'; } catch { colapsadoCache = false; }
      setColapsado(colapsadoCache);
      // Al siguiente fotograma: que la corrección inicial no se anime, pero el botón sí.
      requestAnimationFrame(() => setAnimarAncho(true));
    }
  }, []);

  const alternar = () => setColapsado(v => {
    const next = !v;
    colapsadoCache = next;   // para que el próximo montaje ya nazca bien
    try { localStorage.setItem(CLAVE_COLAPSO, next ? '1' : '0'); } catch { /* no bloquear por storage */ }
    return next;
  });

  const [cerrados, setCerrados] = useState<string[]>(() => gruposCerradosCache ?? GRUPOS_CERRADOS_INICIO);
  useEffect(() => {
    if (gruposCerradosCache !== null) return;
    try {
      const g = localStorage.getItem(CLAVE_GRUPOS);
      gruposCerradosCache = g ? (JSON.parse(g) as string[]) : GRUPOS_CERRADOS_INICIO;
    } catch { gruposCerradosCache = GRUPOS_CERRADOS_INICIO; }
    setCerrados(gruposCerradosCache);
  }, []);
  const plegar = (label: string) => setCerrados(prev => {
    const next = prev.includes(label) ? prev.filter(x => x !== label) : [...prev, label];
    gruposCerradosCache = next;
    try { localStorage.setItem(CLAVE_GRUPOS, JSON.stringify(next)); } catch { /* no bloquear por storage */ }
    return next;
  });

  // Con el cajón móvil abierto SIEMPRE se ve completo, aunque en escritorio esté colapsado.
  const angosto = colapsado && !mobileOpen;
  // `trans`: se apaga durante la corrección de la primera carga para que nada se anime hasta
  // que sepamos el ancho real (si no, las etiquetas se desvanecían solas al abrir la app).
  const trans = animarAncho ? 'transition-all duration-300' : '';
  // Las etiquetas: ocupan su ancho normal, y al colapsar se desvanecen encogiendo a 0.
  const clsEtiqueta = `flex items-center gap-2 overflow-hidden flex-1 ${trans}
    ${angosto ? 'lg:flex-none lg:w-0 lg:opacity-0' : 'opacity-100'}`;

  // Badge de "Aprobaciones": solo se consulta si el usuario puede ver la bandeja (admin o
  // permiso aprobar_comercial) — para todos los demás ni siquiera se hace el fetch.
  // La bandeja es del módulo Compras: una empresa sin él no la consulta (daba 403 en cada pantalla).
  const puedeAprobar = (usuario?.rol === 'admin' || !!usuario?.permisos?.aprobar_comercial) && tieneModulo(usuario, 'compras');
  const [totalAprobacionesPendientes, setTotalAprobacionesPendientes] = useState(0);
  useEffect(() => {
    if (!puedeAprobar) return;
    const cargar = () => {
      pedirResumenAprobaciones().then(d => {
        if (d.success) setTotalAprobacionesPendientes(d.totalPendientes || 0);
      }).catch(() => {});
    };
    cargar();
    return suscribirRealtime(ev => { if (ev.tipo === 'cambio') cargar(); });
  }, [puedeAprobar]);

  // Badge de «Pagos por hacer»: los que faltan por subir. Solo quien puede subirlos al banco; quien sube los suyos cuenta los suyos.
  const subePagos = !!usuario?.permisos?.compras_pagar || (!!usuario?.permisos?.compras_pagar_propios && !usuario.permisos.compras_sin_pagos);
  const vePagos = !!usuario?.permisos?.compras_pagos_ver;   // solo lectura: sin el número de los que faltan por subir
  const puedePagar = subePagos && tieneModulo(usuario, 'compras');
  const [totalPagos, setTotalPagos] = useState(0);
  useEffect(() => {
    if (!puedePagar) return;
    const cargar = () => {
      fetch('/api/compras/pagos-por-hacer?contar=1').then(r => r.json()).then(d => { if (d.success) setTotalPagos(d.porRevisar || 0); }).catch(() => {});
    };
    cargar();
    window.addEventListener('pagos-por-hacer', cargar);
    const dejar = suscribirRealtime(ev => {
      if (ev.tipo === 'cambio' || (ev.tipo === 'notificacion' && (ev.datos as { tipo?: string })?.tipo === 'COMPRAS_SOLICITUD_PAGO')) cargar();
    });
    return () => { window.removeEventListener('pagos-por-hacer', cargar); dejar(); };
  }, [puedePagar]);

  // Badge del "Puente": cuántas licitaciones esperan reparto. Igual que Aprobaciones, solo se
  // consulta si el perfil puede usarlo.
  const puedeRepartir = usuario?.rol === 'admin' || !!usuario?.permisos?.repartir_puente;
  // Compras: jefe de ventas (aprobar_comercial), Encargado de Compras (permiso `compras`),
  // administración/bodega y, desde el 30-sep-2026, TODO admin (`compras_todo` viene incluido para admin —
  // revierte el pedido del 10-sep "solo asesor y yo"; ver permisosDeUsuario en app/lib/api-auth.ts).
  const puedeVerCompras = !!usuario?.permisos?.compras_todo || !!usuario?.permisos?.compras || !!usuario?.permisos?.aprobar_comercial
    || !!usuario?.permisos?.compras_administracion || !!usuario?.permisos?.compras_bodega || !!usuario?.permisos?.compras_ver;
  const [totalPuente, setTotalPuente] = useState(0);
  useEffect(() => {
    if (!puedeRepartir) return;
    const cargar = () => {
      fetch('/api/puente?resumen=1').then(r => r.json()).then(d => {
        if (d.success) setTotalPuente(d.total || 0);
      }).catch(() => {});
    };
    cargar();
    return suscribirRealtime(ev => { if (ev.tipo === 'cambio') cargar(); });
  }, [puedeRepartir]);

  // Badge de "Errores reportados": reportes abiertos/en revisión. Solo admin (la bandeja lo es).
  // Se recarga cuando llega la notificación del reporte nuevo (tipo REPORTE_ERROR).
  // La bandeja de errores es de LICITANK (ICA): para una empresa-cliente la API responde 403, así que ni se consulta.
  const esAdminNav = usuario?.rol === 'admin' && (usuario.clienteId == null || usuario.clienteId === 1);
  const [totalErrores, setTotalErrores] = useState(0);
  useEffect(() => {
    if (!esAdminNav) return;
    const cargar = () => {
      fetch('/api/admin/reportes-error?resumen=1').then(r => r.json()).then(d => {
        if (d.success) setTotalErrores(d.pendientes || 0);
      }).catch(() => {});
    };
    cargar();
    return suscribirRealtime(ev => {
      if (ev.tipo === 'cambio' || (ev.tipo === 'notificacion' && (ev.datos as { tipo?: string })?.tipo === 'REPORTE_ERROR')) cargar();
    });
  }, [esAdminNav]);

  // Badge de «Soporte técnico» (equipo: tickets que esperan respuesta nuestra) y de «Soporte» (cada persona: tickets que le respondieron).
  const [soporteEquipo, setSoporteEquipo] = useState(0);
  const [soporteMio, setSoporteMio] = useState(0);
  useEffect(() => {
    if (!usuario) return;
    const cargar = () => {
      fetch('/api/soporte/tickets?alcance=mios&resumen=1').then(r => r.json()).then(d => { if (d.success) setSoporteMio(d.esperandoRespuesta || 0); }).catch(() => {});
      if (esAdminNav) fetch('/api/soporte/tickets?alcance=todos&resumen=1').then(r => r.json()).then(d => { if (d.success) setSoporteEquipo(d.sinResponder || 0); }).catch(() => {});
    };
    cargar();
    const t = setInterval(cargar, 120_000);
    return () => clearInterval(t);
  }, [usuario, esAdminNav]);

  const esExterno = usuario?.rol === 'externo';
  // Perfil de Compras (permiso solo_compras): menú limitado a los módulos de Compras. El admin
  // nunca queda restringido (su solo_compras es siempre false, ver PERMISOS_ADMIN).
  const soloCompras = usuario?.rol !== 'admin' && !!usuario?.permisos?.solo_compras;
  const visibleGroups = NAV_GROUPS.map(group => ({
    ...group,
    items: group.items.filter(i => {
      // «Mi equipo» es de las empresas-cliente; «Empresas-cliente» solo de LICITANK (el servidor lo exige igual).
      if (i.href === '/equipo') return usuario?.rol === 'admin' && usuario.clienteId != null && usuario.clienteId !== 1;
      if (i.href === '/mi-empresa') return usuario?.rol === 'admin' && usuario.clienteId != null && usuario.clienteId !== 1;
      if (i.href === '/reglas-ia') return !!usuario?.permisos?.reglas_ia && !soloCompras && !esExterno;   // solo CA, aunque sea admin
      if (soloCompras && i.href === '/compras/pagos') return subePagos || vePagos;
      if (soloCompras && i.href === '/compras/conciliacion') return !!usuario?.permisos?.compras_administracion || vePagos;
      if (soloCompras) return HREFS_SOLO_COMPRAS.includes(i.href);
      if (esExterno) return i.href === '/negocios' || i.href === '/mis-reportes' || i.href === '/soporte'; // externo: "Mis licitaciones" + sus reportes y su soporte
      // «Sin pagos» vale también para un admin (30-dic-2026).
      if (usuario?.permisos?.compras_sin_pagos && (i.href === '/compras/pagos' || i.href === '/compras/conciliacion')) return vePagos;
      if (!i.adminOnly || usuario?.rol === 'admin') return true;
      if (i.href === '/ordenes-compra' && veOrdenesComoCliente(usuario?.clienteId, usuario?.permisos)) return true;
      // Misma regla que la página: quien trabaja en Compras (o lo mira) la abre, así que también la ve en el menú.
      if (i.href === '/ordenes-compra' && (usuario?.permisos?.compras || usuario?.permisos?.compras_todo || usuario?.permisos?.compras_ver || usuario?.permisos?.compras_auditor)) return true;
      const permisoNav = PERMISO_DE_NAV[i.href];
      if (permisoNav && usuario?.permisos?.[permisoNav]) return true;
      if (i.href === '/radar' && usuario?.permisos?.acceso_radar) return true;
      // `auditor_aprobar` entra también: ahí ve solo las opciones del Auditor (el aviso que recibe lo manda a esta pantalla).
      if (i.href === '/aprobaciones' && (puedeAprobar || (!!usuario?.permisos?.auditor_aprobar && tieneModulo(usuario, 'compras')))) return true;
      if (i.href === '/puente' && puedeRepartir) return true;
      if (i.href === '/compras' && puedeVerCompras) return true;
      if (i.href === '/logistica/fleteros' && puedeVerCompras) return true;
      if (i.href === '/logistica/notas-venta' && puedeVerCompras) return true;
      if (i.href === '/logistica/guias-sin-licitacion' && puedeVerCompras) return true;
      if (i.href === '/compras/proveedores' && puedeVerCompras) return true;
      if (i.href === '/compras/proyectos' && puedeVerCompras) return true;
      if (i.href === '/compras/oc-comercial-mp' && puedeVerCompras) return true;
      if (i.href === '/compras/facturas-recibidas' && puedeVerCompras) return true;
      if (i.href === '/compras/pagos' && (subePagos || vePagos)) return true;
      if (i.href === '/compras/conciliacion' && (usuario?.permisos?.compras_administracion || vePagos)) return true;
      return false;
    }),
  })).map(group => ({
    ...group,
    // Multi-cliente: una empresa-cliente ve lo suyo y lo que contrató (su plan + adicionales). Lo que no contrató no aparece;
    // lo interno de Grupo ICA (administración, gasto de IA…) no se muestra. Grupo ICA queda tal cual. El servidor lo hace cumplir igual (proxy.ts).
    items: usuario && usuario.clienteId != null && usuario.clienteId !== 1
      ? group.items.flatMap((i): NavItem[] => {
          const mod = moduloDeRuta(i.href);
          if (mod === 'comun') return [i];
          if (mod === null || mod === 'interno') return [];
          // Planes (2026-11-18, regla del dueño): lo que el plan no trae NO aparece (antes se veía en gris con candado).
          return tieneModulo(usuario, mod) ? [i] : [];
        })
      : group.items,
  })).map(group => ({
    ...group,
    items: group.items.map(i => {
      if (i.href === '/aprobaciones')
        return { ...i, badge: totalAprobacionesPendientes > 0 ? totalAprobacionesPendientes : undefined };
      if (i.href === '/compras/pagos')
        return { ...i, badge: totalPagos > 0 ? totalPagos : undefined };
      if (i.href === '/puente')
        return { ...i, badge: totalPuente > 0 ? totalPuente : undefined };
      if (i.href === '/admin/errores')
        return { ...i, badge: totalErrores > 0 ? totalErrores : undefined };
      if (i.href === '/admin/soporte')
        return { ...i, badge: soporteEquipo > 0 ? soporteEquipo : undefined };
      if (i.href === '/soporte')
        return { ...i, badge: soporteMio > 0 ? soporteMio : undefined };
      return i;
    }),
  })).filter(g => g.items.length > 0);

  return (
    <>
      {mobileOpen && <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 lg:hidden" onClick={onCloseMobile} />}

      <aside className={`
        fixed top-0 left-0 h-full z-50 flex flex-col w-64
        bg-[#1a1d23]
        ${animarAncho ? 'transition-[transform,width]' : 'transition-transform'} duration-300 ease-out
        ${angosto ? ANCHO_COLAPSADO : 'lg:w-64'}
        ${mobileOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0 lg:static lg:z-auto
      `}>
        {/* Cabecera: logo (oculto para EXTERNO, que no ve la marca de la app) */}
        <div className={`pt-5 pb-4 flex items-center justify-between flex-shrink-0 ${trans}
          ${angosto ? 'px-4 lg:px-0 lg:flex-col lg:gap-3' : 'px-4'}`}>
          {esExterno ? (
            <span className={`text-slate-300 font-semibold text-[13px] ${angosto ? 'lg:hidden' : ''}`}>Mis licitaciones</span>
          ) : (
            <Link href="/dashboard" onClick={onCloseMobile} className="flex items-center gap-2.5 group min-w-0">
              <div className="group-hover:scale-105 transition-transform flex-shrink-0"><LicitankIcon size={36} /></div>
              <div className={`flex flex-col leading-none ${clsEtiqueta}`}>
                <span className="text-white font-semibold text-[15px] tracking-tight">LICITANK</span>
                <span className="text-slate-500 text-[9.5px] font-semibold mt-0.5">Licitaciones</span>
              </div>
            </Link>
          )}
          {/* Angostar/ensanchar: solo escritorio. En móvil el cajón se cierra con la X. */}
          <Tooltip label={angosto ? 'Ensanchar menú' : 'Angostar menú'} disabled={!angosto}>
            <button
              onClick={alternar}
              className="hidden lg:flex p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-white/[0.06] transition-colors"
              aria-label={angosto ? 'Ensanchar menú' : 'Angostar menú'}
              aria-expanded={!angosto}
            >
              {angosto ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          </Tooltip>
          <button
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/[0.06] transition-colors"
            aria-label="Cerrar menú"
          >
            <X size={16} />
          </button>
        </div>

        {/* Búsqueda rápida: solo admin — el buscador "/" es admin-only, mostrarla a un
            usuario normal lo mandaba a un redirect confuso hacia /negocios. */}
        {!!usuario?.permisos?.buscador_licitaciones && (
        <div className={`pb-3 flex-shrink-0 ${trans} ${angosto ? 'px-3 lg:px-2' : 'px-3'}`}>
          <Tooltip label="Buscar licitaciones  ⌘K" disabled={!angosto}>
            <Link href="/" onClick={onCloseMobile}
              className={`flex items-center gap-2.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.06]
                text-slate-400 hover:text-slate-200 hover:bg-white/[0.07] transition-colors
                ${angosto ? 'px-3 lg:px-0 lg:justify-center lg:gap-0' : 'px-3'}`}>
              <Search size={15} className="text-slate-500 flex-shrink-0" />
              <span className={`text-[12.5px] font-medium ${clsEtiqueta}`}>
                <span className="flex-1 truncate">Buscar licitaciones</span>
                <span className="flex items-center gap-0.5 text-[10px] text-slate-600 border border-white/10 rounded px-1 py-0.5 flex-shrink-0">
                  <Command size={9} /> K
                </span>
              </span>
            </Link>
          </Tooltip>
        </div>
        )}

        {/* Nav */}
        <div ref={navScrollRef} onScroll={e => { scrollNavCache = e.currentTarget.scrollTop; }}
          className="flex-1 overflow-y-auto scrollbar-thin">
          <nav className={`pb-2 space-y-5 ${trans} ${angosto ? 'px-3 lg:px-2' : 'px-3'}`}>
            {visibleGroups.map(group => {
              // El grupo de la página actual nunca se pliega; con el menú angosto (solo iconos) se ven todos.
              const abierto = angosto || !cerrados.includes(group.label) || group.items.some(isActive);
              const alertas = group.items.reduce((s, i) => s + (typeof i.badge === 'number' ? i.badge : 0), 0);
              return (
              <div key={group.label}>
                {/* Colapsado, el título del grupo cede su sitio a un separador: la agrupación
                    se sigue leyendo sin gastar los 76px de ancho en texto. */}
                <button type="button" onClick={() => plegar(group.label)} aria-expanded={abierto}
                  className={`mb-1.5 flex w-full items-center gap-1 rounded-md px-2 py-0.5 text-left text-[11px] font-medium text-slate-500 transition-colors hover:text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60
                  ${angosto ? 'lg:hidden' : ''}`}>
                  <ChevronRight size={12} className={`flex-shrink-0 transition-transform duration-150 ${abierto ? 'rotate-90' : ''}`} />
                  <span className="flex-1">{group.label.charAt(0) + group.label.slice(1).toLowerCase()}</span>
                  {!abierto && alertas > 0 && <span className="rounded bg-red-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">{alertas}</span>}
                </button>
                {angosto && <div className="hidden lg:block h-px bg-white/[0.07] mx-2 mb-2" />}
                <div className="colapsable" data-abierto={abierto ? '1' : '0'}><div className="colapsable-inner" inert={!abierto}>
                <div className="space-y-0.5">
                  {group.items.map(item => {
                    const active = isActive(item);
                    if (item.bloqueado) {
                      const nombre = NOMBRE_MODULO[item.bloqueado];
                      return (
                        <Tooltip key={item.href} label={`${item.label} — ${nombre} no está incluido en tu plan`}>
                          <Link href={`/modulo-bloqueado?m=${item.bloqueado}`} onClick={onCloseMobile} aria-disabled="true"
                            className={`group flex items-center gap-3 py-2.5 text-[13px] rounded-xl font-medium text-slate-600 opacity-60 hover:opacity-80 transition-opacity ${angosto ? 'px-3 lg:px-0 lg:justify-center lg:gap-0' : 'px-3'}`}>
                            <span className="relative flex-shrink-0 text-slate-600">{item.icon}</span>
                            <span className={clsEtiqueta}>
                              <span className="flex-1 truncate text-left">{item.label}</span>
                              <Lock size={13} className="flex-shrink-0 text-slate-500" />
                            </span>
                          </Link>
                        </Tooltip>
                      );
                    }
                    return (
                      <Tooltip key={item.href} label={item.label} disabled={!angosto}>
                        <Link href={item.href} onClick={onCloseMobile}
                          // OJO con la lista de propiedades: NO puede incluir `all`. La pestaña
                          // activa cambia margin-right (0 → -12px) y border-radius, y animarlos
                          // hacía que al cambiar de página la pestaña se deslizara y deformara
                          // mientras sus muescas curvas (::before/::after, que son pseudo-
                          // elementos y no heredan la transición) aparecían de golpe. El cambio
                          // de forma va instantáneo; solo se animan color y espaciado.
                          className={`group relative flex items-center gap-3 py-2.5 text-[13px]
                            transition-[color,background-color,padding,gap] duration-150
                            ${angosto ? 'px-3 lg:px-0 lg:justify-center lg:gap-0' : 'px-3'}
                            ${active
                              ? 'rounded-lg bg-white/[0.09] text-white font-semibold'
                              : 'rounded-lg font-medium text-slate-400 hover:text-slate-100 hover:bg-white/[0.05]'}`}>
                          <span className={`relative flex-shrink-0 ${active ? 'text-teal-400' : 'text-slate-500 group-hover:text-slate-300'}`}>
                            {item.icon}
                            {/* Colapsado no cabe el número: queda un punto sobre el icono para
                                que la alerta no desaparezca al angostar. */}
                            {item.badge != null && angosto && (
                              <span className="hidden lg:block absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-red-500 ring-2 ring-[#1c2027]" />
                            )}
                          </span>
                          <span className={clsEtiqueta}>
                            <span className="flex-1 truncate text-left">{item.label}</span>
                            {item.badge != null && (
                              <span className="text-[10px] font-semibold bg-red-500 text-white px-1.5 py-0.5 rounded flex-shrink-0">{item.badge}</span>
                            )}
                          </span>
                        </Link>
                      </Tooltip>
                    );
                  })}
                </div>
                </div></div>
              </div>
              );
            })}
          </nav>
        </div>

        {/* Usuario */}
        <div className={`pb-4 pt-2 border-t border-white/[0.07] flex-shrink-0 ${trans}
          ${angosto ? 'px-2.5 lg:px-2' : 'px-2.5'}`}>
          <UserMenu dark angosto={angosto} />
        </div>
      </aside>
    </>
  );
}

interface Noti { id?: number; tipo?: string; mensaje: string; licitacion_codigo?: string | null; metadata?: unknown; leido?: boolean; created_at?: string; }

// Enlace propio de la notificación (ej. avisos de Compras → /compras/<id>?fase=aprobacion): `metadata` llega como texto desde la BD y como objeto por SSE.
function urlDeNotificacion(e: Noti): string | null {
  try {
    const m = typeof e.metadata === 'string' ? JSON.parse(e.metadata) : e.metadata;
    const u = (m as { url?: unknown } | null)?.url;
    return typeof u === 'string' && u.startsWith('/') ? u : null;
  } catch { return null; }
}

function NotificacionesBell() {
  const { usuario } = useSession();
  const toast = useToast();
  // Ref para usar el toast dentro del efecto del SSE sin ponerlo en las deps:
  // así la conexión EventSource vive toda la sesión y no se reabre por re-renders.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [open, setOpen] = useState(false);
  const [eventos, setEventos] = useState<Noti[]>([]);
  const [noLeidas, setNoLeidas] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [open]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const cargar = useCallback(async () => {
    try {
      const d = await fetch('/api/historial?limit=15').then(r => r.json());
      if (d.success) { setEventos(d.eventos || []); setNoLeidas(d.noLeidas || 0); }
    } catch { /* silencioso */ }
  }, []);

  // Se engancha al bus compartido en vez de abrir su propia conexión: el navegador solo
  // admite ~6 conexiones por dominio y un EventSource por componente las agotaba, dejando
  // el resto de las peticiones encoladas para siempre. Ver app/lib/use-realtime.
  useEffect(() => {
    if (!usuario) return;
    cargar();
    return suscribirRealtime(ev => {
      if (ev.tipo !== 'notificacion') return;   // los 'cambio' son para los tableros
      const data = ev.datos as Noti;
      setEventos(prev => [data, ...prev].slice(0, 20));
      setNoLeidas(n => n + 1);
      // Los pagos tienen su propia ventanita (AvisoComprasModal) en el mismo rincón: dos avisos iguales se tapaban.
      if (data.tipo !== 'COMPRAS_SOLICITUD_PAGO') toastRef.current.info('Nueva notificación', data.mensaje);
    });
  }, [usuario, cargar]);

  const marcarLeidas = async () => {
    if (noLeidas === 0) return;
    setNoLeidas(0);
    setEventos(prev => prev.map(e => ({ ...e, leido: true })));
    try { await fetch('/api/historial', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ all: true }) }); } catch { /* silencioso */ }
  };

  const handleOpen = () => {
    setOpen(o => !o);
    if (!open) marcarLeidas();
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={handleOpen}
        className="relative p-2 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.08] transition-colors"
        aria-label="Notificaciones"
      >
        <Bell size={18} />
        {noLeidas > 0 && (
          <span className="absolute top-1 right-1 min-w-[16px] h-4 bg-red-500 text-white text-[10px] font-semibold rounded-full flex items-center justify-center px-0.5 leading-none">
            {noLeidas > 9 ? '9+' : noLeidas}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-x-4 top-14 mt-2 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:w-[350px] bg-white dark:bg-[#1c1f26] border border-slate-200 dark:border-white/[0.08] rounded-xl shadow-flotante z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-white/[0.07]">
            <p className="text-[13px] font-semibold text-slate-800 dark:text-slate-100">Notificaciones</p>
            <Link href="/alertas" onClick={() => setOpen(false)} className="text-[12px] font-semibold text-teal-600 hover:text-teal-700 dark:text-teal-400 dark:hover:text-teal-300">
              Ver historial
            </Link>
          </div>
          <div className="overflow-y-auto max-h-[360px]">
            {eventos.length === 0 ? (
              <p className="text-[13px] text-slate-400 dark:text-slate-500 text-center py-8">Sin notificaciones</p>
            ) : (
              eventos.map((e, i) => {
                const content = (
                  <div className="flex items-start gap-2.5 px-4 py-3 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors cursor-pointer">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${e.leido ? 'bg-slate-100 text-slate-400 dark:bg-white/[0.06] dark:text-slate-500' : 'bg-teal-50 text-teal-600 dark:bg-teal-500/15 dark:text-teal-400'}`}>
                      <Briefcase size={15} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-[12px] leading-snug line-clamp-2 ${e.leido ? 'font-medium text-slate-600 dark:text-slate-400' : 'font-semibold text-slate-800 dark:text-slate-100'}`}>
                        {e.mensaje}
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">{tiempoRel(e.created_at)}</p>
                    </div>
                  </div>
                );
                // Reportes de error: el nuevo lleva a la bandeja admin; los cambios de estado, a "Mis reportes".
                const hrefReporte = e.tipo === 'REPORTE_ERROR' ? '/admin/errores' : e.tipo?.startsWith('REPORTE_ERROR_') ? '/mis-reportes' : null;
                const href = urlDeNotificacion(e) ?? (e.licitacion_codigo ? `/licitacion/${encodeURIComponent(e.licitacion_codigo)}` : hrefReporte);
                return href
                  ? <Link key={e.id || i} href={href} onClick={() => setOpen(false)}>{content}</Link>
                  : <div key={e.id || i}>{content}</div>;
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ThemeToggle() {
  const { tema, alternar } = useTheme();
  const oscuro = tema === 'oscuro';
  return (
    <Tooltip label={oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}>
      <button
        onClick={alternar}
        className="relative p-2 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.08] transition-colors"
        aria-label={oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      >
        {oscuro ? <Sun size={18} /> : <Moon size={18} />}
      </button>
    </Tooltip>
  );
}

function TopBar({ breadcrumb, onOpenMobile }: { breadcrumb?: BreadcrumbItem[]; onOpenMobile: () => void }) {
  const { usuario } = useSession();
  const hora = new Date().getHours();
  const saludo = hora < 12 ? 'Buenos días' : hora < 18 ? 'Buenas tardes' : 'Buenas noches';
  const nombre = usuario?.nombre?.split(' ')[0] || usuario?.email?.split('@')[0] || '';

  return (
    <header className="sticky top-0 z-40 bg-white/85 dark:bg-[#14161c]/85 backdrop-blur-md border-b border-slate-200/70 dark:border-white/[0.07] px-4 sm:px-6 h-14 flex items-center gap-3 flex-shrink-0 transition-colors">
      <button
        onClick={onOpenMobile}
        className="lg:hidden p-2 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.08] transition-colors"
        aria-label="Abrir menú"
      >
        <MenuIcon size={18} />
      </button>

      <div className="flex-1 min-w-0">
        {breadcrumb && breadcrumb.length > 0 ? (
          <nav className="flex items-center gap-1 text-[13px]">
            {breadcrumb.map((item, i) => (
              <span key={i} className="flex items-center gap-1">
                {i > 0 && <ChevronRight size={12} className="text-slate-300 dark:text-slate-600 flex-shrink-0" />}
                {item.href
                  ? <Link href={item.href} className="text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 transition-colors">{item.label}</Link>
                  : <span className="text-slate-800 dark:text-slate-100 font-semibold truncate">{item.label}</span>}
              </span>
            ))}
          </nav>
        ) : (
          <p className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">{saludo}{nombre ? `, ${nombre}` : ''}</p>
        )}
      </div>

      <div className="flex items-center gap-1.5 flex-shrink-0">
        <NotificacionesBell />
        <ThemeToggle />
        <Link
          href="/perfil"
          title="Mi perfil"
          className="p-2 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.08] transition-colors"
          aria-label="Perfil"
        >
          <Settings size={18} />
        </Link>
      </div>
    </header>
  );
}

export function AppLayout({ children, breadcrumb }: AppLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { usuario } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [avisoPerfilCerrado, setAvisoPerfilCerrado] = useState(false);

  // Perfil de Compras: cualquier página fuera de su lista lo devuelve a Compras. Es solo de
  // navegación: los datos siguen protegidos por los chequeos de cada API.
  useEffect(() => {
    if (!usuario || usuario.rol === 'admin' || !usuario.permisos?.solo_compras) return;
    if (!PAGINAS_SOLO_COMPRAS.some(p => pathname === p || pathname.startsWith(p.endsWith('/') ? p : p + '/'))) router.replace('/compras');
  }, [usuario, pathname, router]);

  // Empresa-cliente sin configurar: su admin aterriza en /mi-empresa (sugerencias desde su RUT) hasta que guarde.
  // Se pregunta una vez por pestaña para no golpear la API en cada navegación.
  useEffect(() => {
    if (usuario?.rol !== 'admin' || !usuario.clienteId || usuario.clienteId === 1 || pathname.startsWith('/mi-empresa')) return;
    try { if (sessionStorage.getItem('empresa-configurada')) return; } catch { /* sin storage: se pregunta igual */ }
    fetch('/api/mi-empresa/configuracion').then(r => r.json()).then(d => {
      if (d?.aplica && d.pendiente) router.replace('/mi-empresa');
      else try { sessionStorage.setItem('empresa-configurada', '1'); } catch { /* nada */ }
    }).catch(() => {});
  }, [usuario, pathname, router]);

  // Atajo ⌘K / Ctrl+K → buscador (solo admin, que es quien tiene acceso a "/").
  // Hace real el hint que muestra la búsqueda rápida del sidebar.
  useEffect(() => {
    if (!usuario?.permisos?.buscador_licitaciones) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        router.push('/');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [usuario?.rol, router]);

  return (
    // overflow-clip (no hidden): con hidden un scrollIntoView que no cabe en <main> desplaza TODA la app
    // hacia arriba y queda un tramo en blanco abajo con el menú lateral cortado.
    <div className="relative flex h-screen bg-[var(--color-surface-2)] overflow-clip transition-colors">
      <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="flex-1 flex flex-col overflow-clip min-w-0">
        <TopBar breadcrumb={breadcrumb} onOpenMobile={() => setMobileOpen(true)} />
        {/* No bloqueante: falta el teléfono de contacto (perfil profesional, migración 125) */}
        {usuario?.perfilPendiente && !avisoPerfilCerrado && pathname !== '/perfil' && (
          <div className="flex items-center gap-3 px-4 py-2 bg-teal-50 dark:bg-teal-500/10 border-b border-teal-100 dark:border-teal-500/20 text-[12.5px] text-teal-800 dark:text-teal-200">
            <User size={14} className="flex-shrink-0" />
            <span className="flex-1 min-w-0">Completa tu perfil: falta tu teléfono de contacto.</span>
            <Link href="/perfil" className="font-semibold underline underline-offset-2 whitespace-nowrap">Completar ahora</Link>
            <button onClick={() => setAvisoPerfilCerrado(true)} aria-label="Cerrar aviso" className="p-0.5 hover:bg-teal-100 dark:hover:bg-white/10 rounded"><X size={13} /></button>
          </div>
        )}
        <main className="@container flex-1 overflow-y-auto">{children}</main>
      </div>
      {/* Bloqueante: licitaciones vencidas sin resolver (postulada/descartadas) */}
      <CierreVencidoModal />
      {/* No bloqueante: aviso de que hay algo esperando aprobación en /aprobaciones */}
      {/* Pila única abajo a la derecha, por encima de los toasts (bottom-5, ~56 px): así no se montan entre sí */}
      <div className="fixed bottom-24 right-4 z-[110] w-[calc(100vw-2rem)] max-w-sm flex flex-col-reverse gap-3 pointer-events-none [&>*]:pointer-events-auto">
        <AprobacionPendienteModal />
        <AvisoComprasModal />
      </div>
      <EntregaPendienteModal />
      {/* Bloqueante: la OC del cliente se canceló y los encargados tienen que fundamentar por qué */}
      <ModalFundamentoCancelacion />
    </div>
  );
}
