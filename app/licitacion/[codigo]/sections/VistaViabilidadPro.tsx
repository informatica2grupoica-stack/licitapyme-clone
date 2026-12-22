'use client';

// Cabecera ejecutiva, presupuesto por línea, requisitos excluyentes y pauta compacta de la vista v4.
// PRUEBA en local (18-dic-2026): solo presentación, con los mismos datos del informe.

import { useState } from 'react';
import { IconAlertTriangle, IconChevronDown, IconClock, IconCoin, IconStack2, IconShieldExclamation } from '@tabler/icons-react';
import { ACCION, tonoNivel } from './viabilidad-v4-bloques';
import { Cita, FraseCitada, NIVEL_VISTA, PERIODO, fmt, mayus, oracion, sinCA, valorMulta } from './viabilidad-v4-comun';

const CAJA = 'rounded-2xl border border-slate-200/75 bg-white shadow-xs dark:bg-slate-900 dark:border-slate-800';
const BADGE = 'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ring-1 ring-inset';
const TONO = {
  verde: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/40 dark:text-emerald-300',
  ambar: 'bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-950/40 dark:text-amber-300',
  rojo: 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-950/40 dark:text-rose-300',
  gris: 'bg-slate-50 text-slate-600 ring-slate-500/20 dark:bg-slate-800 dark:text-slate-300',
};
const NIVELES = ['EXCLUIDO', 'BAJO', 'MEDIO_BAJO', 'MEDIO', 'MEDIO_ALTO', 'ALTO', 'MUY_ALTO'];

function Kpi({ rotulo, valor, icono, nota, notaClase, cita, onClick, portada }: {
  portada?: boolean; rotulo: string; valor: string; icono?: React.ReactNode; nota?: string; notaClase?: string; cita?: any; onClick?: () => void;
}) {
  return (
    <div className={`min-w-0 p-3.5 @lg:p-4 ${portada ? 'bg-white dark:bg-slate-900' : 'bg-slate-50 dark:bg-slate-900'}`}>
      <p className="flex items-center gap-2 text-xs font-medium text-slate-500">{portada && <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-marca dark:bg-teal-950/40">{icono}</span>}{rotulo}</p>
      <p className={`flex items-center gap-1.5 break-words tabular-nums text-slate-900 dark:text-slate-50 ${portada ? 'mt-2 text-xl font-bold tracking-tight' : 'mt-1 text-base font-semibold @lg:text-lg'}`}>{!portada && icono}{valor}</p>
      {nota && <p className={`mt-0.5 text-[11.5px] leading-snug ${notaClase || 'text-slate-500'}`}>{nota}</p>}
      {cita && <div className="mt-2"><Cita cita={cita} compacta /></div>}
      {onClick && <button type="button" onClick={onClick} className="mt-2 text-xs font-medium text-marca hover:text-marca-fuerte">Ver detalle →</button>}
    </div>
  );
}

// Nivel y «qué hacer» en una franja: la usan la portada de viabilidad y la cabecera del negocio, para que se vean iguales.
// El nivel va con barra recta y continua (el arco se cortaba con el texto y no gustó).
export function FranjaNivel({ score, onVer, children, sinAccion }: { score: any; onVer?: () => void; children?: React.ReactNode; sinAccion?: boolean }) {
  const nv = NIVEL_VISTA[score?.nivel] || NIVEL_VISTA.MEDIO;
  const ac = ACCION[score?.accion_asistente] || ACCION.CONSULTAR_CA;
  const color = tonoNivel(nv.cls);
  const tramos = NIVELES.indexOf(score?.nivel) + 1;
  return (
    <div className="@container">
      <div className="flex flex-col items-center gap-4 px-5 py-5 @2xl:flex-row @2xl:gap-6">
        <div className="w-52 shrink-0 text-center" title={nv.tip}>
          <p className="text-xs font-medium text-slate-500">Nivel de atractivo</p>
          <p className="mt-1 text-[28px] font-bold leading-tight tracking-tight" style={{ color }}>{mayus(nv.label.toLowerCase())}</p>
          <div aria-hidden className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(tramos / NIVELES.length) * 100}%`, background: color }} />
          </div>
        </div>
        {(!sinAccion || children) && <div className="min-w-0 flex-1 self-stretch border-t border-slate-100 pt-4 @2xl:flex @2xl:flex-col @2xl:justify-center @2xl:border-l @2xl:border-t-0 @2xl:pl-6 @2xl:pt-0 dark:border-slate-800">
          {!sinAccion && <div className="flex items-center gap-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white [&>svg]:h-6 [&>svg]:w-6" style={{ background: color }}>{ac.icono}</span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500">Qué hacer</p>
              <p className="text-lg font-semibold leading-snug text-slate-900 dark:text-slate-50">{mayus(sinCA(score?.accion_texto)) || '—'}</p>
              {onVer && <button type="button" onClick={onVer} className="mt-1 text-[13px] font-medium text-marca hover:text-marca-fuerte">Ver análisis →</button>}
            </div>
          </div>}
          {children}
        </div>}
      </div>
    </div>
  );
}

// Los 4 datos clave. Sin `onVerPlazos` (cabecera del negocio) no muestra citas: ahí no hay visor.
export function KpisClave({ informe, onVer, portada }: { informe: any; portada?: boolean; onVer?: (tab: 'resumen' | 'plazos' | 'productos') => void }) {
  const pres = informe.presupuesto || {};
  const adj = informe.adjudicacion || {};
  const plazos = informe.plazos || {};
  const atraso = informe.multas?.atraso || null;
  const excluyente = pres.caracter === 'EXCLUYENTE';
  const hayPres = Number(pres.bruto) > 0;
  const entrega = plazos.plazo_entrega?.max ? String(plazos.plazo_entrega.max).toLowerCase() : '';
  // «Máx. 14» sin unidad no se entendía; si el valor ya la trae, no se repite.
  const unidad = entrega && !/[a-z]/.test(entrega) ? String(plazos.plazo_entrega?.unidad || '').toLowerCase() : '';
  const previo = plazos.plazo_previo ? Number(plazos.plazo_previo.total_dias_corridos) : 0;
  const multaDia = atraso?.calculo?.pesos_dia_estimado;
  const citas = !!onVer;
  return (
      <div className="grid grid-cols-2 gap-px border-t border-slate-100 bg-slate-100 @3xl:grid-cols-4 dark:border-slate-800 dark:bg-slate-800">
        <Kpi portada={portada} rotulo="Presupuesto disponible" icono={portada ? <IconCoin size={16} /> : undefined} valor={hayPres ? fmt(pres.bruto) : 'No declarado'}
          nota={excluyente ? 'Tope excluyente: si lo superas, quedas fuera' : hayPres ? 'No declarado como excluyente' : undefined}
          notaClase={excluyente ? 'font-medium text-rose-600' : undefined} cita={!citas ? undefined : hayPres ? pres.cita : pres.mencion_interna?.cita} onClick={onVer && (() => onVer('resumen'))} />
        <Kpi portada={portada} rotulo="Tipo de adjudicación" icono={<IconStack2 size={16} className={portada ? '' : 'text-slate-400'} />}
          valor={adj.resultado === 'POR_LINEAS' ? 'Por línea' : adj.resultado === 'GLOBAL' ? 'Global' : 'No está claro'}
          nota={adj.cotizar_100_texto ? mayus(adj.cotizar_100_texto) : undefined} onClick={onVer && (() => onVer('productos'))} />
        <Kpi portada={portada} rotulo="Plazo de entrega" icono={<IconClock size={16} className={portada ? '' : 'text-slate-400'} />} valor={entrega ? `Máx. ${entrega} ${unidad}`.trim() : 'No indicado'}
          nota={previo > 0 ? `Plazo previo: ${plazos.plazo_previo.al_menos ? 'al menos ' : ''}${previo} días corridos` : undefined}
          cita={citas ? plazos.plazo_entrega?.cita : undefined} onClick={onVer && (() => onVer('plazos'))} />
        <Kpi portada={portada} rotulo="Multa por atraso" icono={<IconShieldExclamation size={16} className={portada ? '' : 'text-slate-400'} />}
          valor={atraso?.existe === false ? 'No hay' : multaDia != null ? `≈ ${fmt(multaDia)}` : atraso?.valor ? valorMulta(atraso) : '—'}
          nota={atraso?.existe !== false && (multaDia != null || atraso?.valor) ? `Por ${PERIODO[String(atraso?.periodo || '').toUpperCase()] || 'día'} de atraso` : undefined}
          onClick={onVer && (() => onVer('plazos'))} />
      </div>
  );
}

export function AvisosNivel({ informe, esCA }: { informe: any; esCA: boolean }) {
  const [verDesglose, setVerDesglose] = useState(false);
  const s = informe.score || {};
  const avisos: string[] = Array.isArray(s.avisos) ? s.avisos : [];
  if (!avisos.length && !(esCA && s.pasos?.length)) return null;
  return (
    <section className={`${CAJA} p-5 space-y-2`}>
      {avisos.map((a, i) => <p key={i} className="flex items-start gap-1.5 text-[13px] text-amber-700 dark:text-amber-300"><IconAlertTriangle size={14} className="mt-0.5 shrink-0" />{a}</p>)}
      {esCA && (s.pasos?.length ?? 0) > 0 && (
        <div>
          <button type="button" onClick={() => setVerDesglose(v => !v)} className="inline-flex items-center gap-1 text-xs font-medium text-marca">
            <IconChevronDown size={13} className={verDesglose ? 'rotate-180' : ''} /> Desglose del nivel (solo admin)
          </button>
          {verDesglose && s.pasos.map((p: any, i: number) => <p key={i} className="mt-1 text-xs text-slate-500"><span className="font-medium text-slate-700 dark:text-slate-200">{p.regla}</span> · {p.efecto} · {p.dato}</p>)}
        </div>
      )}
    </section>
  );
}

export function HeroPro({ informe, onVer, pestanas, sinAccion }: { sinAccion?: boolean; informe: any; onVer: (tab: 'resumen' | 'plazos' | 'productos') => void; pestanas: React.ReactNode }) {
  const s = informe.score || {};
  const t = informe.tarjeta_decision || {};
  const enRevision = informe.veredicto?.estado_veredicto === 'REVISION_HUMANA';
  const datos = String(s.resumen_pantalla || '').replace(/^[A-ZÁÉÍÓÚ ]+ · /, '').split(' · ').filter(Boolean).map(mayus);
  // «OPORTUNIDAD DE NEGOCIO: Implementos» → solo la parte en mayúsculas pasa a oración.
  const titular = oracion(sinCA(t.titular)).replace(/^[A-ZÁÉÍÓÚÑ ]{8,}(?=:)/, x => mayus(x.toLowerCase()));

  return (
    <section className={`${CAJA} overflow-hidden`}>
      <div className="bg-teal-800 px-5 py-5 @lg:px-6 dark:bg-teal-900">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-2 py-1 text-xs font-medium text-white">
          <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${enRevision ? 'bg-amber-300' : 'bg-white'}`} />{enRevision ? 'Revisión humana' : 'Definitivo'}
        </span>
        {titular && <h2 className="mt-2.5 break-words text-xl font-semibold leading-snug tracking-tight text-white @lg:text-[22px]">{titular}</h2>}
        {datos.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {datos.map((d, i) => <li key={i} className="rounded-lg bg-white/10 px-2.5 py-1 text-[13px] font-medium text-teal-50">{d}</li>)}
          </ul>
        )}
      </div>
      <FranjaNivel score={s} sinAccion={sinAccion}>
        {s.motivo_exclusion && (
          <div className="mt-3 text-[13px] text-rose-700 dark:text-rose-300">
            <p><span className="font-medium">Motivo:</span> {s.motivo_exclusion.texto}</p>
            <FraseCitada cita={s.motivo_exclusion.cita} />
            <Cita cita={s.motivo_exclusion.cita} />
          </div>
        )}
      </FranjaNivel>

      <KpisClave informe={informe} onVer={onVer} portada />
      {pestanas}
    </section>
  );
}

export function PresupuestoLineas({ informe }: { informe: any }) {
  const pres = informe.presupuesto || {};
  const lineas: any[] = Array.isArray(pres.por_linea_interpretado) ? pres.por_linea_interpretado : [];
  const crudas: any[] = Array.isArray(pres.por_linea) ? pres.por_linea : [];
  const total = lineas.reduce((a, l) => a + (Number(l.monto_pesos) || 0), 0);
  // El nombre de la línea viene en la lectura cruda ("L1 MOBILIARIO GENERAL"); la interpretada trae solo "L1".
  const nombreDe = (l: any) => String(crudas.find(c => String(c.linea || '').split(' ')[0] === l.linea)?.linea || '').slice(String(l.linea).length).trim();

  if (!total) return null;
  return (
      <section className={`${CAJA} p-6`}>
        <h3 className="text-[15px] font-semibold text-slate-900 dark:text-slate-50">Estructura del presupuesto</h3>
        {total > 0 ? (
          <ul className="mt-4 max-h-[26rem] space-y-4 overflow-y-auto">
            {lineas.map(l => {
              const pct = (Number(l.monto_pesos) || 0) / total * 100;
              return (
                <li key={l.linea}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 text-slate-700 dark:text-slate-300"><span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">{l.linea}</span> {oracion(nombreDe(l))}</span>
                    <span className="shrink-0 tabular-nums font-semibold text-slate-900 dark:text-slate-50">{fmt(l.monto_pesos)} <span className="ml-1 text-xs font-normal text-slate-500">{Math.round(pct)} %</span></span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-marca" style={{ width: `${pct}%` }} /></div>
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>
  );
}
