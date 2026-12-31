// app/lib/etapas-pago-core.ts
// EN QUÉ ETAPA ESTÁ LA PLATA DE UN PAGO (pedido del dueño, 30-dic-2026): falta subir → subido, pendiente → realizado. Junta en una sola lista lo que dice
// «Estado de transferencias» (`enBanco`) y los movimientos leídos (`visto`), para que una transferencia no salga dos veces. Solo ordena lo que ya se sabe.
import { TOLERANCIA } from '@/app/lib/banco-match-core';
import { numerosDeOperacion, type VistoEnBanco } from '@/app/lib/pago-en-banco-core';
import type { EnBanco, Espera } from '@/app/lib/compras-robot-security-core';

export interface FilaEtapa { monto: number; banco: string; fecha: string; persona: string; /** N° de operación. */ numero: string | null; /** N° con que sale en los movimientos; null = todavía no se ve ahí, o es el mismo. */ cartola: string | null;
  enMovimientos: boolean; sinRegistrar: boolean; otroRut: boolean; /** Qué le falta en el banco. */ espera?: Espera }
export interface EtapasPago {
  porSubir: number;
  /** `declarado` = alguien lo marcó subido y nadie lo ha visto cargado en el banco. */ pendiente: { monto: number; filas: FilaEtapa[]; declarado: boolean };
  /** `sinVer` = anotado como pagado sin una transferencia del banco que lo respalde. */ realizado: { monto: number; filas: FilaEtapa[]; sinVer: number };
  /** Lo que escribió quien lo subió; null si solo repite los N° que ya están en la lista. */ comentario: string | null;
}

const suma = (l: { monto: number }[]) => l.reduce((s, x) => s + x.monto, 0);

export function etapasDelPago(p: { estado: string; banco: string | null; monto: number; pagado: number; subidoTexto: string | null; enBanco: EnBanco | null; visto: VistoEnBanco | null }): EtapasPago {
  const abierta = p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO', e = p.enBanco, banco = e?.banco ?? 'security', v = p.visto;
  const movimientos = [...(v?.filas ?? []).map(t => ({ t, nueva: false })), ...(v?.porRegistrar ?? []).map(t => ({ t, nueva: true }))];
  const realizadas: FilaEtapa[] = [], pendientes: FilaEtapa[] = [];
  // Pagadas primero: así un movimiento no se le asigna a una pendiente del mismo monto.
  for (const f of [...(e?.filas ?? [])].sort((a, b) => Number(a.estado === 'PENDIENTE') - Number(b.estado === 'PENDIENTE'))) {
    // Una pendiente pasó a realizada solo si los movimientos se leyeron después de verla pendiente.
    const puede = f.estado === 'PAGADA' || (!!v?.leido && v.leido > e!.at);
    const i = puede ? movimientos.findIndex(({ t }) => t.banco === banco && Math.abs(t.monto - f.monto) < 1 && t.fecha.slice(0, 10) >= f.fecha.slice(0, 10)) : -1;
    const m = i >= 0 ? movimientos.splice(i, 1)[0] : null;
    if (!m && !abierta) continue;   // un pago cerrado se mira por sus movimientos: esta lista ya quedó vieja
    const fila = { monto: f.monto, banco, fecha: f.fecha, persona: f.creadaPor, numero: f.numero || null, cartola: m && m.t.numero !== f.numero ? m.t.numero : null, enMovimientos: !!m, sinRegistrar: !!m?.nueva, otroRut: !!m?.t.otroRut, ...(!m && f.espera ? { espera: f.espera } : {}) };
    (f.estado === 'PAGADA' || m ? realizadas : pendientes).push(fila);
  }
  for (const { t, nueva } of movimientos) realizadas.push({ monto: t.monto, banco: t.banco, fecha: t.fecha, persona: '', numero: t.numero, cartola: null, enMovimientos: true, sinRegistrar: nueva, otroRut: t.otroRut });
  for (const l of [realizadas, pendientes]) l.sort((a, b) => a.fecha.localeCompare(b.fecha));

  // `falta` y `sobra` salieron de restarle al pago lo pagado y lo pendiente: al revés, dan lo que el banco mostraba pagado.
  const segunBanco = abierta && e ? p.monto - e.falta + e.sobra - suma(e.filas.filter(f => f.estado === 'PENDIENTE')) : 0;
  const realizado = Math.max(p.pagado + suma(v?.porRegistrar ?? []), segunBanco), queda = abierta ? Math.max(0, p.monto - realizado) : 0;
  const declarado = p.estado === 'SUBIDO' && !e?.filas.length && queda > 0;
  const sinVer = p.pagado - Math.max(v?.monto ?? 0, suma(realizadas.filter(f => !f.sinRegistrar)));
  const numeros = new Set([...realizadas, ...pendientes].flatMap(f => [f.numero, f.cartola]).filter(n => n != null).map(n => n.replace(/^0+/, ''))), texto = p.subidoTexto?.trim() ?? '', escritos = numerosDeOperacion(texto);
  return {
    porSubir: declarado || e?.sobra ? 0 : e?.filas.length ? Math.min(e.falta, queda) : queda,
    pendiente: { monto: declarado ? queda : suma(pendientes), filas: pendientes, declarado },
    realizado: { monto: realizado, filas: realizadas, sinVer: sinVer > TOLERANCIA ? sinVer : 0 },
    comentario: !texto || (escritos.length > 0 && escritos.every(n => numeros.has(n)) && !/\p{L}/u.test(texto)) ? null : texto,
  };
}
