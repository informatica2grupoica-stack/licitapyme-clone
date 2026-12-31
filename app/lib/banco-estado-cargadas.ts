// app/lib/banco-estado-cargadas.ts
// Lo que la extensión vio en BancoEstado → Consultar → «En Autorización» (cargado, espera que lo aprueben), cruzado con los pagos abiertos
// (docs/memoria/bancos.md, 2026-12-30). Mismas reglas que «Revisar Security»: RUT y N° de OC. El que está completo pasa solo a «En el banco».
import { ahoraChileSQL } from '@/app/lib/tz';
import { comparar, guardarEnBanco, numeros, vigilarCerrados } from '@/app/lib/compras-robot-security';
import { elegirBanco, listarPorHacer, subirAlBanco, type Actor, type PagoPorHacer } from '@/app/lib/compras-pagos-por-hacer';
import { dudaAbierta, type CargadaSecurity } from '@/app/lib/compras-robot-security-core';
import { otraCuenta, type PendienteRecibida, type TransferenciaRecibida } from '@/app/lib/banco-estado-recibir-core';

/** Quien lee el banco puede no ser quien cargó: las asistentes comparten el usuario del banco y se turnan. Es quien lo llenó; si no se sabe y quien lee solo sube los suyos, quien lo mandó. */
const quienCargo = (p: PagoPorHacer, lee: Actor): Actor => p.reserva ? { id: p.reserva.por, nombre: p.reserva.porNombre } : lee.propios && p.creadoPor ? { id: p.creadoPor, nombre: p.creadoPorNombre } : lee;

export async function anotarCargadas(clienteId: number, actor: Actor, pendientes: PendienteRecibida[], pagadas: TransferenciaRecibida[], prueba = false): Promise<{ subidos: number; /** Quedó anotado en todos los pagos. */ completo: boolean }> {
  if (process.env.NODE_ENV !== 'production' && !prueba) return { subidos: 0, completo: false };   // una copia de prueba usa la base real
  const ahora = ahoraChileSQL(), comun = { creadaPor: '', bancoDestino: '' };
  const cargadas: CargadaSecurity[] = [
    ...pendientes.map(t => ({ ...comun, numero: t.numero, fecha: ahora, monto: t.monto, estado: 'PENDIENTE' as const, espera: 'aprobacion' as const, rut: t.rut, referencia: t.concepto, cuenta: t.cuenta, nombre: t.nombre, tipoCuenta: '' })),
    // El banco da solo el día: cuenta como hecha al final de ese día, para no dejar fuera la de hoy.
    ...pagadas.map(t => ({ ...comun, numero: t.numero, fecha: `${t.fecha} 23:59:59`, monto: t.monto, estado: 'PAGADA' as const, rut: t.rut, referencia: t.concepto, cuenta: t.cuenta, nombre: t.nombre, tipoCuenta: t.tipoCuenta })),
  ];
  let subidos = 0, completo = false;
  try {
    const pagos = await listarPorHacer(clienteId);
    for (const p of pagos) {
      if ((p.estado !== 'POR_REVISAR' && p.estado !== 'SUBIDO') || p.proveedor?.extranjero || p.robotSituacion === 'en_curso') continue;
      const e = await comparar(clienteId, p, cargadas), suya = p.enBanco?.banco === 'bancoestado';
      if (!e.filas.length && (!suya || (!p.enBanco!.filas.length && !p.enBanco!.duda)) && !(e.duda && p.banco === 'bancoestado')) continue;   // lo que se vio en Security no se borra
      e.banco = 'bancoestado';
      const deAqui = pendientes.filter(t => e.filas.some(f => f.estado === 'PENDIENTE' && f.numero === t.numero));
      e.duda = [e.duda, otraCuenta(deAqui, p.proveedor?.banco?.numero ?? null)].filter(Boolean).join(' ') || null;
      e.filas = e.filas.map(f => f.estado === 'PAGADA' ? { ...f, fecha: f.fecha.slice(0, 10) } : f);
      if (p.banco === 'security' && p.enBanco?.filas.length && !suya) continue;   // ya tiene lo suyo en Security
      await guardarEnBanco(clienteId, p.id, e);
      if (p.estado !== 'POR_REVISAR' || p.banco === 'security' || e.falta || e.sobra || dudaAbierta(e, p.dudaRevisada) || !deAqui.length) continue;
      try {
        if (!p.banco) await elegirBanco(clienteId, [p.id], 'bancoestado', actor);
        await subirAlBanco(clienteId, [p.id], `Encontrado en BancoEstado. N° ${numeros(e)}`.slice(0, 500), async () => [], false, quienCargo(p, actor));
        subidos++;
      } catch { /* p. ej. falta revisar al proveedor: queda a la vista que ya está cargado */ }
    }
    await vigilarCerrados(clienteId, pagos, cargadas, 'bancoestado');
    completo = true;
  } catch (e) { console.error('[bancoestado][cargadas]', String(e).slice(0, 200)); }   // los movimientos ya quedaron guardados
  return { subidos, completo };
}
