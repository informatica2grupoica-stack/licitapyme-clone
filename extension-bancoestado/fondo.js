// Envía a Licitank usando la sesión de Licitank ya abierta en este Chrome. Único destino posible (manifest): licitank.cl.
const DESTINO = 'https://licitank.cl/api/compras/banco/bancoestado';

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  if (!remitente.tab) return false;
  const cuerpo = mensaje?.probar ? {} : { transferencias: mensaje?.transferencias ?? [], compras: mensaje?.compras ?? [] };
  fetch(DESTINO, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-licitank-extension': '1' }, body: JSON.stringify(cuerpo) })
    .then(async r => {
      const d = await r.json().catch(() => ({}));
      const sinSesion = 'Abre Licitank en este Chrome, inicia sesión y vuelve a intentar.';
      // Prueba de sesión: con el cuerpo vacío, un 400 significa «te reconozco y no llegó nada».
      if (mensaje?.probar) responder(r.status === 400 ? { ok: true } : { ok: false, error: r.status === 401 ? sinSesion : d.error || `Licitank respondió con error ${r.status}.` });
      else responder(r.ok && d.success ? { ok: true, recibidas: d.recibidas, nuevas: d.nuevas } : { ok: false, error: d.error || `Licitank respondió con error ${r.status}.` });
    })
    .catch(() => responder({ ok: false, error: 'No pude conectar con Licitank. Revisa tu internet y vuelve a intentar.' }));
  return true;
});
