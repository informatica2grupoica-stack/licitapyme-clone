'use client';

// Las firmas y el timbre de la empresa como miniaturas: un clic pone esa imagen en la hoja que se está editando.
import type { ImagenEmpresa } from '@/app/lib/anexos-claude-editor';

export function PonerSello({ imagenes, alPoner }: { imagenes: ImagenEmpresa[]; alPoner: (i: ImagenEmpresa, altoPorAncho: number) => void }) {
  if (!imagenes.length) return <span className="text-xs text-tinta-2">Esta empresa no tiene firma ni timbre en su ficha.</span>;
  return (
    <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Poner firma o timbre">
      <span className="text-xs text-tinta-2 dark:text-slate-400">Poner</span>
      {imagenes.map(i => (
        <button key={i.clave} type="button" title={`Poner ${i.etiqueta}`} aria-label={`Poner ${i.etiqueta}`} onMouseDown={e => e.preventDefault()}
          onClick={e => { const img = e.currentTarget.querySelector('img')!; alPoner(i, img.naturalHeight / img.naturalWidth || 0.4); }}
          className="h-9 w-20 rounded-lg border border-linea bg-white p-1 hover:border-marca focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:border-slate-700">
          {/* eslint-disable-next-line @next/next/no-img-element -- imagen en memoria */}
          <img src={i.src} alt="" className="h-full w-full object-contain" draggable={false} />
        </button>
      ))}
    </div>
  );
}
