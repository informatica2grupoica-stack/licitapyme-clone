// app/lib/login-comun.ts — lo que pasa DESPUÉS de comprobar quién es la persona (con clave o con Google): misma regla para los dos caminos.
// Empresa suspendida/vencida no entra (Grupo ICA nunca se corta), queda en la bitácora y se anota el último ingreso.
import pool from '@/app/lib/db';
import { type UsuarioSession } from '@/app/lib/auth';
import { registrarActividad } from '@/app/lib/actividad';
import { fichaCliente } from '@/app/lib/tenant';

export interface FilaLogin { id: number; email: string; nombre: string | null; empresa: string | null; rol: string; cliente_id?: number | null }
export type ResultadoSesion = { usuario: UsuarioSession } | { error: string; code?: string; status: number };

export async function prepararSesion(u: FilaLogin, ip: string, via: 'clave' | 'google'): Promise<ResultadoSesion> {
  const clienteId = Number(u.cliente_id ?? 1);
  if (clienteId !== 1 && !(await fichaCliente(clienteId)).vigente) {
    return { error: 'El servicio de tu empresa está suspendido o vencido. Contacta a soporte.', code: 'CLIENTE_NO_VIGENTE', status: 403 };
  }
  // Bitácora: quién y cuándo inició sesión (best-effort, nunca bloquea el login).
  registrarActividad({ usuarioId: u.id, accion: 'login', descripcion: `Inició sesión${via === 'google' ? ' con Google' : ''} (${u.email})`, metadata: { ip, via } });
  await pool.query('UPDATE usuarios SET ultimo_login = NOW() WHERE id = ?', [u.id]);
  return {
    usuario: {
      id: u.id, email: u.email, nombre: u.nombre, empresa: u.empresa,
      rol: u.rol as UsuarioSession['rol'], // el perfil admin de un cliente es admin DENTRO de su empresa: lo acota proxy.ts + los filtros por cliente
      clienteId,
    },
  };
}
