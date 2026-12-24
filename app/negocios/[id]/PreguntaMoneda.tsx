'use client';

// AUDITOR · «Esta cotización viene en dólares: ¿la paso a pesos?» (dueño, 24-dic-2026). El sistema no convierte solo: lo decide una persona,
// y puede cambiar de respuesta. Misma pregunta que ya existe en Compras (PreguntaDolares.tsx).
import type { DocumentoCotizacionDTO } from '@/app/lib/auditor-opciones';
import { enMoneda, nombreMoneda } from '@/app/lib/moneda-texto';
import { Boton } from '@/app/components/ui/kit/Boton';

export function PreguntaMoneda({ d, ocupado, onResponder, conNombre = false }: { d: DocumentoCotizacionDTO; ocupado: boolean; onResponder: (d: DocumentoCotizacionDTO, pasar: boolean) => void; conNombre?: boolean }) {
  const m = d.moneda;
  if (!m) return null;
  const moneda = m.monedas.map(nombreMoneda).join(' y '), una = m.productos === 1;
  const quien = conNombre ? `${d.proveedor || d.nombre}: ` : '';
  const frase = (t: string) => quien ? quien + t : t.charAt(0).toUpperCase() + t.slice(1);
  const boton = (pasar: boolean, texto: string, primario = false) => <Boton tamano="sm" variante={primario ? 'primario' : 'secundario'} disabled={ocupado} onClick={() => onResponder(d, pasar)}>{texto}</Boton>;
  if (m.estado === 'pesos') return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-linea px-4 py-3 dark:border-slate-800">
      <p className="min-w-0 flex-1 basis-64 text-[13px] text-tinta-2 dark:text-slate-300">
        <b className="font-semibold text-tinta dark:text-slate-100">Pasada de {moneda} a pesos.</b>{m.cambio && ` Valor usado: $${m.cambio.valor.toLocaleString('es-CL')} del ${m.cambio.fecha.split('-').reverse().join('-')}.`}
      </p>
      {boton(false, `Dejar en ${moneda}`)}
    </div>
  );
  const dejada = m.estado === 'dejada';
  const precios = d.productos.filter(p => p.otraMoneda);
  return (
    <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
      <p className="text-[13.5px] font-semibold">{frase(dejada ? `${una ? 'un precio quedó' : `${m.productos} precios quedaron`} en ${moneda}` : `${una ? 'un precio viene' : `${m.productos} precios vienen`} en ${moneda}. ¿${una ? 'Lo' : 'Los'} paso a pesos chilenos?`)}</p>
      <p className="mt-0.5 text-[13px]">{dejada ? 'No entran al costo ni se comparan con el costeo.' : 'Se usa el valor de hoy. Mientras no respondas, no entran al costo ni se comparan con el costeo.'}</p>
      <details className="mt-1 text-[13px]">
        <summary className="cursor-pointer">Ver {una ? 'el precio' : 'los precios'}</summary>
        <ul className="mt-1 space-y-0.5">
          {precios.map(p => <li key={p.idx} className="flex justify-between gap-3"><span className="min-w-0 break-words">{p.nombre}</span><span className="shrink-0 tabular-nums">{p.cantidad ?? '—'} × {enMoneda(p.otraMoneda!.moneda, p.otraMoneda!.precio)}</span></li>)}
        </ul>
      </details>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {boton(true, dejada ? 'Pasar a pesos' : 'Sí, pasar a pesos', true)}
        {!dejada && boton(false, `No, dejar en ${moneda}`)}
      </div>
    </div>
  );
}
