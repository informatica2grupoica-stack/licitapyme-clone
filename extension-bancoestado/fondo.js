// Envía a Licitank usando la sesión de Licitank ya abierta en este Chrome. Únicos destinos posibles (manifest): licitank.cl y www.licitank.cl.
// La sesión es de la dirección exacta donde se inició, así que se prueba una y, si no te reconoce, la otra.
const RUTA = '/api/compras/banco/bancoestado';
const DIRECCIONES = ['https://licitank.cl', 'https://www.licitank.cl'];
let buena = null;

const llamar = async (cuerpo) => {
  const orden = buena ? [buena, ...DIRECCIONES.filter(d => d !== buena)] : DIRECCIONES;
  let ultima = null;
  for (const base of orden) {
    try {
      const r = await fetch(base + RUTA, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-licitank-extension': '1' }, body: JSON.stringify(cuerpo) });
      // Sin sesión en esa dirección: 401 o un redirect a la página de bienvenida/login.
      if (r.status === 401 || r.redirected) { ultima = { status: 401, d: {} }; continue; }
      buena = base;
      return { status: r.status, ok: r.ok, d: await r.json().catch(() => ({})) };
    } catch { ultima = null; }
  }
  if (ultima) return ultima;
  throw new Error('sin conexión');
};

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  if (!remitente.tab) return false;
  const cuerpo = mensaje?.probar ? {} : { transferencias: mensaje?.transferencias ?? [], compras: mensaje?.compras ?? [] };
  llamar(cuerpo)
    .then(r => {
      const d = r.d;
      const sinSesion = 'Abre Licitank en este Chrome, inicia sesión y vuelve a intentar.';
      // Prueba de sesión: con el cuerpo vacío, un 400 significa «te reconozco y no llegó nada».
      if (mensaje?.probar) responder(r.status === 400 ? { ok: true } : { ok: false, error: r.status === 401 ? sinSesion : d.error || `Licitank respondió con error ${r.status}.` });
      else responder(r.ok && d.success ? { ok: true, recibidas: d.recibidas, nuevas: d.nuevas } : { ok: false, error: d.error || `Licitank respondió con error ${r.status}.` });
    })
    .catch(() => responder({ ok: false, error: 'No pude conectar con Licitank. Revisa tu internet y vuelve a intentar.' }));
  return true;
});
