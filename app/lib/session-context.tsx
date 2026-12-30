'use client';

// app/lib/session-context.tsx
// Contexto global de sesión — disponible en todos los componentes cliente
import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';

export interface UsuarioSession {
  id: number;
  email: string;
  nombre: string | null;
  empresa: string | null;
  rol: 'admin' | 'usuario' | 'externo';
  // Multi-cliente: empresa del usuario y módulos que tiene activos (Grupo ICA = todos). Lo bloqueado se muestra en gris;
  // el servidor lo hace cumplir igual (proxy.ts + permisos enmascarados).
  clienteId?: number;
  clienteNombre?: string;
  modulos?: string[];
  // Permisos granulares (admin = todos). El cliente los usa para mostrar/ocultar UI;
  // el servidor SIEMPRE reverifica en cada endpoint (no confía solo en esto).
  permisos?: {
    ver_otros_negocios?: boolean;
    acceso_radar?: boolean;
    comentar_viabilidad?: boolean;
    exportar?: boolean;
    alertas_anexos?: boolean;
    aprobar_comercial?: boolean;
    entrega_proyectos?: boolean;
    repartir_puente?: boolean;
    viabilidad_automatica?: boolean;
    compras?: boolean;
    compras_administracion?: boolean;
    compras_pagar?: boolean;
    compras_pagar_propios?: boolean;
    // «Pagos por hacer» y «Conciliación» en solo lectura.
    compras_pagos_ver?: boolean;
    compras_sin_pagos?: boolean;
    anexos_claude?: boolean;
    compras_bodega?: boolean;
    // Único permiso que NO viene gratis con `rol==='admin'` (10-sep-2026) — ver api-auth.ts.
    compras_todo?: boolean;
    // Perfil de Compras: menú y páginas limitados a los módulos de Compras.
    solo_compras?: boolean;
    // Compras en SOLO LECTURA: ve el módulo y sus catálogos, no puede modificar nada.
    compras_ver?: boolean;
    compras_auditor?: boolean;
    // Costeo del sistema y Auditor Técnico del negocio (28-sep-2026): admin-only por defecto,
    // estos dos permisos dejan trabajarlos a un asistente puntual sin abrirlos a todos.
    costeo_editor?: boolean;
    costeo_ver?: boolean;
    auditor_tecnico?: boolean;
    // Auditor de Compra del negocio (28-sep-2026): mismo criterio, gateado por hayGanado en vez
    // de infoComercialLista.
    auditor_compra?: boolean;
    // Aprobar dentro del Auditor sin ser jefe de ventas, y el creador de anexos (05-oct-2026).
    auditor_aprobar?: boolean;
    anexos?: boolean;
    // Exportar el costeo digital a Excel (16-oct-2026).
    costeo_exportar?: boolean;
    // Botones del Costeo digital (30-oct-2026).
    costeo_agregar_fila?: boolean;
    costeo_agregar_gasto?: boolean;
    costeo_agregar_adicional?: boolean;
    costeo_editar_postulado?: boolean;
    // Administración con casilla propia (23-nov-2026). Admin = todos.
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
    // "CA" (07-oct-2026): crea/ve las reglas aprendidas de viabilidad. No viene gratis con admin.
    reglas_ia?: boolean;
    /** Solo el dueño (superadmin): botones «Cerrar licitación» / «Licitación cancelada» en Compras. */
    cerrar_licitaciones?: boolean;
    // Burbuja de chat IA (20-oct-2026): de la licitación y general. Admin siempre.
    chat_licitacion?: boolean;
    chat_global?: boolean;
  };
  // Frente C.1: ¿ve por defecto solo la Tarjeta de Decisión (resumen) en vez de los 4 módulos
  // de detalle? El propio usuario puede graduarse desde el botón "Ver análisis completo".
  modoPrincipiante?: boolean;
  // Datos de contacto (migración 125). `perfilPendiente` = aún no tiene teléfono → aviso en el layout.
  telefono?: string | null;
  cargo?: string | null;
  tieneFoto?: boolean;
  perfilPendiente?: boolean;
}

interface SessionContextType {
  usuario: UsuarioSession | null;
  cargando: boolean;
  recargarSesion: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextType>({
  usuario: null,
  cargando: true,
  recargarSesion: async () => {},
  logout: async () => {},
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<UsuarioSession | null>(null);
  const [cargando, setCargando] = useState(true);

  const recargarSesion = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me');
      const data = await res.json();
      setUsuario(data.autenticado ? data.usuario : null);
    } catch {
      setUsuario(null);
    } finally {
      setCargando(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setUsuario(null);
      window.location.href = '/bienvenida';
    }
  }, []);

  useEffect(() => {
    recargarSesion();
  }, [recargarSesion]);

  return (
    <SessionContext.Provider value={{ usuario, cargando, recargarSesion, logout }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  return useContext(SessionContext);
}

/** Sube al banco solo los pagos que mandó (`compras_pagar_propios`). El servidor lo decide igual: `alcancePagos`. */
export const subeSoloLosSuyos = (u: UsuarioSession | null): boolean =>
  !!u && u.rol !== 'admin' && !!u.permisos?.compras_pagar_propios && !u.permisos.compras_pagar && !u.permisos.compras_sin_pagos;

/** Mira los pagos sin poder tocar nada: no sube los de todos ni los suyos. El servidor lo decide igual: `soloVePagos` de api-auth. */
export const soloMiraPagos = (u: UsuarioSession | null): boolean =>
  !!u?.permisos?.compras_pagos_ver && (!!u.permisos.compras_sin_pagos || !(u.rol === 'admin' || u.permisos.compras_pagar || u.permisos.compras_pagar_propios));

/** ¿La empresa del usuario tiene este módulo activo? Si la sesión aún no trae módulos (sesión vieja), se asume que sí. */
export function tieneModulo(usuario: UsuarioSession | null, modulo: string): boolean {
  if (!usuario) return false;
  return usuario.modulos ? usuario.modulos.includes(modulo) : true;
}
