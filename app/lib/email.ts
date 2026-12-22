// Envío de correos por SMTP (correo corporativo de Bluehost) con nodemailer.
// Si el SMTP no está configurado, se omite el envío (no rompe la acción).
//
// Configura en .env.local (datos de tu correo corporativo Bluehost):
//   SMTP_HOST=mail.tudominio.cl        (servidor de correo saliente de Bluehost)
//   SMTP_PORT=465                       (465 = SSL · 587 = TLS/STARTTLS)
//   SMTP_SECURE=true                    (true para 465, false para 587)
//   SMTP_USER=notificaciones@tudominio.cl   (la cuenta de correo completa)
//   SMTP_PASS=la_contraseña_de_esa_cuenta
//   SMTP_FROM="LICITANK <notificaciones@tudominio.cl>"  (opcional; por defecto = SMTP_USER)
//   NEXT_PUBLIC_APP_URL=https://tu-app   (para los enlaces del correo)
import nodemailer, { type Transporter } from 'nodemailer';
import { LOGO_CID, LOGO_PNG_BASE64 } from './email-logo';
import { CLIENTE_ICA } from './tenant';
import { correoDeCliente } from './integraciones-cliente';
import { nombreEhlo } from './email-dominio';

let _transporter: Transporter | null = null;
function transporter(): Transporter | null {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  if (!_transporter) {
    _transporter = nodemailer.createTransport({
      // Nombre con que se presenta al servidor (EHLO). Sin esto nodemailer dice «[127.0.0.1]» y el antispam de salida de Bluehost
      // (fightspamHG) descartaba TODO lo que iba a Gmail, sin rebote (06-nov-2026; con el dominio de la casilla sale «Aceptado»).
      // 2026-11-26: manda el dominio del REMITENTE (SMTP_FROM), no el del usuario SMTP: con Resend/Brevo el usuario no es de nuestro dominio.
      name: nombreEhlo(process.env.SMTP_FROM, process.env.SMTP_USER),
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '465', 10),
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : (process.env.SMTP_PORT || '465') === '465',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      // Pool con límite de tasa: ante muchas asignaciones de golpe, los correos se
      // encolan y salen de a 1 por segundo por una sola conexión, para que el SMTP
      // compartido de Bluehost no los rechace por "demasiados en ráfaga".
      pool: true,
      maxConnections: 1,
      maxMessages: 50,
      rateDelta: 1000, // ventana de 1s
      rateLimit: 1,    // máx 1 correo por ventana
    });
  }
  return _transporter;
}
// Todos los correos usan layoutEmail, que muestra el logo desde este adjunto embebido.
const ADJUNTO_LOGO = [{ filename: 'licitank.png', content: LOGO_PNG_BASE64, encoding: 'base64', cid: LOGO_CID, contentDisposition: 'inline' as const }];
const FROM = () => process.env.SMTP_FROM || process.env.SMTP_USER || '';

const fmtMonto = (n?: number | null) =>
  n ? new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n) : null;
const fmtFecha = (f?: string | null) => {
  if (!f) return null;
  try { return new Date(f).toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' }); } catch { return null; }
};
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

interface AsignacionEmail {
  to: string; nombre?: string | null; codigo: string; licitacionNombre?: string | null;
  organismo?: string | null; monto?: number | null; cierre?: string | null;
  actorNombre?: string | null; reasignacion?: boolean;
}

// ─── Layout compartido (todos los correos usan esta base) ─────────────────────
// Identidad real de la marca (ver app/components/LicitankLogo.tsx y el sidebar en
// AppLayout.tsx): header casi negro (mismo tono que el sidebar de la app), rombo
// teal con diamante blanco, wordmark "LICITANK" + subtítulo "Licitaciones".
const APP_NOMBRE = 'LICITANK';
const C_TINTA    = '#1c2027'; // header oscuro (mismo tono que el sidebar de la app)
const C_TEAL     = '#2FC7A6'; // acento del logo (rombo teal)
const C_ACCION   = '#0d7a65'; // botones y enlaces: teal de la marca, oscurecido para leerse sobre blanco
const C_FONDO    = '#f3f5f4'; // fondo exterior, gris con un toque verde

// Wordmark: icono PNG (adjunto cid, ver email-logo.ts) + "LICITANK" + "Licitaciones",
// igual a la cabecera del sidebar.
function wordmark(): string {
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="padding-right:12px;vertical-align:middle;"><img src="cid:${LOGO_CID}" width="36" height="36" alt="LICITANK" style="display:block;border:0;width:36px;height:36px;"></td>
      <td style="vertical-align:middle;line-height:1.15;">
        <div style="font-size:17px;font-weight:800;letter-spacing:-.01em;color:#ffffff;">LICITANK</div>
        <div style="font-size:9.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#7d8794;">Licitaciones</div>
      </td>
    </tr></table>`;
}

// Tarjeta estándar de una licitación.
function cardLicitacion(l: { codigo: string; nombre?: string | null; organismo?: string | null; monto?: number | null; cierre?: string | null }): string {
  const fila = (label: string, valor: string | null) => valor
    ? `<tr><td style="padding:4px 0;color:#6b7280;font-size:13px;width:118px;">${label}</td><td style="padding:4px 0;color:#111827;font-size:13px;font-weight:600;">${esc(valor)}</td></tr>`
    : '';
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f8faf9;border:1px solid #e3e8e6;border-radius:10px;">
      <tr><td style="padding:16px 18px;">
        <div style="color:#0f172a;font-size:15px;font-weight:700;line-height:1.4;">${esc(l.nombre || l.codigo)}</div>
        <div style="margin-top:3px;color:#64748b;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(l.codigo)}</div>
        <table style="width:100%;border-collapse:collapse;margin-top:12px;border-top:1px solid #e3e8e6;padding-top:8px;">
          ${fila('Organismo', l.organismo || null)}
          ${fila('Monto estimado', fmtMonto(l.monto))}
          ${fila('Cierre', fmtFecha(l.cierre))}
        </table>
      </td></tr>
    </table>`;
}

// Envoltura común. `titulo` y `cuerpo` se pasan como HTML ya escapado por el que llama.
// Documento completo con color-scheme "light": evita que Apple Mail/Outlook lo inviertan
// a modo oscuro y dejen el texto gris sobre gris.
function layoutEmail(o: { titulo: string; cuerpo: string; cta?: { label: string; url: string } }): string {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  return `<!doctype html>
<html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">
<style>:root{color-scheme:light only;supported-color-schemes:light only;}</style>
</head>
<body style="margin:0;padding:0;background:${C_FONDO};">
  <div style="background:${C_FONDO};padding:32px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e3e8e6;border-radius:14px;overflow:hidden;">
      <tr><td style="background:${C_TINTA};padding:22px 28px;">
        ${wordmark()}
      </td></tr>
      <tr><td style="height:4px;background:${C_TEAL};font-size:0;line-height:0;">&nbsp;</td></tr>
      <tr><td style="padding:30px 28px 28px;">
        <h1 style="margin:0 0 18px;color:#0f172a;font-size:20px;font-weight:700;line-height:1.3;">${o.titulo}</h1>
        ${o.cuerpo}
        ${o.cta ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:24px;"><tr><td style="background:${C_ACCION};border-radius:8px;"><a href="${o.cta.url}" style="display:inline-block;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:12px 24px;">${esc(o.cta.label)} &rarr;</a></td></tr></table>` : ''}
      </td></tr>
      <tr><td style="background:${C_TINTA};padding:18px 28px;">
        <div style="color:#ffffff;font-size:12px;font-weight:700;letter-spacing:.04em;">${APP_NOMBRE}${appUrl ? ` &nbsp;·&nbsp; <a href="${appUrl}" style="color:${C_TEAL};text-decoration:none;font-weight:600;">Ir a la plataforma</a>` : ''}</div>
        <div style="margin-top:4px;color:#8b93a1;font-size:11.5px;line-height:1.5;">Notificación automática. Si no esperabas este correo, avísale a tu administrador.</div>
      </td></tr>
    </table>
  </div>
</body></html>`;
}

function plantillaAsignacion(p: AsignacionEmail, appUrl: string): string {
  const url = appUrl ? `${appUrl.replace(/\/$/, '')}/licitacion/${encodeURIComponent(p.codigo)}` : '';
  const quien = p.actorNombre ? `${esc(p.actorNombre)} te` : 'Se te';
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      ${quien} ${p.reasignacion ? 'reasignó' : 'asignó'} esta licitación:
    </p>
    ${cardLicitacion({ codigo: p.codigo, nombre: p.licitacionNombre, organismo: p.organismo, monto: p.monto, cierre: p.cierre })}`;
  return layoutEmail({
    titulo: p.reasignacion ? 'Te reasignaron una licitación' : 'Te asignaron una licitación',
    cuerpo,
    cta: url ? { label: 'Abrir licitación', url } : undefined,
  });
}

/** Envía el correo de asignación/reasignación por SMTP. Devuelve true si se envió. */
export async function enviarCorreoAsignacion(p: AsignacionEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado (SMTP_HOST/USER/PASS) — correo omitido'); return false; }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: `${p.reasignacion ? 'Reasignación' : 'Licitación asignada'}: ${p.licitacionNombre || p.codigo}`,
      html: plantillaAsignacion(p, appUrl),
    });
    return true;
  } catch (e) {
    console.error('[email] envío SMTP falló:', String(e));
    return false;
  }
}

// ─── Recuperación de contraseña ──────────────────────────────────────────────
interface RecuperacionEmail {
  to: string;
  nombre?: string | null;
  url: string;            // enlace completo con el token
  vigenciaMin: number;    // minutos de validez del enlace
}

function plantillaRecuperacion(p: RecuperacionEmail): string {
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      Recibimos una solicitud para restablecer tu contraseña. Haz clic en el botón para elegir una clave nueva.
      El enlace vence en ${p.vigenciaMin} minutos y solo puede usarse una vez.
    </p>
    <p style="margin:0;color:#9ca3af;font-size:12.5px;line-height:1.55;">
      Si tú no pediste esto, ignora este correo: tu contraseña no cambiará.
    </p>`;
  return layoutEmail({
    titulo: 'Restablece tu contraseña',
    cuerpo,
    cta: { label: 'Crear contraseña nueva', url: p.url },
  });
}

/** Envía el correo de recuperación de contraseña. Devuelve true si se envió. */
export async function enviarCorreoRecuperacion(p: RecuperacionEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — correo de recuperación omitido'); return false; }
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: 'Restablece tu contraseña · LICITANK',
      html: plantillaRecuperacion(p),
    });
    return true;
  } catch (e) {
    console.error('[email] envío SMTP (recuperación) falló:', String(e));
    return false;
  }
}

// ─── Digest de radar por perfil ──────────────────────────────────────────────
// Correo con las licitaciones NUEVAS que calzaron las keywords de un perfil en la
// última corrida del cron. Una sola pieza por usuario (no un correo por licitación).

export interface LicitacionDigest {
  codigo: string;
  nombre?: string | null;
  organismo?: string | null;
  monto?: number | null;
  cierre?: string | null;
  keyword?: string | null;
  perfil?: string | null; // nombre del perfil asignado (solo en el digest de cierres para admins)
}
interface DigestEmail {
  to: string;
  nombre?: string | null;
  licitaciones: LicitacionDigest[];
  totalNuevas: number; // total de nuevas (puede ser > licitaciones.length si se recortó la lista)
}

function plantillaDigest(p: DigestEmail, appUrl: string): string {
  const base = appUrl ? appUrl.replace(/\/$/, '') : '';
  const urlRadar = base ? `${base}/radar` : '';
  const tarjeta = (l: LicitacionDigest) => {
    const url = base ? `${base}/licitacion/${encodeURIComponent(l.codigo)}` : '';
    const meta = [l.organismo, fmtMonto(l.monto), fmtFecha(l.cierre) ? `Cierre: ${fmtFecha(l.cierre)}` : null]
      .filter(Boolean).map(v => esc(String(v))).join(' · ');
    return `
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;margin-bottom:8px;">
        <tr><td style="padding:13px 16px;">
          <div style="font-size:14.5px;font-weight:700;line-height:1.4;">
            ${url ? `<a href="${url}" style="color:#0f172a;text-decoration:none;">` : ''}${esc(l.nombre || l.codigo)}${url ? '</a>' : ''}
          </div>
          <div style="margin-top:3px;color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(l.codigo)}${l.keyword ? ` · <span style="color:${C_ACCION};">${esc(l.keyword)}</span>` : ''}</div>
          ${meta ? `<div style="margin-top:5px;color:#6b7280;font-size:12px;">${meta}</div>` : ''}
        </td></tr>
      </table>`;
  };
  const extra = p.totalNuevas > p.licitaciones.length
    ? `<p style="margin:6px 0 0;color:#6b7280;font-size:13px;">y ${p.totalNuevas - p.licitaciones.length} más en el radar.</p>` : '';
  const cuerpo = `
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}: estas licitaciones nuevas coinciden con tus palabras clave.</p>
    ${p.licitaciones.map(tarjeta).join('')}
    ${extra}`;
  return layoutEmail({
    titulo: `${p.totalNuevas} nueva${p.totalNuevas !== 1 ? 's' : ''} ${p.totalNuevas !== 1 ? 'licitaciones' : 'licitación'} en tu radar`,
    cuerpo,
    cta: urlRadar ? { label: 'Abrir el radar', url: urlRadar } : undefined,
  });
}

// ─── Digest de reparto del Puente del Radar ──────────────────────────────────
// Cuando el asesor reparte una tanda del puente, a cada perfil le pueden tocar 10 licitaciones
// de una. Diez correos de asignación seguidos son ruido que nadie lee (y diez envíos SMTP en
// ráfaga): en su lugar va UNO solo con la lista completa. Reusa el layout y las tarjetas del
// digest de radar para no inventar un tercer estilo de correo.
export interface RepartoEmail {
  to: string;
  nombre?: string | null;
  licitaciones: LicitacionDigest[];
  total: number;              // total repartidas al perfil (puede ser > licitaciones.length)
  actorNombre?: string | null;
}

function plantillaReparto(p: RepartoEmail, appUrl: string): string {
  const base = appUrl ? appUrl.replace(/\/$/, '') : '';
  const urlNegocios = base ? `${base}/negocios` : '';
  const tarjeta = (l: LicitacionDigest) => {
    const url = base ? `${base}/licitacion/${encodeURIComponent(l.codigo)}` : '';
    const meta = [l.organismo, fmtMonto(l.monto), fmtFecha(l.cierre) ? `Cierre: ${fmtFecha(l.cierre)}` : null]
      .filter(Boolean).map(v => esc(String(v))).join(' · ');
    return `
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;margin-bottom:8px;">
        <tr><td style="padding:13px 16px;">
          <div style="font-size:14.5px;font-weight:700;line-height:1.4;">
            ${url ? `<a href="${url}" style="color:#0f172a;text-decoration:none;">` : ''}${esc(l.nombre || l.codigo)}${url ? '</a>' : ''}
          </div>
          <div style="margin-top:3px;color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(l.codigo)}</div>
          ${meta ? `<div style="margin-top:5px;color:#6b7280;font-size:12px;">${meta}</div>` : ''}
        </td></tr>
      </table>`;
  };
  const extra = p.total > p.licitaciones.length
    ? `<p style="margin:6px 0 0;color:#6b7280;font-size:13px;">y ${p.total - p.licitaciones.length} más en tus negocios.</p>` : '';
  const quien = p.actorNombre ? `${esc(p.actorNombre)} te asignó` : 'Te asignaron';
  const cuerpo = `
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}: ${quien} <strong>${p.total} ${p.total !== 1 ? 'licitaciones' : 'licitación'}</strong> para trabajar.</p>
    ${p.licitaciones.map(tarjeta).join('')}
    ${extra}`;
  return layoutEmail({
    titulo: `${p.total} ${p.total !== 1 ? 'licitaciones' : 'licitación'} nueva${p.total !== 1 ? 's' : ''} para ti`,
    cuerpo,
    cta: urlNegocios ? { label: 'Ver mis licitaciones', url: urlNegocios } : undefined,
  });
}

/** Un solo correo por perfil con TODO lo que le tocó en el reparto. Devuelve true si se envió. */
export async function enviarDigestReparto(p: RepartoEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — digest de reparto omitido'); return false; }
  if (!p.to || p.licitaciones.length === 0) return false;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: `${p.total} ${p.total !== 1 ? 'licitaciones' : 'licitación'} nueva${p.total !== 1 ? 's' : ''} asignada${p.total !== 1 ? 's' : ''}`,
      html: plantillaReparto(p, appUrl),
    });
    return true;
  } catch (e) {
    console.error('[email] envío digest de reparto SMTP falló:', String(e));
    return false;
  }
}

// ─── Correo de cambios en una licitación asignada ─────────────────────────────
export interface CambioEmail {
  to: string;
  nombre?: string | null;
  codigo: string;
  licitacionNombre?: string | null;
  cambios: { tipo: string; detalle: string }[]; // uno o varios cambios de la misma acción
  organismo?: string | null;
  monto?: number | null;
  cierre?: string | null;
  actorNombre?: string | null;
}

function plantillaCambio(p: CambioEmail, appUrl: string): string {
  const url = appUrl ? `${appUrl.replace(/\/$/, '')}/licitacion/${encodeURIComponent(p.codigo)}` : '';
  const lineas = p.cambios.map(c => `
    <tr>
      <td style="padding:6px 0;width:118px;vertical-align:top;"><span style="color:${C_ACCION};font-size:12.5px;font-weight:700;">${esc(c.tipo)}</span></td>
      <td style="padding:6px 0;color:#111827;font-size:13.5px;line-height:1.5;">${esc(c.detalle)}</td>
    </tr>`).join('');
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      ${p.actorNombre ? esc(p.actorNombre) : 'Alguien'} actualizó una licitación que tienes asignada.
    </p>
    <table style="width:100%;border-collapse:collapse;margin:0 0 18px;border-top:1px solid #eef1f5;border-bottom:1px solid #eef1f5;">${lineas}</table>
    ${cardLicitacion({ codigo: p.codigo, nombre: p.licitacionNombre, organismo: p.organismo, monto: p.monto, cierre: p.cierre })}`;
  return layoutEmail({
    titulo: 'Cambios en una licitación asignada',
    cuerpo,
    cta: url ? { label: 'Abrir licitación', url } : undefined,
  });
}

/** Envía el correo de cambios (estado/etiquetas/monto…) al perfil asignado. */
export async function enviarCorreoCambio(p: CambioEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — correo de cambio omitido'); return false; }
  if (!p.to || p.cambios.length === 0) return false;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: `Actualización: ${p.licitacionNombre || p.codigo}`,
      html: plantillaCambio(p, appUrl),
    });
    return true;
  } catch (e) {
    console.error('[email] envío cambio SMTP falló:', String(e));
    return false;
  }
}

// ─── Correo: una licitación entró a la etapa ANEXOS ───────────────────────────
// Aviso para los perfiles con permiso 'alertas_anexos' (ej. Fernando): cuando un
// asistente mueve su negocio a la etapa ANEXOS, es la señal de "listo para preparar
// los anexos". No va al asignado, va a quien trabaja los anexos.
export interface EtapaAnexosEmail {
  to: string; nombre?: string | null; codigo: string; licitacionNombre?: string | null;
  organismo?: string | null; monto?: number | null; cierre?: string | null;
  actorNombre?: string | null;
}

function plantillaEtapaAnexos(p: EtapaAnexosEmail, appUrl: string): string {
  const url = appUrl ? `${appUrl.replace(/\/$/, '')}/licitacion/${encodeURIComponent(p.codigo)}` : '';
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      ${p.actorNombre ? esc(p.actorNombre) : 'Alguien'} movió esta licitación a la etapa
      <strong>ANEXOS</strong>. Ya puedes revisar y preparar los anexos.
    </p>
    ${cardLicitacion({ codigo: p.codigo, nombre: p.licitacionNombre, organismo: p.organismo, monto: p.monto, cierre: p.cierre })}`;
  return layoutEmail({
    titulo: 'Una licitación pasó a la etapa ANEXOS',
    cuerpo,
    cta: url ? { label: 'Abrir licitación', url } : undefined,
  });
}

/** Avisa a un perfil (ej. Fernando) que una licitación entró a la etapa ANEXOS. */
export async function enviarCorreoEtapaAnexos(p: EtapaAnexosEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — correo de etapa ANEXOS omitido'); return false; }
  if (!p.to) return false;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: `Etapa ANEXOS: ${p.licitacionNombre || p.codigo}`,
      html: plantillaEtapaAnexos(p, appUrl),
    });
    return true;
  } catch (e) {
    console.error('[email] envío etapa ANEXOS SMTP falló:', String(e));
    return false;
  }
}

/** Envía el digest de radar a un perfil. Devuelve true si se envió. */
export async function enviarDigestRadar(p: DigestEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — digest de radar omitido'); return false; }
  if (!p.to || p.licitaciones.length === 0) return false;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: `${p.totalNuevas} nueva${p.totalNuevas !== 1 ? 's' : ''} ${p.totalNuevas !== 1 ? 'licitaciones' : 'licitación'} en tu radar`,
      html: plantillaDigest(p, appUrl),
    });
    return true;
  } catch (e) {
    console.error('[email] envío digest SMTP falló:', String(e));
    return false;
  }
}

// ─── Digest "cierran pronto" por perfil ──────────────────────────────────────
// Correo con las licitaciones ASIGNADAS al perfil cuyo cierre cae dentro de la ventana
// (p.ej. 48 h) y siguen sin resolver. Reusa el mismo layout/tarjetas del digest de radar.
interface CierresEmail {
  to: string;
  nombre?: string | null;
  licitaciones: LicitacionDigest[];
  totalNuevas: number;
  horas: number;
  esAdmin?: boolean; // true = digest global de la empresa (muestra el perfil de cada una)
}

// Cierre con fecha + HORA (hora de Chile) — para estos avisos la hora es lo importante.
const fmtCierreHora = (f?: string | null) => {
  if (!f) return null;
  try {
    return new Date(f).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' });
  } catch { return null; }
};

function plantillaCierres(p: CierresEmail, appUrl: string): string {
  const base = appUrl ? appUrl.replace(/\/$/, '') : '';
  const urlNegocios = base ? `${base}/negocios` : '';
  const tarjeta = (l: LicitacionDigest) => {
    const url = base ? `${base}/licitacion/${encodeURIComponent(l.codigo)}` : '';
    const cierre = fmtCierreHora(l.cierre);
    const meta = [l.organismo, fmtMonto(l.monto)].filter(Boolean).map(v => esc(String(v))).join(' · ');
    return `
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #fecaca;border-left:3px solid #ef4444;border-radius:8px;margin-bottom:8px;">
        <tr><td style="padding:13px 16px;">
          <div style="font-size:14.5px;font-weight:700;line-height:1.4;">
            ${url ? `<a href="${url}" style="color:#0f172a;text-decoration:none;">` : ''}${esc(l.nombre || l.codigo)}${url ? '</a>' : ''}
          </div>
          <div style="margin-top:3px;color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(l.codigo)}</div>
          ${l.perfil ? `<div style="margin-top:5px;"><span style="display:inline-block;background:#e6f4f0;color:#0d7a65;font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:999px;">👤 ${esc(l.perfil)}</span></div>` : ''}
          ${cierre ? `<div style="margin-top:6px;color:#b91c1c;font-size:13px;font-weight:700;">⏰ Cierra: ${esc(cierre)}</div>` : ''}
          ${meta ? `<div style="margin-top:4px;color:#6b7280;font-size:12px;">${meta}</div>` : ''}
        </td></tr>
      </table>`;
  };
  const extra = p.totalNuevas > p.licitaciones.length
    ? `<p style="margin:6px 0 0;color:#6b7280;font-size:13px;">y ${p.totalNuevas - p.licitaciones.length} más por cerrar.</p>` : '';
  const intro = p.esAdmin
    ? `Hola ${esc(p.nombre || '')}: estas licitaciones asignadas al equipo <strong>están por cerrar</strong> y siguen sin resolver. Cada tarjeta indica el perfil responsable.`
    : `Hola ${esc(p.nombre || '')}: estas licitaciones que tienes asignadas <strong>están por cerrar</strong> y siguen sin resolver. Revísalas antes de que venzan.`;
  const cuerpo = `
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">${intro}</p>
    ${p.licitaciones.map(tarjeta).join('')}
    ${extra}`;
  return layoutEmail({
    titulo: p.esAdmin
      ? `${p.totalNuevas} ${p.totalNuevas !== 1 ? 'licitaciones' : 'licitación'} del equipo cierra${p.totalNuevas !== 1 ? 'n' : ''} pronto`
      : `${p.totalNuevas} ${p.totalNuevas !== 1 ? 'licitaciones' : 'licitación'} tuya${p.totalNuevas !== 1 ? 's' : ''} cierra${p.totalNuevas !== 1 ? 'n' : ''} pronto`,
    cuerpo,
    cta: urlNegocios ? { label: 'Ver los negocios', url: urlNegocios } : undefined,
  });
}

/** Envía el digest de "cierran pronto" a un perfil. Devuelve true si se envió. */
export async function enviarDigestCierresProximos(p: CierresEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — digest de cierres omitido'); return false; }
  if (!p.to || p.licitaciones.length === 0) return false;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: p.esAdmin
        ? `⏰ ${p.totalNuevas} ${p.totalNuevas !== 1 ? 'licitaciones' : 'licitación'} del equipo cierra${p.totalNuevas !== 1 ? 'n' : ''} pronto`
        : `⏰ ${p.totalNuevas} ${p.totalNuevas !== 1 ? 'licitaciones' : 'licitación'} tuya${p.totalNuevas !== 1 ? 's' : ''} cierra${p.totalNuevas !== 1 ? 'n' : ''} pronto`,
      html: plantillaCierres(p, appUrl),
    });
    return true;
  } catch (e) {
    console.error('[email] envío digest cierres SMTP falló:', String(e));
    return false;
  }
}

/** Verifica la conexión SMTP (para un endpoint de prueba). */
export async function verificarSMTP(): Promise<{ ok: boolean; error?: string }> {
  const t = transporter();
  if (!t) return { ok: false, error: 'SMTP no configurado (SMTP_HOST/USER/PASS)' };
  try { await t.verify(); return { ok: true }; }
  catch (e: any) { return { ok: false, error: String(e?.message || e) }; }
}

/** Renderiza las plantillas con datos de muestra (para previsualizar el diseño sin enviar). */
export function previewEmailsHTML(appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://app.licitank.cl'): { asignacion: string; digest: string; cambio: string } {
  const lic = { codigo: '1523-45-LE26', nombre: 'Adquisición de maquinaria de aseo industrial para recinto municipal', organismo: 'Municipalidad de Temuco', monto: 45_000_000, cierre: '2026-08-15' };
  return {
    asignacion: plantillaAsignacion({ to: '', nombre: 'Camila', codigo: lic.codigo, licitacionNombre: lic.nombre, organismo: lic.organismo, monto: lic.monto, cierre: lic.cierre, actorNombre: 'Jorge' }, appUrl),
    digest: plantillaDigest({ to: '', nombre: 'Camila', totalNuevas: 3, licitaciones: [
      { codigo: '1523-45-LE26', nombre: 'Maquinaria de aseo industrial', organismo: 'Municipalidad de Temuco', monto: 45_000_000, cierre: '2026-08-15', keyword: 'maquinaria aseo' },
      { codigo: '2044-12-LR26', nombre: 'Barredora y lavado de calles', organismo: 'Serviu Araucanía', monto: 88_000_000, cierre: '2026-08-20', keyword: 'barredora' },
      { codigo: '3391-08-LE26', nombre: 'Equipos hidrolavadores de alta presión', organismo: 'Hospital Regional', monto: 12_000_000, cierre: '2026-08-10', keyword: 'hidrolavadora' },
    ] }, appUrl),
    cambio: plantillaCambio({ to: '', nombre: 'Camila', codigo: lic.codigo, licitacionNombre: lic.nombre, organismo: lic.organismo, monto: lic.monto, cierre: lic.cierre, actorNombre: 'Jorge', cambios: [
      { tipo: 'Estado', detalle: 'Ahora está en EN PROCESO.' },
      { tipo: 'Líneas', detalle: 'Aseo Industrial, Municipalidades' },
    ] }, appUrl),
  };
}

// ── Órdenes de compra (Mercado Público) ────────────────────────────────────────────────────
// Aviso cuando aparece la OC de una licitación que ofertamos, o cuando cambia de estado. Es el
// hito que cierra el ciclo comercial: hasta que no hay orden emitida y aceptada, la adjudicación
// todavía no se convirtió en venta. Ver app/lib/ordenes-compra.ts.
interface OrdenCompraEmail {
  to: string;
  nombre?: string | null;
  esAdmin?: boolean;
  ordenes: Array<{
    codigo: string;
    licitacionCodigo: string;
    licitacionNombre: string | null;
    organismo: string | null;
    estado: string | null;
    total: number | null;
    esNueva: boolean;
  }>;
}

function plantillaOrdenesCompra(p: OrdenCompraEmail, appUrl: string): string {
  const base = appUrl ? appUrl.replace(/\/$/, '') : '';
  const nuevas = p.ordenes.filter(o => o.esNueva).length;
  const tarjetas = p.ordenes.map(o => {
    const url = base ? `${base}/licitacion/${encodeURIComponent(o.licitacionCodigo)}` : '';
    const acento = o.esNueva ? '#059669' : C_ACCION;
    const fila = (label: string, valor: string | null) => valor
      ? `<tr><td style="padding:3px 0;color:#6b7280;font-size:13px;width:118px;">${label}</td><td style="padding:3px 0;color:#111827;font-size:13px;font-weight:500;">${esc(valor)}</td></tr>`
      : '';
    return `
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #e5e7eb;border-left:3px solid ${acento};border-radius:8px;margin-bottom:10px;">
      <tr><td style="padding:15px 18px;">
        <div style="color:${acento};font-size:11px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;">
          ${o.esNueva ? 'Orden de compra emitida' : 'Cambió de estado'}
        </div>
        <div style="margin-top:4px;color:#0f172a;font-size:15px;font-weight:700;line-height:1.4;">${esc(o.licitacionNombre || o.licitacionCodigo)}</div>
        <div style="margin-top:3px;color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(o.codigo)}</div>
        <table style="width:100%;border-collapse:collapse;margin-top:11px;">
          ${fila('Estado', o.estado)}
          ${fila('Organismo', o.organismo)}
          ${fila('Monto', fmtMonto(o.total))}
          ${fila('Licitación', o.licitacionCodigo)}
        </table>
        ${url ? `<div style="margin-top:12px;"><a href="${url}" style="color:${C_ACCION};font-size:13px;font-weight:600;text-decoration:none;">Ver la licitación &rsaquo;</a></div>` : ''}
      </td></tr>
    </table>`;
  }).join('');

  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      ${nuevas > 0
        ? `Mercado Público emitió ${nuevas === 1 ? 'una orden de compra' : `${nuevas} órdenes de compra`} ${p.esAdmin ? 'del equipo' : 'de una licitación tuya'}.`
        : 'Hay novedades en las órdenes de compra que estamos siguiendo.'}
    </p>
    ${tarjetas}`;
  return layoutEmail({
    titulo: nuevas > 0 ? '🧾 Orden de compra emitida' : '🧾 Orden de compra actualizada',
    cuerpo,
  });
}

export async function enviarAvisoOrdenesCompra(p: OrdenCompraEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — aviso de órdenes de compra omitido'); return false; }
  if (!p.to || p.ordenes.length === 0) return false;
  const nuevas = p.ordenes.filter(o => o.esNueva).length;
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: nuevas > 0
        ? `🧾 ${nuevas} orden${nuevas !== 1 ? 'es' : ''} de compra emitida${nuevas !== 1 ? 's' : ''}`
        : `🧾 ${p.ordenes.length} orden${p.ordenes.length !== 1 ? 'es' : ''} de compra cambió de estado`,
      html: plantillaOrdenesCompra(p, process.env.NEXT_PUBLIC_APP_URL || ''),
    });
    return true;
  } catch (e) {
    console.error('[email] envío de aviso de órdenes de compra falló:', String(e));
    return false;
  }
}

// ── Aceptación de la OC por vencer (Compras) ───────────────────────────────────────────────
interface OcPorVencerEmail {
  to: string; nombre?: string | null;
  codigoOc: string; licitacionCodigo: string; licitacionNombre?: string | null;
  limite: string;                      // 'YYYY-MM-DD HH:mm:ss' hora de Chile
  etapa: 'h24' | 'h3' | 'vencida';
  negocioId: number;
}

const TEXTO_OC_POR_VENCER: Record<OcPorVencerEmail['etapa'], { asunto: string; frase: string; acento: string }> = {
  h24:     { asunto: '⏰ Mañana vence el plazo para aceptar la OC', frase: 'vence en menos de 24 horas', acento: '#d97706' },
  h3:      { asunto: '🚨 Quedan pocas horas para aceptar la OC',   frase: 'vence en menos de 3 horas',  acento: '#dc2626' },
  vencida: { asunto: '❗ Venció el plazo para aceptar la OC',      frase: 'ya venció',                  acento: '#dc2626' },
};

export async function enviarAvisoOcPorVencer(p: OcPorVencerEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — aviso de OC por vencer omitido'); return false; }
  if (!p.to) return false;
  const x = TEXTO_OC_POR_VENCER[p.etapa];
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  const url = base ? `${base}/compras/${p.negocioId}` : '';
  const [f, h] = p.limite.slice(0, 16).split(' ');
  const limite = `${f.split('-').reverse().join('-')} ${h}`;
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      El plazo para <b>aceptar en Mercado Público</b> la orden de compra ${esc(p.codigoOc)} ${x.frase}. No se te vaya a pasar.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #e5e7eb;border-left:3px solid ${x.acento};border-radius:8px;">
      <tr><td style="padding:15px 18px;">
        <div style="color:#0f172a;font-size:15px;font-weight:700;line-height:1.4;">${esc(p.licitacionNombre || p.licitacionCodigo)}</div>
        <div style="margin-top:3px;color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(p.licitacionCodigo)} · ${esc(p.codigoOc)}</div>
        <div style="margin-top:10px;color:${x.acento};font-size:13px;font-weight:700;">Límite para aceptar: ${esc(limite)}</div>
        ${url ? `<div style="margin-top:12px;"><a href="${url}" style="color:${C_ACCION};font-size:13px;font-weight:600;text-decoration:none;">Abrir en Compras &rsaquo;</a></div>` : ''}
      </td></tr>
    </table>`;
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO, from: FROM(), to: p.to, subject: x.asunto,
      html: layoutEmail({ titulo: x.asunto, cuerpo }),
    });
    return true;
  } catch (e) {
    console.error('[email] envío de aviso de OC por vencer falló:', String(e));
    return false;
  }
}

// ── Resultado de licitación (ganada / perdida / apertura) ──────────────────────────────────
// Antes estos 3 eventos SOLO empujaban a la campana (historial_eventos) del perfil asignado —
// nadie recibía correo, y los admins no se enteraban salvo que fueran ellos el asignado. Ver
// app/lib/avisar-resultado-licitacion.ts, que llama esto además de registrarEvento().
export type TipoResultadoLicitacion = 'ganada' | 'perdida' | 'apertura';

interface ResultadoLicitacionEmail {
  to: string; nombre?: string | null; tipo: TipoResultadoLicitacion;
  codigo: string; licitacionNombre?: string | null; organismo?: string | null; monto?: number | null;
}

const TITULOS_RESULTADO: Record<TipoResultadoLicitacion, { asunto: string; titulo: string; acento: string }> = {
  ganada:   { asunto: '🏆 ¡Adjudicada!',        titulo: '🏆 ¡Adjudicada!',              acento: '#059669' },
  perdida:  { asunto: '📄 Resultado publicado', titulo: '📄 Resultado publicado',       acento: '#6b7280' },
  apertura: { asunto: '📂 Apertura realizada',  titulo: '📂 Apertura realizada',        acento: C_ACCION },
};

function plantillaResultadoLicitacion(p: ResultadoLicitacionEmail, appUrl: string): string {
  const url = appUrl ? `${appUrl.replace(/\/$/, '')}/licitacion/${encodeURIComponent(p.codigo)}` : '';
  const t = TITULOS_RESULTADO[p.tipo];
  const frase = p.tipo === 'ganada'
    ? `Ganamos esta licitación${p.monto ? ` · ${fmtMonto(p.monto)}` : ''}.`
    : p.tipo === 'perdida'
      ? 'Mercado Público publicó el resultado: se adjudicó a terceros.'
      : 'Ya se abrió y se pueden revisar las ofertas de la competencia.';
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">${esc(frase)}</p>
    ${cardLicitacion({ codigo: p.codigo, nombre: p.licitacionNombre, organismo: p.organismo, monto: p.tipo === 'ganada' ? p.monto : null })}`;
  return layoutEmail({
    titulo: t.titulo,
    cuerpo,
    cta: url ? { label: 'Ver la licitación', url } : undefined,
  });
}

/** Envía el aviso de ganada/perdida/apertura a UN destinatario. Devuelve true si se envió. */
export async function enviarAvisoResultadoLicitacion(p: ResultadoLicitacionEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — aviso de resultado omitido'); return false; }
  if (!p.to) return false;
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: `${TITULOS_RESULTADO[p.tipo].asunto}: ${p.licitacionNombre || p.codigo}`,
      html: plantillaResultadoLicitacion(p, process.env.NEXT_PUBLIC_APP_URL || ''),
    });
    return true;
  } catch (e) {
    console.error('[email] envío de aviso de resultado falló:', String(e));
    return false;
  }
}

// ── Módulo de Compras: proyecto ganado, entra a Compras (spec §3.2) ────────────────────────
// "Al declararse ganado, el sistema notifica a todos los intervinientes: el asistente comercial
// que lo trabajó, el EM y el jefe de ventas. Canal: en el sistema Y TAMBIÉN POR CORREO."
// La campana (historial_eventos) ya salía desde la Fase 1 — este es el otro canal que la spec
// exige y que faltaba. La notificación no bloquea a nadie: el asistente y el EM solo toman
// conocimiento, el único que ejecuta acción es el jefe de ventas, que asigna.
interface ComprasGanadoEmail {
  to: string; nombre?: string | null;
  codigo: string; licitacionNombre?: string | null; organismo?: string | null; monto?: number | null;
  urgente: boolean;                 // Cadena de Urgencia (§3.7): plazo de entrega < 3 días
  plazoEntrega?: string | null;     // el ofertado, tal como quedó en el resumen ejecutivo
  vencimientoAsignacion?: string | null;  // ganado + 3h hábiles (§3.3)
  negocioId: number;
}

function plantillaComprasGanado(p: ComprasGanadoEmail, appUrl: string): string {
  const url = appUrl ? `${appUrl.replace(/\/$/, '')}/negocios/${p.negocioId}` : '';
  const fila = (label: string, valor: string | null) => valor
    ? `<tr><td style="padding:3px 0;color:#6b7280;font-size:13px;width:150px;">${label}</td><td style="padding:3px 0;color:#111827;font-size:13px;font-weight:500;">${esc(valor)}</td></tr>`
    : '';
  const acento = p.urgente ? '#e11d48' : C_TEAL;
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      Ganamos este proyecto y ya entró al Módulo de Compras.${p.urgente
        ? ' <strong style="color:#e11d48;">Está en Cadena de Urgencia</strong>: el plazo de entrega comprometido es menor a 3 días, así que todas las tareas corren en paralelo y con prioridad máxima.'
        : ''}
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #e5e7eb;border-left:3px solid ${acento};border-radius:8px;">
      <tr><td style="padding:15px 18px;">
        <div style="color:${acento};font-size:11px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;">
          ${p.urgente ? 'Proyecto ganado · URGENTE' : 'Proyecto ganado'}
        </div>
        <div style="margin-top:4px;color:#0f172a;font-size:15px;font-weight:700;line-height:1.4;">${esc(p.licitacionNombre || p.codigo)}</div>
        <div style="margin-top:3px;color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(p.codigo)}</div>
        <table style="width:100%;border-collapse:collapse;margin-top:11px;">
          ${fila('Organismo', p.organismo || null)}
          ${fila('Precio de venta', fmtMonto(p.monto))}
          ${fila('Plazo de entrega', p.plazoEntrega || null)}
          ${fila('Asignar antes de', p.vencimientoAsignacion || null)}
        </table>
      </td></tr>
    </table>
    <p style="margin:16px 0 0;color:#6b7280;font-size:12.5px;line-height:1.55;">
      El jefe de ventas asigna al encargado de Compras dentro de 3 horas hábiles. Vencido ese plazo,
      el sistema lo asigna solo al encargado con menor carga.
    </p>`;
  return layoutEmail({
    titulo: p.urgente ? '🔴 Proyecto ganado — URGENTE' : '🛒 Proyecto ganado, entra a Compras',
    cuerpo,
    cta: url ? { label: 'Abrir el proyecto', url } : undefined,
  });
}

/** Aviso de proyecto ganado a UN destinatario del Módulo de Compras. Devuelve true si se envió. */
export async function enviarAvisoComprasGanado(p: ComprasGanadoEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — aviso de proyecto ganado (Compras) omitido'); return false; }
  if (!p.to) return false;
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(),
      to: p.to,
      subject: `${p.urgente ? '🔴 URGENTE — ' : '🛒 '}Proyecto ganado, entra a Compras: ${p.licitacionNombre || p.codigo}`,
      html: plantillaComprasGanado(p, process.env.NEXT_PUBLIC_APP_URL || ''),
    });
    return true;
  } catch (e) {
    console.error('[email] envío de aviso de proyecto ganado (Compras) falló:', String(e));
    return false;
  }
}


/**
 * FE DE ERRATA de pre-compra: los primeros avisos de pre-compra salieron con la plantilla de «Proyecto ganado».
 * Un solo correo por destinatario con TODAS sus licitaciones. Devuelve true si se envió.
 */
export async function enviarFeErrataPrecompra(p: {
  to: string; nombre?: string | null;
  licitaciones: Array<{ codigo: string; nombre: string | null; negocioId: number }>;
}): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — fe de errata de pre-compra omitida'); return false; }
  if (!p.to || p.licitaciones.length === 0) return false;
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  const filas = p.licitaciones.map(l => `
    <tr><td style="padding:9px 0;border-bottom:1px solid #eef2f7;">
      <div style="color:#0f172a;font-size:13.5px;font-weight:700;line-height:1.4;">${base ? `<a href="${base}/negocios/${l.negocioId}" style="color:#0f172a;text-decoration:none;">${esc(l.nombre || l.codigo)}</a>` : esc(l.nombre || l.codigo)}</div>
      <div style="color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(l.codigo)}</div>
    </td></tr>`).join('');
  const plural = p.licitaciones.length > 1;
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">
      <strong>Fe de errata.</strong> Hace un momento recibiste un aviso que decía «Proyecto ganado, entra a Compras» por ${plural ? 'estas licitaciones' : 'esta licitación'}. <strong>Ese aviso estaba equivocado: ${plural ? 'no están adjudicadas' : 'no está adjudicada'}.</strong>
    </p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      Lo que ocurre es que estrenamos un módulo nuevo, la <strong>pre-compra</strong>: cuando una licitación pasa a <strong>POSIBLE ADJUDICADA</strong>, se abre automáticamente en Compras para ir adelantando cotizaciones y costeo.
      No significa que se haya ganado: hasta que Mercado Público confirme la adjudicación no se emiten órdenes de compra. Si finalmente no se adjudica, la pre-compra se cierra sola.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;">
      <tr><td style="padding:12px 18px;">
        <div style="color:${C_ACCION};font-size:11px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;">Pre-compra · posible adjudicación</div>
        <table style="width:100%;border-collapse:collapse;margin-top:6px;">${filas}</table>
      </td></tr>
    </table>
    <p style="margin:16px 0 0;color:#6b7280;font-size:12.5px;line-height:1.55;">Disculpa la confusión. No tienes que hacer nada por ahora.</p>`;
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(), to: p.to,
      subject: `Fe de errata: ${plural ? 'tus licitaciones NO están adjudicadas' : 'tu licitación NO está adjudicada'} (pre-compra)`,
      html: layoutEmail({ titulo: 'Fe de errata: aún no hay adjudicación', cuerpo }),
    });
    return true;
  } catch (e) {
    console.error('[email] envío de fe de errata de pre-compra falló:', String(e));
    return false;
  }
}

/**
 * Aviso de PRE-COMPRA (POSIBLE ADJUDICADA), dos versiones según quién lo recibe:
 *  · 'asistente': «tu postulación tuvo movimiento: pasó a posible adjudicada» (quien la trabajó).
 *  · 'compras'  : «tienes una pre-compra de posible adjudicada» (admin, jefe de ventas y encargados de Compras).
 * Devuelve true si se envió.
 */
export async function enviarAvisoPrecompra(p: {
  to: string; nombre?: string | null; para: 'asistente' | 'compras';
  codigo: string; licitacionNombre?: string | null; organismo?: string | null; monto?: number | null;
  plazoEntrega?: string | null; adjudicacionEstimada?: string | null; negocioId: number;
}): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — aviso de pre-compra omitido'); return false; }
  if (!p.to) return false;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  const url = appUrl ? (p.para === 'compras' ? `${appUrl}/compras/${p.negocioId}` : `${appUrl}/negocios/${p.negocioId}`) : '';
  const fila = (label: string, valor: string | null) => valor
    ? `<tr><td style="padding:3px 0;color:#6b7280;font-size:13px;width:150px;">${label}</td><td style="padding:3px 0;color:#111827;font-size:13px;font-weight:500;">${esc(valor)}</td></tr>`
    : '';
  const intro = p.para === 'asistente'
    ? `Tu postulación tuvo movimiento: pasó a <strong>POSIBLE ADJUDICADA</strong>. Todavía <strong>no está adjudicada</strong>; Mercado Público aún debe confirmarlo.
       Para ir adelantando, se abrió su <strong>pre-compra</strong> en el Módulo de Compras.`
    : `Tienes una <strong>pre-compra</strong> de una licitación en <strong>POSIBLE ADJUDICADA</strong>. Todavía <strong>no está adjudicada</strong>: se puede ir adelantando cotizaciones y costeo,
       pero no emitir órdenes de compra hasta que Mercado Público confirme la adjudicación.`;
  const pie = p.para === 'asistente'
    ? 'No tienes que hacer nada: si se adjudica, pasa sola a Compras en firme; si no, la pre-compra se cierra sola.'
    : 'El jefe de ventas asigna al encargado dentro de 3 horas hábiles; vencido ese plazo, el sistema lo asigna solo al de menor carga. Si no se adjudica, la pre-compra se cierra sola.';
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">${intro}</p>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;">
      <tr><td style="padding:15px 18px;">
        <div style="color:${C_ACCION};font-size:11px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;">Pre-compra · posible adjudicación</div>
        <div style="margin-top:4px;color:#0f172a;font-size:15px;font-weight:700;line-height:1.4;">${esc(p.licitacionNombre || p.codigo)}</div>
        <div style="margin-top:3px;color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(p.codigo)}</div>
        <table style="width:100%;border-collapse:collapse;margin-top:11px;">
          ${fila('Organismo', p.organismo || null)}
          ${fila('Monto ofertado', fmtMonto(p.monto))}
          ${fila('Adjudicación estimada', p.adjudicacionEstimada || null)}
          ${fila('Plazo de entrega', p.plazoEntrega || null)}
        </table>
      </td></tr>
    </table>
    <p style="margin:16px 0 0;color:#6b7280;font-size:12.5px;line-height:1.55;">${pie}</p>`;
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(), to: p.to,
      subject: p.para === 'asistente'
        ? `Tu postulación pasó a POSIBLE ADJUDICADA: ${p.licitacionNombre || p.codigo}`
        : `Pre-compra de posible adjudicada (aún no adjudicada): ${p.licitacionNombre || p.codigo}`,
      html: layoutEmail({
        titulo: p.para === 'asistente' ? '📌 Tu postulación pasó a posible adjudicada' : '🛒 Tienes una pre-compra de posible adjudicada',
        cuerpo, cta: url ? { label: p.para === 'compras' ? 'Abrir la pre-compra' : 'Ver la licitación', url } : undefined,
      }),
    });
    return true;
  } catch (e) {
    console.error('[email] envío de aviso de pre-compra falló:', String(e));
    return false;
  }
}

export interface AvisoAprobacionComprasEmail {
  to: string; nombre?: string | null; resultado: 'APROBADA' | 'APROBADA_CON_CAMBIOS' | 'RECHAZADA' | 'CORREGIDA' | 'INCIDENCIA';
  /** Qué se decidió: «la compra», «el margen» o «el producto N». */
  que: string; decididoPor?: string | null; comentario?: string | null;
  codigo?: string | null; licitacionNombre?: string | null; negocioId: number;
  /** Para que el correo diga que es una prueba (aviso redirigido a quien actuó). */
  prueba?: boolean;
  /** Ruta interna a la que lleva el botón (por defecto, el paso de aprobación). */
  ruta?: string;
}

/** Aviso al encargado de Compras de la decisión del jefe de ventas (aprobó / aprobó con cambios / rechazó), con el motivo y el enlace
 *  directo al paso donde hay que corregir (/compras/<id>?fase=aprobacion). Devuelve true si se envió. */
export async function enviarAvisoAprobacionCompras(p: AvisoAprobacionComprasEmail): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — aviso de aprobación (Compras) omitido'); return false; }
  if (!p.to) return false;
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  const url = base ? `${base}${p.ruta || `/compras/${p.negocioId}?fase=aprobacion`}` : '';
  const [asunto, titulo, color, accion] = p.resultado === 'INCIDENCIA'
    ? [`⚠️ Incidencia ${p.que}`, '⚠️ Nueva incidencia', '#d97706', 'Se creó una tarea por cada incidencia en Compras. Revísalas y resuélvelas.']
    : p.resultado === 'APROBADA'
    ? [`✅ Aprobada ${p.que}`, '✅ Aprobada', '#059669', 'Ya puedes seguir con el siguiente paso del flujo de Compras.']
    : p.resultado === 'CORREGIDA'
      ? [`🔁 Corregido ${p.que}`, '🔁 Corregido: vuelve a revisar', '#d97706', 'El encargado dice que ya corrigió lo que pediste. Revisa el producto y apruébalo o recházalo de nuevo.']
    : p.resultado === 'APROBADA_CON_CAMBIOS'
      ? [`✏️ Aprobada con cambios ${p.que}`, '✏️ Aprobada con cambios', '#0891b2', 'Se aprobó y se sigue, pero hay que ajustar lo indicado abajo.']
      : [`⛔ Rechazada ${p.que}`, '⛔ Rechazada', '#e11d48', 'No se crean SKU ni órdenes de compra hasta corregir y volver a enviar a aprobación.'];
  const cuerpo = `
    <p style="margin:0 0 14px;color:#374151;font-size:14px;line-height:1.55;">Hola ${esc(p.nombre || '')}:</p>
    <p style="margin:0 0 16px;color:#374151;font-size:14px;line-height:1.55;">
      ${esc(p.decididoPor || (p.resultado === 'CORREGIDA' || p.resultado === 'INCIDENCIA' ? 'El encargado' : 'El jefe de ventas'))} ${p.resultado === 'CORREGIDA' ? 'marcó como corregido' : p.resultado === 'INCIDENCIA' ? 'levantó una incidencia' : 'resolvió'} ${esc(p.que)}${p.licitacionNombre ? ` del proyecto <strong>${esc(p.licitacionNombre)}</strong>` : ''}.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#ffffff;border:1px solid #e5e7eb;border-left:3px solid ${color};border-radius:8px;">
      <tr><td style="padding:15px 18px;">
        <div style="color:${color};font-size:11px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;">${esc(titulo)}</div>
        ${p.codigo ? `<div style="margin-top:3px;color:#94a3b8;font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;">${esc(p.codigo)}</div>` : ''}
        ${p.comentario ? `<div style="margin-top:10px;color:#0f172a;font-size:14px;line-height:1.5;"><strong>Mensaje:</strong> ${esc(p.comentario)}</div>` : ''}
      </td></tr>
    </table>
    <p style="margin:16px 0 0;color:#6b7280;font-size:12.5px;line-height:1.55;">${esc(accion)}${p.prueba ? ' · [PRUEBA: aviso enviado solo a quien hizo la acción]' : ''}</p>`;
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO,
      from: FROM(), to: p.to,
      subject: `${p.prueba ? '[PRUEBA] ' : ''}${asunto}${p.licitacionNombre ? `: ${p.licitacionNombre}` : ''}`,
      html: layoutEmail({ titulo, cuerpo, cta: url ? { label: p.resultado === 'APROBADA' ? 'Abrir Compras' : p.resultado === 'INCIDENCIA' ? 'Ver la incidencia' : p.resultado === 'CORREGIDA' ? 'Revisar el producto' : 'Ir a corregir', url } : undefined }),
    });
    return true;
  } catch (e) {
    console.error('[email] envío de aviso de aprobación (Compras) falló:', String(e));
    return false;
  }
}

// ─── OC al proveedor (para que emita la factura) ─────────────────────────────
// Correo de empresa a empresa, sin la marca LICITANK: el mensaje lo escribe quien envía y la OC va en PDF adjunto. Sale por la
// cuenta SMTP (no se puede firmar como otra casilla sin que Gmail lo bote), pero con el NOMBRE de quien envía, su correo en
// «Responder a» y en copia: el proveedor le responde a esa persona. Lanza con el motivo si no sale (la pantalla lo muestra).
export interface OcProveedorEmail {
  clienteId: number;   // de quién es el envío (multiempresa): hoy solo Grupo ICA tiene cuenta (la de .env)
  para: string[]; cc: string[]; asunto: string; mensaje: string;
  remitente: { nombre: string | null; email: string | null };
  pdf: { nombre: string; contenido: Buffer };
}
export async function enviarOcAlProveedor(p: OcProveedorEmail): Promise<void> {
  // Multiempresa (Etapa 2): va con la cuenta de correo propia de la empresa (Mi empresa → Integraciones). Sin cuenta propia, solo
  // Grupo ICA usa la de .env; a otra empresa no se le manda nada a nombre de ICA.
  const propia = await correoDeCliente(p.clienteId);
  if (!propia && p.clienteId !== CLIENTE_ICA) throw new Error('Tu empresa todavía no tiene configurado el correo de envío. Configúralo en Mi empresa → Integraciones.');
  const t = propia?.t ?? transporter();
  if (!t) throw new Error('El correo de la plataforma no está configurado (SMTP). Avísale al administrador.');
  const cuenta = propia?.cuenta.user ?? (process.env.SMTP_USER || '');
  const remitentePorDefecto = propia?.cuenta.from || FROM();
  const nombre = (p.remitente.nombre || '').replace(/["<>\r\n]/g, '').trim();
  const html = `<div style="font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#111827;">${
    esc(p.mensaje).replace(/\r?\n/g, '<br>')}</div>`;
  await t.sendMail({
    from: nombre ? `"${nombre}" <${cuenta}>` : remitentePorDefecto,
    replyTo: p.remitente.email || undefined,
    to: p.para, cc: p.cc.length ? p.cc : undefined,
    subject: p.asunto, text: p.mensaje, html,
    attachments: [{ filename: p.pdf.nombre, content: p.pdf.contenido, contentType: 'application/pdf' }],
  });
}

// ─── Soporte técnico (tickets) ───────────────────────────────────────────────
// Un solo correo para los dos sentidos: aviso al equipo de LICITANK cuando entra un ticket o responde un cliente, y respuesta al cliente.
export async function enviarCorreoSoporte(p: { to: string | string[]; asunto: string; titulo: string; texto: string; url?: string; ctaLabel?: string }): Promise<boolean> {
  const t = transporter();
  if (!t) { console.warn('[email] SMTP no configurado — correo de soporte omitido'); return false; }
  const cuerpo = `<div style="margin:0;color:#374151;font-size:14px;line-height:1.6;white-space:pre-wrap;">${esc(p.texto)}</div>`;
  try {
    await t.sendMail({
      attachments: ADJUNTO_LOGO, from: FROM(), to: p.to, subject: p.asunto,
      html: layoutEmail({ titulo: esc(p.titulo), cuerpo, cta: p.url ? { label: p.ctaLabel || 'Abrir el ticket', url: p.url } : undefined }),
    });
    return true;
  } catch (e) {
    console.error('[email] envío SMTP (soporte) falló:', String(e));
    return false;
  }
}
