// ¿Está activo «Entrar con Google»? La pantalla de login pregunta aquí para mostrar (o no) el botón. No revela nada más.
import { NextResponse } from 'next/server';
import { googleConfigurado } from '@/app/lib/google-login';

export const dynamic = 'force-dynamic';
export async function GET() { return NextResponse.json({ habilitado: googleConfigurado() }); }
