// app/lib/banco-estado-recibir-core.ts
// Valida las transferencias que manda la extensión de BancoEstado (docs/memoria/bancos.md, 2026-12-14). Sin imports.
// Lo que llega del navegador no se da por bueno: fila que no se entiende se descarta.

export interface TransferenciaRecibida { numero: string; fecha: string; monto: number; nombre: string; rut: string; banco: string; /** N° de cuenta de destino; vacío si no llegó o no se entiende. */ cuenta: string; /** CCT, CTV, AHO o CRUT. */ tipoCuenta: string; concepto: string }

export const MAX_FILAS = 2000;

const texto = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** «04/12/2026» o «04/12/2026 17:46» → «2026-12-04»; null si no es una fecha real. */
export function fechaIso(v: unknown): string | null {
  const m = /^(\d{2})[/-](\d{2})[/-](\d{4})/.exec(String(v ?? ''));
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  // Ni fechas que no existen ni futuras (se deja un día de margen por la hora de Chile).
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso || d.getTime() > Date.now() + 86_400_000 ? null : iso;
}

export interface CompraRecibida { numero: string; fecha: string; monto: number; comercio: string }

/** Compras con débito leídas de la cartola: solo las líneas «COMPRA …» (las transferencias llegan por su lado). Sin RUT ni OC. */
export function limpiarCompras(filas: unknown): CompraRecibida[] {
  if (!Array.isArray(filas)) return [];
  return filas.slice(0, MAX_FILAS).flatMap(f => {
    const x = (f ?? {}) as Record<string, unknown>;
    const numero = texto(x.numero, 40), fecha = fechaIso(x.fecha), monto = Math.round(Number(x.monto)), descripcion = texto(x.descripcion, 100);
    const comercio = descripcion.replace(/^COMPRA\s+/i, '').replace(/\s+CL$/i, '').trim();
    if (!/^COMPRA\s/i.test(descripcion) || !comercio || !/^\d+$/.test(numero) || !fecha || !(monto > 0) || !Number.isSafeInteger(monto)) return [];
    return [{ numero, fecha, monto, comercio }];
  });
}

/** Cargada en el banco y todavía sin aprobar («En Autorización»): el banco no da su fecha. */
export interface PendienteRecibida { numero: string; monto: number; nombre: string; rut: string; cuenta: string; concepto: string }

/** null = no llegó la lista (extensión antigua o el banco no la entregó): no se toca nada. Vacía = no hay nada por aprobar. */
export function limpiarPendientes(filas: unknown): PendienteRecibida[] | null {
  if (!Array.isArray(filas)) return null;
  const buenas = filas.slice(0, MAX_FILAS).flatMap(f => {
    const x = (f ?? {}) as Record<string, unknown>, numero = texto(x.numero, 40), monto = Math.round(Number(x.monto));
    const rut = texto(x.rut, 15).toUpperCase().replace(/[^0-9K]/g, '').replace(/^0+/, '');
    if (!/^\d+$/.test(numero) || !rut || !(monto > 0) || !Number.isSafeInteger(monto)) return [];
    return [{ numero, monto, rut, nombre: texto(x.nombre, 80), cuenta: String(x.cuenta ?? '').replace(/\D/g, '').slice(0, 34), concepto: texto(x.concepto, 100) }];
  });
  return buenas.length === filas.length ? buenas : null;   // con una fila que no se entiende, la lista no es completa
}
/** Lo cargado va a una cuenta que no es la del pago. */
export function otraCuenta(pendientes: { cuenta: string }[], esperada: string | null): string | null {
  const plana = (t: string) => t.replace(/\D/g, '').replace(/^0+/, ''), buena = plana(esperada ?? '');
  const otra = buena ? pendientes.find(t => plana(t.cuenta) && plana(t.cuenta) !== buena) : undefined;
  return otra ? `En el banco va a otra cuenta (termina en ${plana(otra.cuenta).slice(-4)}). Revísalo antes de que lo aprueben.` : null;
}

export function limpiarTransferencias(filas: unknown): TransferenciaRecibida[] {
  if (!Array.isArray(filas)) return [];
  return filas.slice(0, MAX_FILAS).flatMap(f => {
    const x = (f ?? {}) as Record<string, unknown>;
    const numero = texto(x.numero, 40), fecha = fechaIso(x.fecha), monto = Math.round(Number(x.monto));
    const rut = texto(x.rut, 15).toUpperCase().replace(/[^0-9K]/g, '').replace(/^0+/, '');
    if (!/^\d+$/.test(numero) || !fecha || !(monto > 0) || !Number.isSafeInteger(monto)) return [];
    return [{ numero, fecha, monto, rut, nombre: texto(x.nombre, 80), banco: texto(x.banco, 40), cuenta: /^[\d\s.-]{4,34}$/.test(String(x.cuenta ?? '')) ? String(x.cuenta).replace(/\D/g, '') : '', tipoCuenta: texto(x.tipoCuenta, 10), concepto: texto(x.concepto, 100) }];
  });
}
