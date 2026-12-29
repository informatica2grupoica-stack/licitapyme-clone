// MUESTRA (28-dic-2026) del Auditor guiado: maqueta para que el dueño la vea antes de construirla.
// Solo existe en el equipo local: lee un archivo que no va al repo y en producción responde 404.
// No llama a ninguna API propia, no gasta IA y no guarda nada.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { notFound } from 'next/navigation';
import { MuestraAuditor, type DatosMuestra } from '../AuditorGuiado';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const texto = await readFile(path.join(process.cwd(), 'scripts', 'scratch', `muestra-auditor-${id}.json`), 'utf8').catch(() => null);
  if (!texto) notFound();
  return <MuestraAuditor datos={JSON.parse(texto) as DatosMuestra} />;
}
