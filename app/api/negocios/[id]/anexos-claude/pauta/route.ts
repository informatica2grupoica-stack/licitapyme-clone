// app/api/negocios/[id]/anexos-claude/pauta/route.ts
// GET → la pauta para los anexos: lo aprobado, el plazo y la garantía que se pueden prometer y lo que falta resolver. La revisa quien los genera.
import { NextRequest, NextResponse } from 'next/server';
import { tienePermiso } from '@/app/lib/api-auth';
import { entrar, error, type Ctx } from '@/app/lib/anexos-claude-entrar';
import { pautaDelNegocio } from '@/app/lib/anexos-pauta';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  if (!(await tienePermiso(req, 'anexos_claude'))) return error('No tienes permiso para generar anexos con Claude.', 403);
  try { return NextResponse.json({ pauta: await pautaDelNegocio(e.negocioId, e.codigo) }); }
  catch (x) { console.error('[anexos-pauta]', e.codigo, String(x)); return error('No se pudo armar la pauta. Intenta de nuevo.', 500); }
}
