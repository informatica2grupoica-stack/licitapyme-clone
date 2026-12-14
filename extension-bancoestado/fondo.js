// Envía a Licitank usando la sesión de Licitank ya abierta en este Chrome. Único destino posible (manifest): licitank.cl.
const DESTINO = 'https://licitank.cl/api/compras/banco/bancoestado';

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  if (!remitente.tab || !Array.isArray(mensaje?.transferencias)) return false;
  fetch(DESTINO, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-licitank-extension': '1' }, body: JSON.stringify({ transferencias: mensaje.transferencias }) })
    .then(async r => {
      const d = await r.json().catch(() => ({}));
      responder(r.ok && d.success ? { ok: true, recibidas: d.recibidas, nuevas: d.nuevas }
        : { ok: false, error: d.error || `Licitank respondió con error ${r.status}.` });
    })
    .catch(() => responder({ ok: false, error: 'No pude conectar con Licitank. Revisa tu internet y vuelve a enviar.' }));
  return true;
});
