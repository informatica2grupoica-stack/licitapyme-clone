// app/lib/compras-robot-security.ts
// «Subir a Security»: el robot entra al banco con la cuenta del servidor, mira qué hay ya cargado o pagado de esa OC, llena solo lo que falta y lo deja
// «Enviado a aprobación». NO paga: si a ese usuario el banco le muestra otro botón, se detiene. Lo pide una persona, pago por pago; trabaja en segundo
// plano. revision_json.robot = su avance (cada parte se anota ENVIANDO antes de enviarla); revision_json.enBanco = lo último que se vio en el banco.
// «Revisar Security»: solo mira, para todos los pagos abiertos; el que ya está completo en el banco pasa solo a «En el banco» y el que ya se pagó y calza justo se cierra solo (registrarSolos).
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { ErrorBanco, subirTransferencias, verCargadas } from '@/app/lib/banco-security';
import { anotarRevisionFallida, guardarLecturaSecurity, revisarRobotSecurity, securityNoDejoEntrar, usarRobotSecurity } from '@/app/lib/banco-movimientos';
import { avisoPrimera, bancoPago, correoValido, tramosDe, type BancoPago } from '@/app/lib/compras-solicitud-pago-core';
import { anotarCuentasPagadas, cuentasConocidas } from '@/app/lib/validar-cuenta';
import { avisarPago, guardarCorreoPagos } from '@/app/lib/compras-solicitud-pago';
import { FALTA_PASO } from '@/app/lib/pauta-pago-core';
import { candadoCarga } from '@/app/lib/pago-en-banco';
import { elegidas, listarPorHacer, registrarSolos, sinDuplicar, sinOtraPersona, sinPasarse, subirAlBanco, type Actor, type PagoPorHacer } from '@/app/lib/compras-pagos-por-hacer';
import { alDia, conciliar, conciliarCerrado, deMasEnCerrado, dudaAbierta, pasoDeLectura, previas, situacionRobot, textoFila, textoPrevias, type CargadaSecurity, type FilaAparte, type EnBanco, type RobotSecurity } from '@/app/lib/compras-robot-security-core';

const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

async function guardar(clienteId: number, id: number, r: RobotSecurity) {
  r.at = ahoraChileSQL();
  const [x] = await pool.query(
    `UPDATE compras_solicitud_pago SET revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.robot', CAST(? AS JSON)) WHERE id = ? AND cliente_id = ? AND estado IN ('POR_REVISAR','SUBIDO') AND banco = 'security'`,
    [JSON.stringify(r), id, clienteId]) as any;
  if (!x.affectedRows) throw new Error('Otra persona cambió este pago mientras el robot trabajaba.');
}
export const guardarEnBanco = (clienteId: number, id: number, e: EnBanco) => pool.query(
  `UPDATE compras_solicitud_pago SET revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.enBanco', CAST(? AS JSON)) WHERE id = ? AND cliente_id = ?`, [JSON.stringify(e), id, clienteId]);

const rutsDe = (p: PagoPorHacer) => [p.proveedor?.rut, p.proveedorRut, p.proveedor?.banco?.rutTitular].filter((x): x is string => !!x);
const apartes = (p: PagoPorHacer) => p.aparte?.filas.map(f => f.numero) ?? [];
const buscarDe = (l: PagoPorHacer[]) => ({ cuentas: l.flatMap(p => p.proveedor?.banco?.numero ?? []), ruts: l.flatMap(rutsDe), numeros: l.flatMap(apartes) });
/** Las que se dejaron aparte: si siguen esperando, ya se pagaron o ya no están. Solo con una lectura de Security, que es donde se ven. */
const guardarAparte = async (clienteId: number, p: PagoPorHacer, cargadas: CargadaSecurity[]) => {
  if (p.aparte) await pool.query("UPDATE compras_solicitud_pago SET revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.aparte', CAST(? AS JSON)) WHERE id = ? AND cliente_id = ?", [JSON.stringify(p.aparte = alDia(p.aparte, cargadas)), p.id, clienteId]);
};

/** Los otros pagos de la misma OC, con las operaciones que tienen anotadas. */
async function otrosDe(clienteId: number, p: PagoPorHacer) {
  const [rows] = await pool.query(
    `SELECT estado, monto, subido_texto AS texto FROM compras_solicitud_pago WHERE cliente_id = ? AND oc_folio = ? AND id <> ? AND estado IN ('POR_REVISAR','SUBIDO','PAGADO')`, [clienteId, p.ocFolio, p.id]) as any;
  return (rows as { estado: string; monto: number; texto: string | null }[]).map(o => ({ estado: o.estado, monto: Number(o.monto), numeros: o.texto?.match(/\d{6,}/g) ?? [] }));
}
/** Compara un pago con lo que muestra el banco, dejando fuera lo que es de otros pagos de la misma OC. */
export async function comparar(clienteId: number, p: PagoPorHacer, cargadas: CargadaSecurity[]): Promise<EnBanco> {
  const otros = await otrosDe(clienteId, p);
  return { at: ahoraChileSQL(), ...conciliar({
    folio: p.ocFolio, ruts: rutsDe(p), monto: p.monto, pagado: p.pagado, ocPagado: p.oc?.pagado ?? 0, createdAt: p.createdAt,
    ajenas: new Set([...otros.flatMap(o => o.numeros), ...apartes(p)]), otroSinNumero: otros.some(o => o.estado !== 'PAGADO' && !o.numeros.length),
  }, cargadas) };
}
/** Los pagos ya cerrados siguen a la vista del banco: si queda algo de su OC esperando firma, se pagaría dos veces. Devuelve cuántos tienen algo de más. */
export async function vigilarCerrados(clienteId: number, pagos: PagoPorHacer[], cargadas: CargadaSecurity[], banco: BancoPago): Promise<number> {
  let conAlgo = 0;
  for (const p of pagos) {
    // Con otro pago abierto de la misma OC, lo que espera es de ese.
    if (p.estado !== 'PAGADO' || pagos.some(o => o.ocFolio === p.ocFolio && (o.estado === 'POR_REVISAR' || o.estado === 'SUBIDO'))) continue;
    const suyo = p.enBanco && (p.enBanco.banco ?? 'security') === banco;
    if (p.enBanco && !suyo && (p.enBanco.sobra || p.enBanco.sobro)) continue;   // lo que se vio en el otro banco no se borra
    const otros = await otrosDe(clienteId, p);
    const e = conciliarCerrado({ folio: p.ocFolio, ruts: rutsDe(p), createdAt: p.createdAt, antes: suyo ? p.enBanco : null,
      // Si se dejaron transferencias aparte, la propia de este pago puede seguir esperando aunque la orden ya cuente como pagada con una de esas: es lo que se confirmó, no sobra.
      ajenas: new Set([...otros.flatMap(o => o.numeros), ...(p.aparte ? [...apartes(p), ...(p.enBanco?.filas.map(f => f.numero) ?? []), ...(p.robot?.partes.flatMap(x => x.operacion ?? []) ?? [])] : [])]),
      cubierto: p.monto + otros.filter(o => o.estado === 'PAGADO' && !o.numeros.length).reduce((s, o) => s + o.monto, 0) }, cargadas);
    if (!e) continue;
    const visto: EnBanco = { at: ahoraChileSQL(), ...e, ...(banco === 'bancoestado' ? { banco } : {}) }, d = deMasEnCerrado(visto);
    await guardarEnBanco(clienteId, p.id, visto);
    if (d.esperando || d.salio) conAlgo++;
  }
  return conAlgo;
}
export const numeros = (e: EnBanco) => e.filas.map(f => f.numero).filter(Boolean).join(', ');

/** Deja el robot andando y vuelve. `monto` = cuánto cargar ahora (cuenta nueva: el banco limita la primera); nunca más de lo que falta. `correoNuevo` = el que se escribió ahí; queda en la ficha. `args` solo lo usan las pruebas. */
export async function subirConRobot(clienteId: number, id: number, monto: number | null, correoNuevo: string, actor: Actor, args: string[] = []): Promise<{ termino: Promise<void> }> {
  if (process.env.NODE_ENV !== 'production' && !args.length) throw new Error('El robot solo carga pagos desde el servidor publicado, no desde una copia de prueba.');
  await revisarRobotSecurity(clienteId);
  const con = await pool.getConnection(), candado = candadoCarga(clienteId);
  let r: RobotSecurity, p: PagoPorHacer, correo: string;
  try {
    const [[l]] = await con.query('SELECT GET_LOCK(?, 10) AS ok', [candado]) as any;   // dos clics a la vez: uno espera y ve al robot andando
    if (!Number(l?.ok)) throw new Error('El robot está ocupado. Intenta de nuevo.');
    [p] = await elegidas(clienteId, [id]);
    // Ya «En el banco» también se puede, si «Revisar Security» vio que falta una parte.
    if (p.banco !== 'security' || !(p.estado === 'POR_REVISAR' || (p.estado === 'SUBIDO' && p.enBanco?.filas.length && p.enBanco.falta))) throw new Error('Este pago ya no está por subir a Security. Actualiza la lista.');
    if (p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema}`);
    sinDuplicar(p);
    sinPasarse(p);
    sinOtraPersona(p, actor);
    if (p.pauta?.paso) throw new Error(`OC ${p.ocFolio}: ${FALTA_PASO[p.pauta.paso]}`);
    if (!p.proveedor?.banco?.numero || p.proveedor.extranjero) throw new Error(`OC ${p.ocFolio}: falta la cuenta bancaria del proveedor.`);
    if (monto != null && !(Number.isInteger(monto) && monto > 0 && monto <= p.monto - p.pagado)) throw new Error(`Escribe un monto entre $1 y ${plata(p.monto - p.pagado)}.`);
    const primera = p.nuevaEn.includes('security') ? avisoPrimera(monto ?? p.monto - p.pagado, 'security', true) : null;
    if (primera) throw new Error(`OC ${p.ocFolio}: ${primera}`);
    if (situacionRobot(p.robot, ahoraChileSQL()) === 'en_curso') throw new Error('El robot ya está cargando este pago.');
    correo = correoNuevo.trim() || p.proveedor.banco.correo || '';
    if (!correoValido(correo)) throw new Error(`OC ${p.ocFolio}: ${correo ? 'el correo del proveedor no parece válido' : 'escribe el correo del proveedor, Security lo exige'}.`);
    if (correo !== p.proveedor.banco.correo && p.proveedorId) await guardarCorreoPagos({ id: p.proveedorId, nombre: p.proveedorNombre ?? 'proveedor' }, correo, p.codigo, p.ocFolio, actor);
    r = { estado: 'EN_CURSO', at: '', por: actor.nombre, paso: 'Mirando lo que ya está en el banco', error: null, partes: p.robot?.partes ?? [] };
    await guardar(clienteId, id, r);
  } finally {
    await con.query('SELECT RELEASE_LOCK(?)', [candado]).catch(() => {});
    con.release();
  }

  const b = p.proveedor!.banco!;
  const correr = async () => {
    let faltan: RobotSecurity['partes'] = [], visto: EnBanco | null = null, quedaran = 0;
    try {
      await usarRobotSecurity(clienteId, actor.id, o => subirTransferencias(o,
        { nombre: b.titular || p.proveedorNombre || '', rut: b.rutTitular || p.proveedor!.rut || '', cuenta: b.numero ?? '', banco: b.banco ?? '', tipo: b.tipo ?? '', correo, comentario: p.asunto },
        buscarDe([p]), {
          decidir: async cargadas => {
            await anotarCuentasPagadas(clienteId, cargadas);
            await guardarAparte(clienteId, p, cargadas);
            visto = await comparar(clienteId, p, cargadas);
            await guardarEnBanco(clienteId, id, visto);
            const antes = previas({ ...p, enBanco: visto });
            const enviadas = r.partes.filter(x => x.estado === 'ENVIADA'), suma = (l: { monto: number }[]) => l.reduce((s, x) => s + x.monto, 0);
            if (suma(enviadas) > Math.max(suma(visto.filas), p.pagado)) {
              r.partes = [];   // si fue a propósito, el próximo intento las vuelve a cargar
              throw new ErrorBanco(`El robot había cargado ${plata(suma(enviadas))} y en Security solo aparecen ${plata(suma(visto.filas))}. Revisa si alguien eliminó una transferencia; si fue a propósito, reintenta y se carga de nuevo.`, 'detenido');
            }
            r.partes = enviadas;   // lo que quedó a medio enviar ya se sabe: o está en el banco, o falta y se carga
            if (antes.length) throw new ErrorBanco(`${textoPrevias(antes)} No se cargó nada: di si son de este pago o de otro.`.slice(0, 390), 'detenido');
            if (visto.sobra) throw new ErrorBanco(`En Security hay ${plata(visto.sobra)} más que este pago: ${visto.filas.map(textoFila).join('; ')}. No se cargó nada: elimina en el banco las que no van.`.slice(0, 390), 'detenido');
            if (visto.duda) throw new ErrorBanco(`${visto.duda} No se cargó nada: revísalo en Security.`, 'detenido');
            const cargar = Math.min(monto ?? visto.falta, visto.falta);
            quedaran = visto.falta - cargar;
            faltan = tramosDe(cargar, bancoPago('security')!.tope).map(monto => ({ monto, estado: 'PENDIENTE', operacion: null }));
            r.partes = [...enviadas, ...faltan];
            await guardar(clienteId, id, r);
            return faltan.map(x => x.monto);
          },
          empieza: async i => { r.paso = `Llenando la transferencia ${i + 1} de ${faltan.length}`; await guardar(clienteId, id, r); },
          antesDeEnviar: async i => { faltan[i].estado = 'ENVIANDO'; await guardar(clienteId, id, r); },
          enviada: async (i, operacion) => {
            faltan[i].estado = 'ENVIADA'; faltan[i].operacion = operacion;
            if (i === faltan.length - 1) r.paso = 'Comprobando en el banco';
            await guardar(clienteId, id, r);
            visto = { ...visto!, at: ahoraChileSQL(), falta: visto!.falta - faltan[i].monto, filas: [...visto!.filas, { numero: operacion ?? '', fecha: ahoraChileSQL(), monto: faltan[i].monto, estado: 'PENDIENTE', creadaPor: '' }] };
            await guardarEnBanco(clienteId, id, visto);
          },
          alFinal: async cargadas => {
            if (!cargadas) return;   // las cargó y el banco las confirmó; solo no se pudo volver a mirar
            visto = await comparar(clienteId, p, cargadas);
            await guardarEnBanco(clienteId, id, visto);
            if (visto.falta !== quedaran || visto.sobra) throw new ErrorBanco(`El robot terminó, pero en Security ${visto.sobra ? `hay ${plata(visto.sobra)} de más` : `falta cargar ${plata(visto.falta)} y debería faltar ${plata(quedaran)}`}. Revísalo antes de que alguien pague.`, 'detenido');
          },
        }), args);
      r.estado = 'LISTO'; r.paso = '';
      await guardar(clienteId, id, r);
      if (p.estado === 'SUBIDO') {   // ya estaba «En el banco»: conserva quién y cuándo, y suma los N° nuevos
        const antes = p.subidoTexto ?? '', nuevos = visto!.filas.map(f => f.numero).filter(n => n && !antes.includes(n));
        if (nuevos.length) {
          const suma = ` · Resto por el robot. N° ${nuevos.join(', ')}`;
          await pool.query("UPDATE compras_solicitud_pago SET subido_texto = ? WHERE id = ? AND cliente_id = ? AND estado = 'SUBIDO'", [(antes.slice(0, Math.max(0, 500 - suma.length)) + suma).slice(0, 500), id, clienteId]);
        }
        if (faltan.length) await avisarPago(clienteId, { paso: 'subido', pagan: true, personas: [p.creadoPor], negocioId: p.negocioId, folios: [p.ocFolio], url: `/compras/pagos?licitacion=${p.negocioId}&ver=proceso`,
          mensaje: `Hay ${plata(faltan.reduce((s, x) => s + x.monto, 0))} más esperando en Security: OC ${p.ocFolio} de ${p.proveedorNombre ?? 'proveedor'} (${p.codigo}). ${quedaran ? `Falta cargar ${plata(quedaran)}.` : 'Con eso queda todo cargado.'}` }, actor);
        return;
      }
      if (quedaran) {   // cargó solo una parte: sigue en «Por revisar», pero quien paga ya tiene algo esperando
        await avisarPago(clienteId, { paso: 'subido', pagan: true, negocioId: p.negocioId, folios: [p.ocFolio], url: `/compras/pagos?licitacion=${p.negocioId}&ver=subir`,
          mensaje: `Hay ${plata(faltan.reduce((s, x) => s + x.monto, 0))} esperando en Security: OC ${p.ocFolio} de ${p.proveedorNombre ?? 'proveedor'} (${p.codigo}). Es una parte: falta cargar ${plata(quedaran)}.` }, actor);
        return;
      }
      const ops = numeros(visto!);
      await subirAlBanco(clienteId, [id], `${faltan.length ? `Enviado a aprobación por el robot en ${faltan.length} transferencia${faltan.length === 1 ? '' : 's'}` : 'Ya estaba cargado en Security'}${ops ? `. N° ${ops}` : ''}`.slice(0, 500), async () => [], false, actor);
    } catch (e) {
      if (!(e instanceof ErrorBanco)) console.error('[robot-security]', id, String((e as Error)?.message ?? e).slice(0, 300));
      r.estado = 'DETENIDO';
      r.error = textoDeFalla(e, r.partes.some(x => x.estado === 'ENVIANDO')).slice(0, 400);
      await guardar(clienteId, id, r).catch(() => {});
    }
  };
  return { termino: correr() };
}

function textoDeFalla(e: unknown, aMedias = false): string {
  if (e instanceof ErrorBanco) return e.message;
  if (aMedias) return 'El robot se cortó justo al enviar una transferencia. Al reintentar, primero mira en el banco si se cargó.';
  if (/frame|target|context|protocol|session|timeout|navigation|browser/i.test((e as Error)?.message ?? '')) return 'La página del banco se cortó. No quedó nada a medias: puedes reintentar.';
  return `El robot se detuvo: ${mensajeSeguro(e, 'falla inesperada.')}`;
}

// ── «Revisar Security» ──────────────────────────────────────────────────────────────────────────────────────────────────
export interface RevisionSecurity { estado: 'EN_CURSO' | 'LISTA' | 'ERROR'; texto: string; /** En cuál de `PASOS_LECTURA` va. */ paso?: number; /** Qué pasó con las transferencias anteriores de cada pago: siguen esperando, se pagaron o ya no están. */ previas?: { id: number; filas: FilaAparte[] }[] }
const revisiones = new Map<number, RevisionSecurity>();   // por empresa; basta en memoria: dura un minuto y el resultado queda en cada pago
export const revisionSecurity = (clienteId: number) => revisiones.get(clienteId) ?? null;

/** Al abrir un pago, Security se lee solo (dueño, 31-dic-2026). Si el banco rechazó el último ingreso no se insiste: puede bloquear la cuenta, y eso lo decide una persona. */
export async function leerAlAbrir(clienteId: number, actor: Actor, args: string[] = []): Promise<{ termino: Promise<void> }> {
  if (await securityNoDejoEntrar(clienteId)) throw new Error('Security no dejó entrar al robot la última vez, así que no se leyó solo para no bloquear la cuenta.');
  return revisarSecurity(clienteId, actor, args);
}

/** Entra una vez, mira lo cargado y lo pagado, y lo anota en cada pago abierto y en el cerrado que tenga algo de más. No carga nada. Si ya hay una lectura andando, se espera esa. */
export async function revisarSecurity(clienteId: number, actor: Actor, args: string[] = []): Promise<{ termino: Promise<void> }> {
  if (process.env.NODE_ENV !== 'production' && !args.length) throw new Error('El robot solo entra al banco desde el servidor publicado, no desde una copia de prueba.');
  const enCurso = () => revisiones.get(clienteId)?.estado === 'EN_CURSO';
  if (enCurso()) return { termino: Promise.resolve() };
  await revisarRobotSecurity(clienteId);
  const abiertos = (l: PagoPorHacer[]) => l.filter(p => (p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO') && p.robotSituacion !== 'en_curso');
  const nacionales = (l: PagoPorHacer[]) => l.filter(p => !p.proveedor?.extranjero);   // a un extranjero no se le transfiere así, pero su pago también espera que se lea el banco
  const todos = await listarPorHacer(clienteId), lista = abiertos(todos), antes = nacionales(lista);
  // De los cerrados que tenían algo de más: si ya no espera, hay que saber si lo eliminaron o lo pagaron.
  const vigiladas = todos.flatMap(p => p.estado === 'PAGADO' && p.enBanco && !p.enBanco.banco && (p.enBanco.sobra || p.enBanco.sobro) ? p.enBanco.filas.map(f => f.numero) : []).concat(lista.flatMap(p => [...apartes(p), ...previas(p).map(f => f.numero)]));
  if (!lista.length && !vigiladas.length) throw new Error('No hay pagos abiertos que revisar.');
  if (enCurso()) return { termino: Promise.resolve() };   // otra persona abrió un pago al mismo tiempo
  revisiones.set(clienteId, { estado: 'EN_CURSO', texto: '', paso: 0 });
  const log = (t: string) => { const paso = pasoDeLectura(t); if (paso != null && enCurso()) revisiones.set(clienteId, { estado: 'EN_CURSO', texto: '', paso }); };
  const correr = async () => {
    const inicio = ahoraChileSQL();
    try {
      const conocidas = await cuentasConocidas(clienteId);
      const { cargadas, lectura } = await usarRobotSecurity(clienteId, actor.id, o => verCargadas({ ...o, log }, { ...buscarDe(antes), numeros: vigiladas, ...(conocidas ? { conocidas } : {}) }), args);
      const guardadas = await anotarCuentasPagadas(clienteId, cargadas);
      let encontrados = 0, conAviso = 0, completos = 0;
      const deAntes = lista.flatMap(p => { const filas = previas(p); return filas.length ? [{ id: p.id, filas: alDia({ filas, porNombre: null, at: '' }, cargadas).filas }] : []; });
      const ahora = await listarPorHacer(clienteId);
      for (const p of nacionales(abiertos(ahora))) {   // de nuevo: alguien pudo mover uno mientras el robot miraba
        await guardarAparte(clienteId, p, cargadas);
        const e = await comparar(clienteId, p, cargadas), antes = previas({ ...p, enBanco: e }).length > 0;
        if (!e.filas.length && ((!e.duda && !p.enBanco) || p.enBanco?.banco === 'bancoestado')) continue;   // lo visto en BancoEstado no se borra
        await guardarEnBanco(clienteId, p.id, e);
        if (e.filas.length) encontrados++;
        const duda = dudaAbierta(e, p.dudaRevisada);
        if (e.sobra || duda || antes) conAviso++;
        if (p.estado !== 'POR_REVISAR' || p.banco !== 'security' || e.falta || e.sobra || duda || antes || !e.filas.length) continue;
        const quienes = [...new Set(e.filas.map(f => f.creadaPor).filter(Boolean))].join(' y ');
        await subirAlBanco(clienteId, [p.id], `Encontrado en Security. N° ${numeros(e)}`.slice(0, 500), async () => [], false, { id: actor.id, nombre: quienes ? `${quienes}, directo en el banco`.slice(0, 160) : actor.nombre })
          .then(() => { completos++; }, () => {});   // p. ej. falta revisar al proveedor: queda a la vista igual
      }
      conAviso += await vigilarCerrados(clienteId, ahora, cargadas, 'security');
      // Al final: la cartola dice lo que ya se pagó, y recién con lo de arriba anotado se sabe si sobra algo.
      let cerrados = 0;
      if (lectura) { await guardarLecturaSecurity(clienteId, actor.id, inicio, lectura, cargadas); cerrados = await registrarSolos(clienteId, actor); }
      else await anotarRevisionFallida(clienteId, actor.id, inicio, new ErrorBanco('No se pudo leer la cartola de transferencias.', 'pagina_cambio'));
      revisiones.set(clienteId, { estado: 'LISTA', previas: deAntes, texto: `${encontrados} ${encontrados === 1 ? 'pago tiene' : 'pagos tienen'} transferencias en Security${completos ? `; ${completos} ${completos === 1 ? 'pasó' : 'pasaron'} a «En el banco»` : ''}${conAviso ? `; ${conAviso} con algo que revisar` : ''}.${cerrados ? ` ${cerrados} ${cerrados === 1 ? 'pago se cerró solo' : 'pagos se cerraron solos'}.` : ''}${lectura ? '' : ' No pude leer los pagos ya realizados: vuelve a leer Security en 10 minutos.'}${guardadas ? ` ${guardadas} ${guardadas === 1 ? 'cuenta nueva' : 'cuentas nuevas'} en el historial.` : ''}` });
    } catch (e) {
      if (!(e instanceof ErrorBanco)) console.error('[revisar-security]', String((e as Error)?.message ?? e).slice(0, 300));
      await anotarRevisionFallida(clienteId, actor.id, inicio, e).catch(() => {});
      revisiones.set(clienteId, { estado: 'ERROR', texto: textoDeFalla(e) });
    }
  };
  return { termino: correr() };
}
