// app/lib/compras-pago-canales.ts
// Correo y WhatsApp de los avisos de pago (la campana y la ventanita van por registrarEvento). Quién los recibe lo decide el que llama.
// Se manda por detrás y nunca frena el pago. WhatsApp exige celular en el perfil y el aviso «Pagos a proveedores» encendido (viene así).
import { randomUUID } from 'node:crypto';
import pool from '@/app/lib/db';
import { enviarCorreoSoporte } from '@/app/lib/email';
import { encolarAvisoWhatsapp } from '@/app/lib/whatsapp-avisos';
import { PASO_PAGO, type PasoPago } from '@/app/lib/compras-solicitud-pago-core';

export async function avisarPagoFuera(clienteId: number, ids: number[], a: { paso: PasoPago; codigo: string | null; mensaje: string; url: string }): Promise<void> {
  if (!ids.length) return;
  const { titulo, boton } = PASO_PAGO[a.paso];
  try {
    const [us] = await pool.query("SELECT email FROM usuarios WHERE id IN (?) AND cliente_id = ? AND activo = 1 AND COALESCE(email, '') <> ''", [ids, clienteId]) as any;
    const base = (process.env.NEXT_PUBLIC_BASE_URL || '').replace(/\/$/, '');
    await Promise.all([
      us.length ? enviarCorreoSoporte({ to: (us as any[]).map(u => u.email), asunto: `${titulo}${a.codigo ? ` · ${a.codigo}` : ''}`, titulo, texto: a.mensaje, url: base ? `${base}${a.url}` : undefined, ctaLabel: boton }) : null,
      // Clave única: el mismo pago puede devolverse y mandarse de nuevo, y hay que avisarlo otra vez.
      encolarAvisoWhatsapp({ tipo: 'pago', codigo: a.codigo ?? 'pagos', nombre: null, asignadoId: null, clienteId, destinoIds: ids, claveExtra: randomUUID(), titulo, ruta: a.url, detalle: a.mensaje }),
    ]);
  } catch (e) { console.error('[pagos][correo/whatsapp]', String(e).slice(0, 200)); }
}
