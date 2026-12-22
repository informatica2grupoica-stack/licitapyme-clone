// Variante visual «v2» del detalle de un negocio (prueba local: /negocios/<id>?ux=v2).
// Solo cambia el armado de la pantalla (un shell, cabecera compacta, pestañas horizontales, secciones
// técnicas plegadas). No toca datos, endpoints ni reglas. Skill licitank-ux-audit.
'use client';

import Link from 'next/link';
import { createContext, useContext } from 'react';
import { IconArrowLeft, IconCalculator, IconChevronDown, IconSettings2, IconLayoutDashboard, IconFiles, IconListDetails, IconTargetArrow, IconTrophy, IconMessageQuestion, IconChecklist, IconSend } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';

// Las pantallas internas (Resumen, Documentos, Líneas…) leen aquí si están en la variante v2, sin pasar props por todos lados.
export const UxV2Ctx = createContext(false);
export const useUxV2 = () => useContext(UxV2Ctx);

const ICONO_TAB: Record<string, React.ReactNode> = {
  resumen: <IconLayoutDashboard size={16} stroke={1.75} />, documentos: <IconFiles size={16} stroke={1.75} />, items: <IconListDetails size={16} stroke={1.75} />,
  viabilidad: <IconTargetArrow size={16} stroke={1.75} />, resultado: <IconTrophy size={16} stroke={1.75} />, preguntas: <IconMessageQuestion size={16} stroke={1.75} />,
  comercial: <IconChecklist size={16} stroke={1.75} />, postulacion: <IconSend size={16} stroke={1.75} />,
};

export interface TabV2 { key: string; label: string; count?: number | null; alerta?: boolean; variante?: 'compra'; disabled?: boolean; bloqueado?: boolean; destacada?: boolean }

// Punto del semáforo por nivel de atractivo de la viabilidad (mismos colores que la franja grande).
const SEMAFORO: Record<string, { texto: string; punto: string }> = {
  MUY_ALTO:   { texto: 'Muy alto',   punto: 'bg-emerald-600' },
  ALTO:       { texto: 'Alto',       punto: 'bg-emerald-500' },
  MEDIO_ALTO: { texto: 'Medio alto', punto: 'bg-yellow-500' },
  MEDIO:      { texto: 'Medio',      punto: 'bg-yellow-500' },
  MEDIO_BAJO: { texto: 'Medio bajo', punto: 'bg-orange-500' },
  BAJO:       { texto: 'Bajo',       punto: 'bg-red-500' },
  EXCLUIDO:   { texto: 'Excluido',   punto: 'bg-red-700' },
};

function fechaCorta(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Una sola barra por negocio: ID, título, semáforo, cierre, responsable y 2 acciones; debajo, las pestañas.
export function HeaderNegocioV2({
  codigo, nombre, organismo, tipo, tipoColor, estadoMp, estadoPipeline, cierre, responsable, nivel,
  tabs, activa, onSelect, onVerViabilidad, onCosteo, extras, gestion, gestionAbierta, onGestion, cargando,
}: {
  codigo: string; nombre: string; organismo?: string | null; tipo?: string | null; tipoColor?: string | null;
  estadoMp?: string | null; estadoPipeline?: string | null; cierre: string | null; responsable?: string | null; nivel?: string | null;
  tabs: TabV2[]; activa: string; onSelect: (key: string) => void; onVerViabilidad: () => void; onCosteo?: () => void;
  extras?: React.ReactNode; gestion: React.ReactNode; gestionAbierta: boolean; onGestion: (abierta: boolean) => void; cargando?: boolean;
}) {
  const sem = nivel ? SEMAFORO[nivel] : null;
  const iniciales = (responsable || '?').split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div data-ux-v2-header className="sticky top-0 z-30 bg-white shadow-[0_4px_12px_-4px_rgba(15,23,42,0.18)] dark:bg-slate-900">
      <div className="flex items-center gap-3 px-4 py-2">
        <Link href="/negocios" title="Volver a Negocios" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-linea text-tinta-2 hover:bg-slate-50 hover:text-tinta dark:border-slate-700 dark:text-slate-300"><IconArrowLeft size={16} stroke={1.75} /></Link>
        <span className="shrink-0 rounded-md bg-slate-100 px-2 py-1 font-mono text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">{codigo}</span>
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-tight tracking-tight text-tinta dark:text-slate-50" title={nombre}>{nombre || 'Sin nombre'}</h1>
        <div className="flex shrink-0 items-center gap-2">
          {onCosteo && <Boton tamano="sm" variante="secundario" onClick={onCosteo} icono={<IconCalculator size={16} stroke={1.75} className="text-slate-400" />}>Costeo</Boton>}
          <Boton tamano="sm" variante="fantasma" onClick={() => onGestion(!gestionAbierta)} aria-expanded={gestionAbierta} icono={<IconSettings2 size={16} stroke={1.75} className="text-slate-400" />}>
            Gestión<IconChevronDown size={14} className={`text-slate-400 transition-transform ${gestionAbierta ? 'rotate-180' : ''}`} />
          </Boton>
        </div>
      </div>
      <div className="flex items-center gap-4 px-4 pb-1.5 text-xs text-slate-600 dark:text-slate-400">
        <p className="flex min-w-0 flex-1 items-center gap-2 truncate">
          {tipo && <span className="inline-flex shrink-0 items-center gap-1"><span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: tipoColor || '#64748b' }} />{tipo}</span>}
          {estadoMp && <span className="shrink-0">{estadoMp}</span>}
          {organismo && <span className="truncate">{organismo}</span>}
          {cargando && <span className="shrink-0 text-slate-400">Cargando…</span>}
          {extras}
        </p>
        <div className="flex shrink-0 items-center gap-3">
          {sem && (
            <button type="button" onClick={onVerViabilidad} title="Nivel de atractivo: abrir Viabilidad" className="inline-flex items-center gap-1.5 font-medium text-tinta hover:underline dark:text-slate-100">
              <span aria-hidden className={`h-2 w-2 rounded-full ${sem.punto}`} />Atractivo {sem.texto.toLowerCase()}
            </button>
          )}
          <span>Cierre <b className="font-semibold text-slate-900 dark:text-slate-100">{fechaCorta(cierre)}</b></span>
          {estadoPipeline && <span className="inline-flex items-center gap-1.5 font-medium text-tinta dark:text-slate-100"><span aria-hidden className="h-2 w-2 rounded-full bg-cyan-500" />{(estadoPipeline.charAt(0) + estadoPipeline.slice(1).toLowerCase()).replace(/_/g, ' ')}</span>}
          <span className="hidden items-center gap-1.5 text-slate-700 sm:inline-flex dark:text-slate-300" title="Responsable">
            <span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full bg-orange-600 text-[9px] font-semibold text-white">{iniciales}</span>{responsable || 'Sin asignar'}
          </span>
        </div>
      </div>
      <nav role="tablist" aria-label="Secciones del negocio" className="flex items-end gap-1 overflow-x-auto border-b-2 border-marca px-3 pt-1 [scrollbar-width:none]">
        {tabs.map(t => {
          const on = activa === t.key;
          const compra = t.variante === 'compra';
          return (
            <button key={t.key} role="tab" aria-selected={on} disabled={t.disabled} onClick={() => onSelect(t.key)}
              className={`${claseTabPrincipal(on)} ${t.bloqueado ? 'opacity-50' : ''} ${t.destacada && !on ? '!bg-amber-100 !text-amber-950 font-semibold' : ''}`}>
              <span aria-hidden className={`flex ${on ? 'text-white' : 'text-slate-400'}`}>{ICONO_TAB[t.key]}</span>{t.label}
              {t.destacada && <span className={`text-xs font-semibold ${on ? 'text-white' : 'text-amber-800 dark:text-amber-800'}`}>Nuevo</span>}
              {t.alerta && !t.destacada && !(t.count != null && t.count > 0) && <span aria-hidden title="Requiere trabajo" className="h-1.5 w-1.5 rounded-full bg-red-600" />}
              {t.count != null && t.count > 0 && (
                <span className={`text-xs font-semibold tabular-nums ${on ? 'text-white' : t.alerta ? 'text-red-600' : 'text-slate-500'}`}>{t.alerta && <span aria-hidden className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-red-600 align-middle" />}{t.count}</span>
              )}
            </button>
          );
        })}
      </nav>
      {gestionAbierta && <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-950">{gestion}</div>}
    </div>
  );
}

// Bloque técnico plegado por defecto (diagnóstico, logs, validadores). Con `activo` falso no cambia nada.
export function Plegable({ activo, titulo, nota, children, className = '', abierto = false }: {
  activo: boolean; titulo: string; nota?: string; children: React.ReactNode; className?: string; abierto?: boolean;
}) {
  if (!activo) return <>{children}</>;
  return (
    <details open={abierto} className={`group rounded-xl border border-linea bg-white shadow-tarjeta dark:border-slate-800 dark:bg-slate-900 ${className}`}>
      <summary className="flex cursor-pointer select-none list-none items-center gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
        <span className="text-[15px] font-semibold text-tinta dark:text-slate-100">{titulo}</span>
        {nota && <span className="hidden truncate text-xs text-tinta-2 @xl:inline dark:text-slate-400">{nota}</span>}
        <IconChevronDown size={16} className="ml-auto shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 border-t border-linea p-4 dark:border-slate-800">{children}</div>
    </details>
  );
}

// Pestañas PRINCIPALES del negocio (cabecera fija): la activa va en teal sólido, para que al bajar no se confundan con las
// lengüetas blancas de cada sección (dueño, 22-dic-2026).
const claseTabPrincipal = (on: boolean) => `flex shrink-0 items-center gap-2 rounded-t-lg px-3.5 py-2.5 text-[15px] sm:px-5 whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-marca/60 ${on
  ? 'bg-marca font-semibold text-white'
  : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-tinta dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'}`;

// Pestañas con FORMA de pestaña (estilo «lifted tabs» de DaisyUI): cada una es una lengüeta con borde; la activa es blanca,
// tiene borde más marcado y sombra suave arriba (sin línea de color) y se une al contenido; las demás son grises. Una sola definición para todo el Auditor.
export const claseTabV2 = (on: boolean) => `relative -mb-px flex shrink-0 items-center gap-1.5 rounded-t-lg border px-4 py-2 text-left text-sm whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 ${on
  ? 'z-10 border-slate-400 border-b-white bg-white font-semibold text-tinta shadow-[0_-1px_3px_rgba(15,23,42,0.08)] dark:border-slate-500 dark:border-b-slate-900 dark:bg-slate-900 dark:text-slate-50'
  : 'border-slate-200 bg-slate-100 font-medium text-tinta-2 hover:bg-slate-50 hover:text-tinta dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400 dark:hover:text-slate-200'}`;
export const claseBarraTabsV2 = 'flex flex-wrap items-end gap-1 border-b border-slate-300 dark:border-slate-600';

export function TabsV2<T extends string>({ items, valor, onCambio, aria, barra = true }: {
  items: { key: T; label: string; sub?: React.ReactNode; count?: number | null; punto?: string }[];
  valor: T; onCambio: (k: T) => void; aria: string; barra?: boolean;
}) {
  return (
    <div role="tablist" aria-label={aria} className={barra ? claseBarraTabsV2 : 'flex flex-wrap items-end gap-1'}>
      {items.map(it => {
        const on = it.key === valor;
        return (
          <button key={it.key} type="button" role="tab" aria-selected={on} onClick={() => onCambio(it.key)} className={claseTabV2(on)}>
            <span className="flex flex-col items-start">
              <span className="flex items-center gap-1.5"><span className="max-w-[240px] truncate">{it.label}</span>
                {it.count != null && it.count > 0 && <span className={`text-xs font-semibold tabular-nums ${on ? 'text-marca' : 'text-tinta-3'}`}>{it.count}</span>}</span>
              {it.sub != null && <span className="flex items-center gap-1.5 text-xs font-normal tabular-nums text-tinta-2">{it.punto && <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${it.punto}`} />}{it.sub}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
