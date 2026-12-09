// Fondo de la extensión: habla con LICITANK (con la sesión de la persona) y descarga los archivos a subir.
// La Clave Única de Mercado Público NUNCA pasa por aquí; la sesión de LICITANK se usa tal cual está abierta en el navegador.
const BASE_POR_DEFECTO = 'https://licitank.cl';

async function baseLicitank() {
  const { base } = await chrome.storage.local.get('base');
  const b = String(base || BASE_POR_DEFECTO).replace(/\/+$/, '');
  if (!/^https:\/\/([a-z0-9-]+\.)*licitank\.cl$/i.test(b)) throw new Error('La dirección de LICITANK no es válida.');
  return b;
}

async function traerPaquete(codigo) {
  const r = await fetch(`${await baseLicitank()}/api/postulacion/${encodeURIComponent(codigo)}/paquete`, { credentials: 'include', cache: 'no-store' });
  if (r.status === 401) throw new Error('No hay sesión abierta en LICITANK: entra a LICITANK en otra pestaña y vuelve a intentar.');
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.paquete) throw new Error(j.error || `LICITANK respondió ${r.status}.`);
  return j.paquete;
}

async function traerArchivo(url) {
  // Solo archivos del almacenamiento de LICITANK.
  if (!/^https:\/\/[a-z0-9-]+\.r2\.dev\//i.test(url)) throw new Error('Dirección de archivo no permitida.');
  const r = await fetch(url);
  if (!r.ok) throw new Error(`No se pudo descargar el archivo (${r.status}).`);
  const buf = new Uint8Array(await r.arrayBuffer());
  let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { base64: btoa(s), tipo: r.headers.get('content-type') || 'application/octet-stream' };
}

chrome.runtime.onMessage.addListener((msg, _sender, responder) => {
  (async () => {
    try {
      if (msg?.tipo === 'paquete') return responder({ ok: true, paquete: await traerPaquete(String(msg.codigo || '')) });
      if (msg?.tipo === 'archivo') return responder({ ok: true, ...(await traerArchivo(String(msg.url || ''))) });
      if (msg?.tipo === 'base') { if (msg.base) await chrome.storage.local.set({ base: String(msg.base) }); return responder({ ok: true, base: await baseLicitank() }); }
      responder({ ok: false, error: 'Mensaje desconocido.' });
    } catch (e) { responder({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
  })();
  return true; // respuesta asíncrona
});
