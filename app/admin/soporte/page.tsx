'use client';

// Bandeja de soporte del equipo de LICITANK: tickets de todas las empresas. La API solo entrega esto al equipo (app/lib/soporte.ts → esEquipoSoporte).
import { Suspense } from 'react';
import { AppLayout } from '@/app/components/AppLayout';
import { BandejaSoporte } from '@/app/components/soporte/BandejaSoporte';

export default function AdminSoportePage() {
  return (
    <AppLayout breadcrumb={[{ label: 'Soporte técnico' }]}>
      <Suspense><BandejaSoporte modo="equipo" /></Suspense>
    </AppLayout>
  );
}
