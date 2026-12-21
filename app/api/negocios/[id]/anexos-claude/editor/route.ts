// Editor de borradores de Claude: GET ?url= entrega lo editable; POST guarda los cambios como borrador nuevo.
import { NextRequest, NextResponse } from 'next/server';
import { entrar, error, type Ctx } from '@/app/lib/anexos-claude-entrar';
import { negocioListo } from '@/app/lib/anexos-claude-mcp';
import { guardarEdicion, leerBorrador } from '@/app/lib/anexos-claude-editor';
import { AvisoMcp } from '@/app/lib/mcp-protocolo';
import { yaCongelado } from '@/app/lib/congelamiento';
import { registrarActividad } from '@/app/lib/actividad';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function atender(req: NextRequest, ctx: Ctx, hacer: (n: Awaited<ReturnType<typeof negocioListo>>, usuarioId: number, rol: string) => Promise<unknown>) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  try {
    const n = await negocioListo({ id: e.usuario.id, rol: e.usuario.rol, clienteId: e.clienteId }, e.codigo);
    return NextResponse.json(await hacer(n, e.usuario.id, e.usuario.rol));
  } catch (err) {
    if (err instanceof AvisoMcp) return error(err.message, 400);
    console.error('[anexos-editor]', String(err));
    return error('No se pudo completar. Intenta de nuevo.', 500);
  }
}

export function GET(req: NextRequest, ctx: Ctx) {
  return atender(req, ctx, n => leerBorrador(n, req.nextUrl.searchParams.get('url') ?? ''));
}

export function POST(req: NextRequest, ctx: Ctx) {
  return atender(req, ctx, async (n, usuarioId, rol) => {
    if (await yaCongelado(n.id, rol)) throw new AvisoMcp('Este negocio ya se postuló: no se pueden crear más anexos.');
    const body = await req.json().catch(() => ({}));
    const borrador = await guardarEdicion(n, String(body.url ?? ''), body, usuarioId);
    registrarActividad({
      usuarioId, accion: 'anexo_relleno', entidadTipo: 'licitacion', entidadId: n.codigo,
      descripcion: `Editó a mano el borrador "${borrador.nombre}".`, metadata: { licitacion_codigo: n.codigo },
    });
    return { borrador };
  });
}
