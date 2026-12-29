// app/lib/compras-robot-security.ts
// «Subir a Security»: el robot entra al banco con la cuenta del servidor, llena cada transferencia y la deja «Enviada a aprobación». NO paga:
// si a ese usuario el banco le muestra otro botón, se detiene. Lo pide una persona, pago por pago; trabaja en segundo plano y su avance queda
// en revision_json.robot. Cada parte se anota ENVIANDO antes de enviarla: si algo se corta ahí, nadie la repite sin mirar el banco.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { ErrorBanco, subirTransferencias } from '@/app/lib/banco-security';
import { revisarRobotSecurity, usarRobotSecurity } from '@/app/lib/banco-movimientos';
import { bancoPago } from '@/app/lib/compras-solicitud-pago-core';
import { elegidas, subirAlBanco, type Actor } from '@/app/lib/compras-pagos-por-hacer';
import { partesDelRobot, situacionRobot, type RobotSecurity } from '@/app/lib/compras-robot-security-core';

async function guardar(clienteId: number, id: number, r: RobotSecurity) {
  r.at = ahoraChileSQL();
  const [x] = await pool.query(
    `UPDATE compras_solicitud_pago SET revision_json = JSON_SET(COALESCE(revision_json, '{}'), '$.robot', CAST(? AS JSON)) WHERE id = ? AND cliente_id = ? AND estado = 'POR_REVISAR' AND banco = 'security'`,
    [JSON.stringify(r), id, clienteId]) as any;
  if (!x.affectedRows) throw new Error('Otra persona cambió este pago mientras el robot trabajaba.');
}

/** Deja el robot andando y vuelve. `noEstaEnElBanco` = la persona miró el banco y la parte dudosa no se cargó. `args` solo lo usan las pruebas. */
export async function subirConRobot(clienteId: number, id: number, noEstaEnElBanco: boolean, actor: Actor, args: string[] = []): Promise<{ termino: Promise<void> }> {
  if (process.env.NODE_ENV !== 'production' && !args.length) throw new Error('El robot solo carga pagos desde el servidor publicado, no desde una copia de prueba.');
  await revisarRobotSecurity(clienteId);
  const con = await pool.getConnection(), candado = `robot-security:${clienteId}`;
  let r: RobotSecurity, p: Awaited<ReturnType<typeof elegidas>>[number];
  try {
    const [[l]] = await con.query('SELECT GET_LOCK(?, 10) AS ok', [candado]) as any;   // dos clics a la vez: uno espera y ve al robot andando
    if (!Number(l?.ok)) throw new Error('El robot está ocupado. Intenta de nuevo.');
    [p] = await elegidas(clienteId, [id]);
    if (p.estado !== 'POR_REVISAR' || p.banco !== 'security') throw new Error('Este pago ya no está por subir a Security. Actualiza la lista.');
    if (p.problema) throw new Error(`OC ${p.ocFolio}: ${p.problema}`);
    if (p.faltaRevisar) throw new Error(`OC ${p.ocFolio}: primero revisa al proveedor.`);
    if (!p.proveedor?.banco?.numero || p.proveedor.extranjero) throw new Error(`OC ${p.ocFolio}: falta la cuenta bancaria del proveedor.`);
    const s = situacionRobot(p.robot, ahoraChileSQL());
    if (s === 'en_curso') throw new Error('El robot ya está cargando este pago.');
    if (s === 'dudoso' && !noEstaEnElBanco) throw new Error('Una parte quedó a medio enviar. Mira en Security si se cargó antes de repetirla.');
    r = { estado: 'EN_CURSO', at: '', por: actor.nombre, paso: 'Entrando al banco', error: null, partes: partesDelRobot(p.robot, p.monto - p.pagado, bancoPago('security')!.tope, noEstaEnElBanco) };
    await guardar(clienteId, id, r);
  } finally {
    await con.query('SELECT RELEASE_LOCK(?)', [candado]).catch(() => {});
    con.release();
  }

  const b = p.proveedor!.banco!, faltan = r.partes.filter(x => x.estado === 'PENDIENTE');
  const correr = async () => {
    try {
      if (faltan.length) await usarRobotSecurity(clienteId, actor.id, o => subirTransferencias(o,
        { nombre: b.titular || p.proveedorNombre || '', rut: b.rutTitular || p.proveedor!.rut || '', cuenta: b.numero ?? '', banco: b.banco ?? '', tipo: b.tipo ?? '', correo: b.correo ?? '', comentario: p.asunto },
        faltan.map(x => x.monto), {
          empieza: async i => { r.paso = `Llenando la transferencia ${r.partes.indexOf(faltan[i]) + 1} de ${r.partes.length}`; await guardar(clienteId, id, r); },
          antesDeEnviar: async i => { faltan[i].estado = 'ENVIANDO'; await guardar(clienteId, id, r); },
          enviada: async (i, operacion) => { faltan[i].estado = 'ENVIADA'; faltan[i].operacion = operacion; await guardar(clienteId, id, r); },
        }), args);
      r.estado = 'LISTO'; r.paso = '';
      await guardar(clienteId, id, r);
      const ops = r.partes.map(x => x.operacion).filter(Boolean);
      await subirAlBanco(clienteId, [id], `Enviado a aprobación por el robot en ${r.partes.length} transferencia${r.partes.length === 1 ? '' : 's'}${ops.length ? `. N° ${ops.join(', ')}` : ''}`.slice(0, 500), async () => [], false, actor);
    } catch (e) {
      if (!(e instanceof ErrorBanco)) console.error('[robot-security]', id, String((e as Error)?.message ?? e).slice(0, 300));
      r.estado = 'DETENIDO';
      r.error = (e instanceof ErrorBanco ? e.message : `El robot se detuvo: ${/^[A-ZÁÉÍÓÚ]/.test((e as Error)?.message ?? '') && !/Error|Protocol|SQL/.test((e as Error).message) ? (e as Error).message : 'falla inesperada.'}`).slice(0, 400);
      await guardar(clienteId, id, r).catch(() => {});
    }
  };
  return { termino: correr() };
}
