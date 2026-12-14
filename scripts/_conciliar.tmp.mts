// SOLO LECTURA: cualquier consulta que no sea SELECT/SHOW se rechaza.
import { readFileSync, writeFileSync } from 'node:fs';
for (const l of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = l.match(/^\s*(DB_[A-Z]+)\s*=\s*([^#\r\n]*)/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
}
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '3314';
const m: any = await import('@/app/lib/db');
const pool = m.default?.default ?? m.default;
for (const nombre of ['query', 'execute']) {
  const original = pool[nombre]?.bind(pool);
  if (!original) continue;
  pool[nombre] = (sql: any, p?: any) => {
    if (!/^\s*(\(?\s*SELECT|SHOW|WITH)/i.test(String(sql?.sql ?? sql))) throw new Error('escritura bloqueada: ' + String(sql).slice(0, 60));
    return original(sql, p);
  };
}
const pagosLib: any = await import('@/app/lib/compras-pagos-oc');
const banco: any = await import('@/app/lib/banco-movimientos');
const core: any = await import('@/app/lib/compras-pagos-oc-core');
const match: any = await import('@/app/lib/banco-match-core');

const [movs] = await pool.query(`SELECT id, banco, DATE_FORMAT(fecha,'%Y-%m-%d') f, cargo, documento, descripcion, negocio_id, oc_folio, pago_id FROM banco_movimiento WHERE cliente_id = 1 AND descripcion LIKE '%· RUT %' ORDER BY fecha`) as any;
const [negs] = await pool.query(`SELECT n.id, n.licitacion_codigo c FROM negocios n WHERE COALESCE(n.cliente_id,1) = 1 AND (
  n.licitacion_codigo IN (SELECT DISTINCT licitacion_codigo FROM obuma_compras WHERE licitacion_codigo IS NOT NULL)
  OR n.id IN (SELECT negocio_id FROM compras_oc_propia))`) as any;

const filas: any[] = [], usados = new Map<number, Set<string>>(), errores: string[] = [];
for (const n of negs as any[]) {
  try {
    const ocs = await pagosLib.ocsConFacturas(n.id);
    if (!ocs.length) continue;
    const pagos = await pagosLib.listarPagosOc(n.id);
    const { propuestas } = await banco.propuestasDeNegocio(n.id);
    for (const oc of ocs) {
      const folio = String(oc.folio);
      const est = core.estadoPagoOc(pagos.filter((p: any) => p.ocFolio === folio), oc);
      const enlazadas = (movs as any[]).filter(x => x.pago_id && x.negocio_id === n.id && x.oc_folio === folio);
      const prop = propuestas.find((p: any) => p.ocFolio === folio);
      const porNumero = (movs as any[]).filter(x => !x.pago_id && match.foliosDelAsunto(x.descripcion).includes(folio.toUpperCase()));
      let estado: string, trans: any[];
      if (enlazadas.length) { estado = 'CONCILIADA'; trans = enlazadas; }
      else if (prop) { estado = prop.confianza === 'alta' ? 'POR CONFIRMAR' : 'POR CONFIRMAR (revisar)'; trans = prop.movimientos.map((p: any) => (movs as any[]).find(x => x.id === p.id)); }
      else if (est.pagado > 0 && porNumero.length) { estado = 'PAGO REGISTRADO, transferencia sin enlazar'; trans = porNumero; }
      else if (est.pagado > 0) { estado = 'PAGO REGISTRADO, sin transferencia'; trans = []; }
      else { estado = 'SIN PAGO'; trans = porNumero; }
      for (const t of trans) (usados.get(t.id) ?? usados.set(t.id, new Set()).get(t.id)!).add(`${n.c}/OC ${folio}`);
      filas.push({ lic: n.c, negocio: n.id, folio, prov: oc.proveedorNombre ?? '', total: Math.round(oc.total ?? 0), fechaOc: oc.fecha ?? '', estado, registrado: est.pagado, trans, nota: prop?.motivo ?? '' });
    }
  } catch (e: any) { errores.push(`${n.c}: ${String(e.message).slice(0, 100)}`); }
}

const celda = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const NOMBRE: any = { security: 'Banco Security', bancoestado: 'BancoEstado' };
const cab = ['Licitación', 'OC', 'Proveedor', 'Total OC', 'Estado', 'Pagado registrado', 'Banco', 'Fecha transferencia', 'Monto transferencia', 'N° transacción', 'Concepto', 'Observación'];
const lineas = [cab.map(celda).join(';')];
for (const f of filas.sort((a, b) => a.lic.localeCompare(b.lic) || a.folio.localeCompare(b.folio))) {
  for (const t of f.trans.length ? f.trans : [null]) {
    const otras = t ? [...usados.get(t.id)!].filter(x => x !== `${f.lic}/OC ${f.folio}`) : [];
    lineas.push([f.lic, f.folio, f.prov, f.total, f.estado, f.registrado, t ? NOMBRE[t.banco] : '', t?.f, t ? Number(t.cargo) : '', t?.documento, t ? /· Asunto: (.*)$/.exec(t.descripcion)?.[1] : '',
      [f.nota, otras.length ? `La misma transferencia aparece también en ${otras.join(', ')}` : ''].filter(Boolean).join(' ')].map(celda).join(';'));
  }
}
writeFileSync('C:/Users/droku/Downloads/conciliacion-bancos-2026-12-14.csv', '﻿' + lineas.join('\r\n'), 'utf8');

const resumen = new Map<string, any>();
for (const f of filas) {
  const r = resumen.get(f.lic) ?? resumen.set(f.lic, { conc: [], conf: [], enl: [], regSin: [], sin: 0, sinRec: 0, total: 0 }).get(f.lic);
  r.total++;
  if (f.estado === 'CONCILIADA') r.conc.push(f.folio);
  else if (f.estado.startsWith('POR CONFIRMAR')) r.conf.push(f.folio + (f.estado.includes('revisar') ? '*' : ''));
  else if (f.estado.includes('sin enlazar')) r.enl.push(f.folio);
  else if (f.estado.includes('sin transferencia')) r.regSin.push(f.folio);
  else { r.sin++; if (f.fechaOc >= '2026-11-01') r.sinRec++; }
}
const conBanco = [...resumen].filter(([, r]) => r.conc.length + r.conf.length + r.enl.length);
console.log('licitaciones con OC:', resumen.size, '· OC:', filas.length, '· con calce en banco:', conBanco.length);
for (const [lic, r] of conBanco.sort()) console.log(lic, '| OC', r.total, '| conciliadas', r.conc.join(',') || '-', '| por confirmar', r.conf.join(',') || '-', '| registradas sin enlazar', r.enl.join(',') || '-', '| sin pago', r.sin);
const sinCalce = (movs as any[]).filter(x => !usados.has(x.id));
console.log('transferencias:', (movs as any[]).length, '· usadas:', usados.size, '· sin calce:', sinCalce.length, '· de ellas con OC en el concepto:', sinCalce.filter(x => match.foliosDelAsunto(x.descripcion).length).length);
console.log('repetidas en más de una OC:', [...usados.values()].filter(s => s.size > 1).length);
for (const x of sinCalce.filter(x => match.foliosDelAsunto(x.descripcion).length)) console.log('  sin calce con OC:', x.banco, x.f, x.cargo, match.foliosDelAsunto(x.descripcion).join(','));
console.log('errores:', errores.length, errores.slice(0, 5).join(' / '));
process.exit(0);
