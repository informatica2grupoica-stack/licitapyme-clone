'use client';

// Configuración de la empresa-cliente: perfil (lo usa la viabilidad) y palabras clave del radar, con sugerencias sacadas
// de lo que vendió en Mercado Público. Es donde aterriza el admin la primera vez que entra.
import { AppLayout } from '@/app/components/AppLayout';
import { useSession } from '@/app/lib/session-context';
import { ConfigurarEmpresa } from '@/app/components/ConfigurarEmpresa';
import { IntegracionesEmpresa } from '@/app/components/IntegracionesEmpresa';
import { ExportarDatosEmpresa } from '@/app/components/ExportarDatosEmpresa';
import { WhatsappEmpresa } from '@/app/components/WhatsappEmpresa';
import { EtapasEmpresa } from '@/app/components/EtapasEmpresa';
import { AprobacionesEmpresa } from '@/app/components/AprobacionesAuditor';
import { RecargoCosteoEmpresa } from '@/app/components/RecargoCosteo';
import { CriteriosViabilidadEmpresa } from '@/app/components/CriteriosViabilidad';

export default function MiEmpresaPage() {
  const { usuario } = useSession();
  return (
    <AppLayout breadcrumb={[{ label: 'Configura tu empresa' }]}>
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        <header>
          <h1 className="text-lg font-medium text-slate-900">Configura tu empresa</h1>
          {usuario && usuario.clienteId !== 1 && usuario.rol === 'admin' && <p className="text-sm text-slate-500">Revisamos lo que ya le vendiste al Estado y te proponemos tus palabras clave y tu perfil. Marca lo que sirva, corrige lo que no y guarda.</p>}
        </header>
        {usuario && usuario.clienteId !== 1 && usuario.rol !== 'admin' ? (
          <p className="rounded-xl border border-linea bg-white px-4 py-3 text-sm text-tinta-2 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
            La configuración de la empresa la hace tu administrador.
          </p>
        ) : (<>
        <ConfigurarEmpresa />
        <CriteriosViabilidadEmpresa />
        <EtapasEmpresa />
        <AprobacionesEmpresa />
        <RecargoCosteoEmpresa />
        <IntegracionesEmpresa />
        <WhatsappEmpresa />
        <ExportarDatosEmpresa />
        </>)}
      </div>
    </AppLayout>
  );
}
