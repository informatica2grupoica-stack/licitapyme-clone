// app/api/admin/usuarios/route.ts
// Solo accesible para admins. El middleware (proxy.ts) ya bloquea /api/admin a no-admins,
// pero además verificamos el rol AQUÍ contra el JWT (defensa en profundidad: si el
// middleware se saltara, estas operaciones sensibles —crear/editar/resetear clave— no
// deben quedar expuestas).
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { cerrarSesionesDeUsuario } from '@/app/lib/sesiones-revocadas';
import { renovarSesion } from '@/app/lib/auth';
import pool from '@/app/lib/db';
import { tienePermiso, getAuthedUser, clienteIdOrNull } from '@/app/lib/api-auth';
import { validarContacto } from '@/app/lib/perfil-datos';

const NO_AUTORIZADO = () => NextResponse.json({ error: 'Sin permisos de administrador' }, { status: 403 });

// Super usuario (dueño). Todo admin puede hacer TODO en la plataforma (30-sep-2026), con una sola
// excepción: nadie más que él puede borrarlo, desactivarlo, bajarle el rol ni tocar su email/clave.
const EMAIL_SUPER_USUARIO = 'tobaralexis.89@gmail.com';
async function esSuperUsuarioId(id: unknown): Promise<boolean> {
  const [rows] = await pool.query('SELECT email FROM usuarios WHERE id = ? LIMIT 1', [id]);
  return String((rows as any[])[0]?.email || '').toLowerCase() === EMAIL_SUPER_USUARIO;
}
// Multiempresa: este panel es de la empresa de quien lo abre (ICA ve solo a ICA). Las personas de las
// empresas-cliente se administran en su ficha de /admin/clientes o en «Mi equipo», nunca mezcladas aquí.
async function usuarioEsDeMiEmpresa(id: unknown, clienteId: number): Promise<boolean> {
  const [rows] = await pool.query('SELECT 1 FROM usuarios WHERE id = ? AND cliente_id = ? LIMIT 1', [id, clienteId]);
  return (rows as any[]).length > 0;
}
const PROTEGIDO = (msg: string) => NextResponse.json({ error: msg }, { status: 403 });

// GET — listar todos los usuarios
export async function GET(request: NextRequest) {
  if (!(await tienePermiso(request, 'admin_usuarios'))) return NO_AUTORIZADO();
  const clienteId = await clienteIdOrNull(request);
  if (!clienteId) return NO_AUTORIZADO();
  try {
    // Intentar con las columnas permisos (migración 28) y modo_principiante (migración 56);
    // si alguna no existe todavía, se degrada sin ella (mismo patrón tolerante de siempre).
    try {
      // Migración 125 (teléfono/RUT/cargo/área/foto); sin ella cae al SELECT anterior.
      try {
        const [rows] = await pool.query(
          `SELECT id, email, nombre, empresa, telefono, rut, cargo, area, foto IS NOT NULL AS tiene_foto,
                  rol, permisos, modo_principiante, activo, ultimo_login, created_at
           FROM usuarios WHERE cliente_id = ? ORDER BY created_at DESC`, [clienteId]
        );
        return NextResponse.json({ success: true, usuarios: rows });
      } catch (e: any) {
        if (e?.code !== 'ER_BAD_FIELD_ERROR') throw e;
      }
      const [rows] = await pool.query(
        `SELECT id, email, nombre, empresa, rol, permisos, modo_principiante, activo, ultimo_login, created_at
         FROM usuarios WHERE cliente_id = ? ORDER BY created_at DESC`, [clienteId]
      );
      return NextResponse.json({ success: true, usuarios: rows });
    } catch (e: any) {
      if (e?.code !== 'ER_BAD_FIELD_ERROR') throw e;
      const [rows] = await pool.query(
        `SELECT id, email, nombre, empresa, rol, activo, ultimo_login, created_at
         FROM usuarios WHERE cliente_id = ? ORDER BY created_at DESC`, [clienteId]
      );
      return NextResponse.json({ success: true, usuarios: rows });
    }
  } catch (error) {
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

// POST — crear usuario (admin lo crea directamente, sin auto-registro)
export async function POST(request: NextRequest) {
  if (!(await tienePermiso(request, 'admin_usuarios'))) return NO_AUTORIZADO();
  const clienteId = await clienteIdOrNull(request);
  if (!clienteId) return NO_AUTORIZADO();
  try {
    const body = await request.json();
    const { email, password, nombre, empresa, rol } = body;
    const contacto = validarContacto(body);
    if (contacto.errores.length) return NextResponse.json({ error: contacto.errores[0] }, { status: 400 });
    const camposContacto = Object.entries(contacto.datos).filter(([, v]) => v != null);

    if (!email || !password) {
      return NextResponse.json({ error: 'Email y contraseña requeridos' }, { status: 400 });
    }

    const emailLimpio = email.toLowerCase().trim();

    // Verificar duplicado
    const [existentes] = await pool.query(
      'SELECT id FROM usuarios WHERE email = ? LIMIT 1',
      [emailLimpio]
    );
    if ((existentes as any[]).length > 0) {
      return NextResponse.json({ error: 'El email ya está registrado' }, { status: 409 });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const [result] = await pool.query(
      `INSERT INTO usuarios (email, password_hash, nombre, empresa, rol, activo, cliente_id)
       VALUES (?, ?, ?, ?, ?, TRUE, ?)`,
      [emailLimpio, passwordHash, nombre?.trim() || null, empresa?.trim() || null, rol || 'usuario', clienteId]
    );

    const nuevoId = (result as any).insertId;
    // Datos de contacto (migración 125): solo se escriben si el admin los completó.
    if (camposContacto.length) {
      try {
        await pool.query(
          `UPDATE usuarios SET ${camposContacto.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`,
          [...camposContacto.map(([, v]) => v), nuevoId]);
      } catch (e: any) {
        if (e?.code === 'ER_BAD_FIELD_ERROR') {
          return NextResponse.json({
            error: 'Usuario creado, pero sin los datos de contacto: falta la migración 125 (node scripts/aplicar-migration-125.mjs)',
            migration_needed: true,
          }, { status: 503 });
        }
        throw e;
      }
    }

    return NextResponse.json({ success: true, id: nuevoId }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

// PATCH — actualizar usuario (activar/desactivar, cambiar rol, editar datos,
// resetear contraseña). El admin puede fijar una clave nueva directamente (password).
export async function PATCH(request: NextRequest) {
  if (!(await tienePermiso(request, 'admin_usuarios'))) return NO_AUTORIZADO();
  try {
    const body = await request.json();
    const { id, activo, rol, nombre, empresa, permisos, modoPrincipiante, email, password } = body;

    if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });
    const clienteId = await clienteIdOrNull(request);
    if (!clienteId || !(await usuarioEsDeMiEmpresa(id, clienteId))) return NextResponse.json({ error: 'Usuario no encontrado' }, { status: 404 });
    const quienPide = await getAuthedUser(request); // se lee ANTES de cerrar sesiones

    // Perfil del super usuario: solo él mismo puede modificar sus datos de acceso/estado.
    if (await esSuperUsuarioId(id)) {
      const yo = await getAuthedUser(request);
      if (yo?.email?.toLowerCase() !== EMAIL_SUPER_USUARIO && (activo !== undefined || rol !== undefined || email !== undefined || (password !== undefined && password !== null && password !== ''))) {
        return PROTEGIDO('El perfil de super usuario está protegido: no se puede desactivar, cambiar de rol, ni modificar su email o contraseña.');
      }
    }

    const updates: string[] = [];
    const values: any[] = [];

    if (activo !== undefined) { updates.push('activo = ?'); values.push(activo); }
    if (rol !== undefined)    { updates.push('rol = ?');    values.push(rol); }
    if (nombre !== undefined) { updates.push('nombre = ?'); values.push(nombre || null); }
    if (empresa !== undefined){ updates.push('empresa = ?');values.push(empresa || null); }
    // Datos de contacto (teléfono, RUT, cargo, área). Requiere migración 125.
    const contacto = validarContacto(body);
    if (contacto.errores.length) return NextResponse.json({ error: contacto.errores[0] }, { status: 400 });
    for (const [campo, valor] of Object.entries(contacto.datos)) { updates.push(`${campo} = ?`); values.push(valor); }
    // Permisos granulares (JSON). Requiere migración 28.
    if (permisos !== undefined) { updates.push('permisos = ?'); values.push(permisos == null ? null : JSON.stringify(permisos)); }
    // Frente C.1 — vista resumida de viabilidad por defecto. Requiere migración 56.
    if (modoPrincipiante !== undefined) { updates.push('modo_principiante = ?'); values.push(!!modoPrincipiante); }

    // Editar email (validar formato + unicidad).
    if (email !== undefined) {
      const emailLimpio = String(email).toLowerCase().trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLimpio)) {
        return NextResponse.json({ error: 'Email inválido' }, { status: 400 });
      }
      const [dup] = await pool.query('SELECT id FROM usuarios WHERE email = ? AND id <> ? LIMIT 1', [emailLimpio, id]);
      if ((dup as any[]).length > 0) {
        return NextResponse.json({ error: 'Ese email ya está en uso por otro usuario' }, { status: 409 });
      }
      updates.push('email = ?'); values.push(emailLimpio);
    }

    // Resetear contraseña (el admin fija una clave nueva).
    if (password !== undefined && password !== null && password !== '') {
      if (String(password).length < 8) {
        return NextResponse.json({ error: 'La contraseña debe tener al menos 8 caracteres' }, { status: 400 });
      }
      const passwordHash = await bcrypt.hash(String(password), 12);
      updates.push('password_hash = ?'); values.push(passwordHash);
    }
    const cambiaClave = updates.includes('password_hash = ?');

    if (updates.length === 0) {
      return NextResponse.json({ error: 'Sin campos para actualizar' }, { status: 400 });
    }

    values.push(id);
    try {
      await pool.query(`UPDATE usuarios SET ${updates.join(', ')} WHERE id = ?`, values);
    } catch (e: any) {
      // La columna aún no existe (falta la migración): mensaje claro en vez del error
      // crudo de MySQL, para que el admin sepa qué hacer.
      if (e?.code === 'ER_BAD_FIELD_ERROR' && Object.keys(contacto.datos).length > 0) {
        return NextResponse.json({
          error: 'Falta la migración 125: ejecuta  node scripts/aplicar-migration-125.mjs',
          migration_needed: true,
        }, { status: 503 });
      }
      if (e?.code === 'ER_BAD_FIELD_ERROR' && permisos !== undefined) {
        return NextResponse.json({
          error: 'Falta la migración 28: ejecuta en tu base de datos  ALTER TABLE usuarios ADD COLUMN permisos JSON NULL AFTER rol;',
          migration_needed: true,
        }, { status: 503 });
      }
      if (e?.code === 'ER_BAD_FIELD_ERROR' && modoPrincipiante !== undefined) {
        return NextResponse.json({
          error: 'Falta la migración 56: ejecuta  node scripts/aplicar-migration-56.mjs',
          migration_needed: true,
        }, { status: 503 });
      }
      throw e;
    }

    const respuesta = NextResponse.json({ success: true });
    if (cambiaClave) {
      await cerrarSesionesDeUsuario(Number(id));
      if (quienPide?.id === Number(id)) await renovarSesion(respuesta, Number(id)); // me la cambié yo: sigo dentro
    }
    return respuesta;
  } catch (error) {
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

// DELETE — eliminar usuario
export async function DELETE(request: NextRequest) {
  if (!(await tienePermiso(request, 'admin_usuarios'))) return NO_AUTORIZADO();
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'ID requerido' }, { status: 400 });
    const clienteId = await clienteIdOrNull(request);
    if (!clienteId || !(await usuarioEsDeMiEmpresa(id, clienteId))) return NextResponse.json({ error: 'Usuario no encontrado' }, { status: 404 });
    if (await esSuperUsuarioId(id)) return PROTEGIDO('El perfil de super usuario no se puede eliminar.');

    await pool.query('DELETE FROM usuarios WHERE id = ?', [id]);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}
