// app/api/auth/login/route.ts
import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import pool from '@/app/lib/db';
import { respuestaConSession, crearToken, type UsuarioSession } from '@/app/lib/auth';
import { ipDeRequest, estaBloqueado, registrarIntento } from '@/app/lib/login-rate-limit';
import { prepararSesion } from '@/app/lib/login-comun';

export async function POST(request: NextRequest) {
  try {
    const { email, password } = await request.json();

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email y contraseña son requeridos' },
        { status: 400 }
      );
    }

    const emailLimpio = email.toLowerCase().trim();
    const ip = ipDeRequest(request);

    // ── Protección de fuerza bruta (MySQL, sin Redis) ──────────────────────────
    // Antes de tocar la BD de usuarios, verificar que este email/IP no haya superado
    // el umbral de intentos fallidos recientes. Bloqueo temporal → 429.
    const bloqueo = await estaBloqueado(emailLimpio, ip);
    if (bloqueo.bloqueado) {
      return NextResponse.json(
        {
          error: `Demasiados intentos fallidos. Espera unos minutos e intenta de nuevo.`,
          code: 'RATE_LIMITED',
        },
        { status: 429, headers: { 'Retry-After': String(bloqueo.esperaMin * 60) } }
      );
    }

    // Buscar usuario
    // cliente_id (multi-cliente): si la migración aún no existe, todos son Grupo ICA (1).
    let usuarios: any[];
    try {
      const [rows] = await pool.query(
        'SELECT id, email, password_hash, nombre, empresa, rol, activo, cliente_id FROM usuarios WHERE email = ? LIMIT 1',
        [emailLimpio]
      );
      usuarios = rows as any[];
    } catch (e) {
      if ((e as { code?: string })?.code !== 'ER_BAD_FIELD_ERROR') throw e;
      const [rows] = await pool.query(
        'SELECT id, email, password_hash, nombre, empresa, rol, activo FROM usuarios WHERE email = ? LIMIT 1',
        [emailLimpio]
      );
      usuarios = rows as any[];
    }

    if (usuarios.length === 0) {
      await registrarIntento(emailLimpio, ip, false);
      return NextResponse.json(
        { error: 'Email o contraseña incorrectos' },
        { status: 401 }
      );
    }

    const u = usuarios[0];

    if (!u.activo) {
      return NextResponse.json(
        { error: 'Cuenta desactivada. Contacta al administrador.' },
        { status: 403 }
      );
    }

    // Verificar contraseña
    const coincide = await bcrypt.compare(password, u.password_hash);
    if (!coincide) {
      await registrarIntento(emailLimpio, ip, false);
      return NextResponse.json(
        { error: 'Email o contraseña incorrectos' },
        { status: 401 }
      );
    }

    // Login correcto → registrar éxito (resetea el contador de fallos del email).
    await registrarIntento(emailLimpio, ip, true);

    // Empresa vigente, bitácora y último ingreso: igual que al entrar con Google (app/lib/login-comun.ts).
    const sesion = await prepararSesion(u, ip, 'clave');
    if ('error' in sesion) return NextResponse.json({ error: sesion.error, code: sesion.code }, { status: sesion.status });
    const usuario: UsuarioSession = sesion.usuario;

    // App móvil: no usa cookie, necesita el token en el cuerpo para guardarlo de forma segura.
    const esMovil = request.headers.get('x-cliente-app') === 'movil';
    return respuestaConSession(usuario, esMovil ? { token: await crearToken(usuario) } : {});
  } catch (error) {
    console.error('Error en login:', error);
    return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
  }
}
