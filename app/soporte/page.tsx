'use client';

// «Soporte»: mis tickets (y los de mi empresa si soy admin), abrir uno nuevo y conversar con el equipo de LICITANK. Visible para todo perfil.
import { Suspense } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { BandejaSoporte } from '@/app/components/soporte/BandejaSoporte';

export default function SoportePage() {
  return (
    <AppLayout breadcrumb={[{ label: 'Soporte' }]}>
      <Suspense><BandejaSoporte modo="usuario" /></Suspense>
    </AppLayout>
  );
}
