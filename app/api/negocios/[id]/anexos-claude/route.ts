// app/api/negocios/[id]/anexos-claude/route.ts
// GET → lo que muestra Pre-postulación sobre los anexos hechos con Claude: código, borradores y la última corrida.
// POST → genera los anexos en el servidor con la API (migration-228). Solo administradores y quien tenga la casilla `anexos_claude` (decisión del dueño, 2026-12-24).
import { NextRequest, NextResponse, after } from 'next/server';
import { tienePermiso } from '@/app/lib/api-auth';
import { entrar, error, type Ctx } from '@/app/lib/anexos-claude-entrar';
import { borradoresDeClaude } from '@/app/lib/anexos-claude';
import { imagenesParaFirmar } from '@/app/lib/empresa-firmas';
import { pautaDelNegocio } from '@/app/lib/anexos-pauta';
import { pautaEnTexto } from '@/app/lib/anexos-pauta-core';
import { crearGeneracion, generarAnexos, hayLlave, ultimaGeneracion } from '@/app/lib/anexos-claude-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** El costo de IA solo viaja al navegador de un admin. */
async function generacionPara(e: { usuario: { rol: string }; clienteId: number; negocioId: number }) {
  const g = await ultimaGeneracion(e.clienteId, e.negocioId);
  return g && e.usuario.rol !== 'admin' ? { ...g, costoUsd: undefined } : g;
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  const genera = await tienePermiso(req, 'anexos_claude');
  return NextResponse.json({
    codigo: e.codigo, tieneEmpresa: e.tieneEmpresa, esAdmin: genera,
    borradores: await borradoresDeClaude(e.codigo),
    generacion: await generacionPara(e), hayApi: hayLlave(),
    // Las imágenes solo las usa quien genera.
    ...(genera && e.empresaId ? await imagenesParaFirmar(e.empresaId) : { firmas: [], timbre: null }),
  });
}

/** «Generar con Claude»: los hace el servidor con la API. Responde de inmediato y sigue solo. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const e = await entrar(req, ctx);
  if (e instanceof NextResponse) return e;
  if (!(await tienePermiso(req, 'anexos_claude'))) return error('No tienes permiso para generar anexos con Claude.', 403);
  if (!e.empresaId) return error('Elige primero la empresa que postula.', 400);
  if (!hayLlave()) return error('Falta configurar ANTHROPIC_API_KEY en el servidor.', 503);
  const body = await req.json().catch(() => ({}));
  // La firma llega como id: se busca entre las de la empresa que postula, nunca se confía en una URL del navegador.
  const imagenes = await imagenesParaFirmar(e.empresaId);
  const firma = body.firmaId == null ? null : imagenes.firmas.find(f => f.id === Number(body.firmaId));
  if (firma === undefined) return error('Esa firma ya no está en la ficha de la empresa. Actualiza y elige de nuevo.', 400);
  if (body.timbre === true && !imagenes.timbre) return error('La empresa no tiene timbre cargado.', 400);
  // Del navegador llegan solo el plazo y la garantía que la persona revisó; el resto de la pauta se arma acá de nuevo.
  const texto = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const pauta = body.pauta ? await pautaDelNegocio(e.negocioId, e.codigo).then(p => pautaEnTexto(p, { plazo: texto(body.pauta.plazo), garantia: texto(body.pauta.garantia) }))
    .catch(x => { console.error('[anexos-pauta]', e.codigo, String(x)); return null; }) : undefined;
  if (pauta === null) return error('No se pudo armar la pauta. Intenta de nuevo.', 500);
  const id = await crearGeneracion(e.clienteId, e.negocioId, e.usuario.id);
  if (!id) return error('Ya se están generando los anexos de este negocio.', 409);
  after(() => generarAnexos(
    { id: e.usuario.id, rol: e.usuario.rol, clienteId: e.clienteId },
    { id, codigo: e.codigo, sellos: { firma, timbre: body.timbre === true }, nota: String(body.nota ?? '').trim().slice(0, 500), pauta },
  ));
  return NextResponse.json({ generacion: await generacionPara(e) });
}
