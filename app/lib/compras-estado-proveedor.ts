// ¿El proveedor ya está en Obuma? Consulta del navegador, compartida por los pasos de la compra asistida (se recuerda un minuto).
import type { EstadoProveedor } from '@/app/lib/compras-oc-revision-core';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';

const vistos = new Map<string, { en: number; r: Promise<boolean> }>();
export const olvidarProveedores = () => vistos.clear();

function existe(negocioId: number, rut: string, nombre: string): Promise<boolean> {
  const k = `${negocioId}:${rut}:${nombre}`, v = vistos.get(k);
  if (v && Date.now() - v.en < 60_000) return v.r;
  const r = fetch(`/api/compras/${negocioId}/orden-compra-obuma/proveedor?rut=${encodeURIComponent(rut)}&nombre=${encodeURIComponent(nombre)}`).then(x => x.json()).then(d => { if (!d.success) throw new Error(d.error); return !!d.existe; });
  vistos.set(k, { en: Date.now(), r });
  r.catch(() => vistos.delete(k));
  return r;
}

type Prov = { proveedorNombre: string; proveedorRut: string | null; proveedorObumaId?: string | null };
/** Revisa de a cuatro (para no pegarle a Obuma todo de golpe) y avisa cada resultado. */
export async function verificarProveedores(negocioId: number, lista: Prov[], alSaber: (nombre: string, estado: EstadoProveedor) => void): Promise<void> {
  const unicos = [...new Map(lista.map(p => [p.proveedorNombre, p])).values()];
  // Un extranjero ya enlazado no se consulta: el RUT genérico no dice quién es.
  const enlazado = (p: Prov) => !!p.proveedorObumaId && (!p.proveedorRut || esRutGenericoExtranjero(p.proveedorRut));
  for (const p of unicos) alSaber(p.proveedorNombre, enlazado(p) ? 'existe' : p.proveedorRut ? 'cargando' : 'sin_rut');
  const conRut = unicos.filter(p => p.proveedorRut && !enlazado(p));
  for (let i = 0; i < conRut.length; i += 4) {
    await Promise.all(conRut.slice(i, i + 4).map(async p => alSaber(p.proveedorNombre, await existe(negocioId, p.proveedorRut!, p.proveedorNombre).then(x => (x ? 'existe' : 'no_existe') as EstadoProveedor).catch(() => 'error' as EstadoProveedor))));
  }
}
