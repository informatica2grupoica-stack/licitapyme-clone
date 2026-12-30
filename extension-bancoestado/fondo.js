// Envía a Licitank usando la sesión de Licitank ya abierta en este Chrome. Únicos destinos posibles (manifest): licitank.cl y www.licitank.cl.
// La sesión es de la dirección exacta donde se inició, así que se prueba una y, si no te reconoce, la otra.
const RUTA = '/api/compras/banco/bancoestado';
const DIRECCIONES = ['https://licitank.cl', 'https://www.licitank.cl'];
let buena = null;
const nombre = base => base.replace('https://', '');

const llamar = async (cuerpo, ruta = RUTA, metodo = cuerpo ? 'POST' : 'GET') => {
  const orden = buena ? [buena, ...DIRECCIONES.filter(d => d !== buena)] : DIRECCIONES;
  const intentos = [];
  for (const base of orden) {
    try {
      const r = await fetch(base + ruta, { method: metodo, cache: 'no-store', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-licitank-extension': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
      // Sin sesión en esa dirección: 401 o un redirect a la página de bienvenida/login.
      if (r.status === 401 || r.redirected) { intentos.push(`${nombre(base)}: sin sesión`); continue; }
      buena = base;
      return { status: r.status, ok: r.ok, d: await r.json().catch(() => ({})), intentos };
    } catch { intentos.push(`${nombre(base)}: sin conexión`); }
  }
  return { status: intentos.every(i => i.endsWith('sin conexión')) ? 0 : 401, ok: false, d: {}, intentos };
};

// Para la revisión del computador: prueba cada dirección por separado y dice qué pasó en cada una.
const sondear = () => Promise.all(DIRECCIONES.map(async base => {
  try {
    const r = await fetch(base + RUTA, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-licitank-extension': '1' }, body: '{}' });
    if (r.status === 400) return { direccion: nombre(base), estado: 400, ok: true, texto: 'te reconoce' };
    if (r.status === 401 || r.redirected) return { direccion: nombre(base), estado: 401, ok: false, texto: 'sin sesión' };
    if (r.status === 403) return { direccion: nombre(base), estado: 403, ok: false, texto: 'sesión sin permiso de Compras' };
    return { direccion: nombre(base), estado: r.status, ok: false, texto: `error ${r.status}` };
  } catch { return { direccion: nombre(base), estado: 0, ok: false, texto: 'sin conexión' }; }
}));

// Avisa a Licitank por qué falló. Funciona aunque no haya sesión (ruta pública con topes); si hay sesión, queda con su empresa.
const avisar = async aviso => {
  for (const base of buena ? [buena, ...DIRECCIONES.filter(d => d !== buena)] : DIRECCIONES) {
    try {
      const r = await fetch(base + RUTA + '/aviso', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-licitank-extension': '1' }, body: JSON.stringify(aviso) });
      if (r.ok) return true;
    } catch { /* se prueba la otra dirección */ }
  }
  return false;
};

// Lo que le falta a este Chrome para funcionar: permisos sobre los sitios + qué responde cada dirección de Licitank.
const diagnosticar = async () => {
  const faltan = [];
  for (const o of ['https://appempresas.bancoestado.cl/*', ...DIRECCIONES.map(d => d + '/*')])
    if (!await chrome.permissions.contains({ origins: [o] }).catch(() => true)) faltan.push(o.replace('/*', '').replace('https://', ''));
  return { faltan, sondeo: await sondear() };
};

// «Llenar en Security»: Licitank dice qué pago y la extensión abre el banco. El pedido vale 15 minutos (alcanza para ingresar) y se usa una vez.
const pedidoSecurity = async tomar => {
  const { security } = await chrome.storage.session.get('security');
  if (tomar) await chrome.storage.session.remove('security');
  return { id: security && Date.now() < security.hasta ? security.id : null };
};
const abrirSecurity = async id => {
  await chrome.storage.session.set({ security: { id, hasta: Date.now() + 15 * 60_000 } });
  const [abierta] = await chrome.tabs.query({ url: 'https://www.bancosecurity.cl/empresas/login/aceptado*' });
  if (!abierta) return chrome.tabs.create({ url: 'https://www.bancosecurity.cl/empresas/ingreso-clientes/' });
  await chrome.tabs.update(abierta.id, { active: true });
  await chrome.windows.update(abierta.windowId, { focused: true });
  await chrome.tabs.sendMessage(abierta.id, { irSecurity: true }).catch(() => {});   // abierta desde antes de instalar: la persona entra al formulario y ahí se llena
};

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  if (Number.isInteger(mensaje?.abrirSecurity)) {
    if (DIRECCIONES.includes(remitente.origin)) abrirSecurity(mensaje.abrirSecurity);
    return false;
  }
  if (mensaje?.pendienteSecurity || mensaje?.tomarSecurity) { pedidoSecurity(!!mensaje.tomarSecurity).then(responder); return true; }
  if (mensaje?.avisar && remitente.tab) { avisar(mensaje.avisar).then(ok => responder({ ok })); return true; }
  if (mensaje?.diagnosticar) { diagnosticar().then(responder); return true; }
  if (mensaje?.sondear) { sondear().then(responder); return true; }
  if (!remitente.tab) return false;
  // Pagos por subir (solo lectura). 403/404 = ese usuario no sube pagos o Licitank todavía no los ofrece: el cuadro no los muestra.
  if (mensaje?.porSubir) {
    const security = mensaje.porSubir === 'security';
    llamar(null, RUTA + '/por-subir' + (security ? '?banco=security' : '')).then(r => responder(
      // Un Licitank sin actualizar no conoce «banco» y devolvería los de BancoEstado: no se muestran en Security.
      security && r.ok && r.d.banco !== 'security' ? { ok: false, error: 'Licitank todavía no está actualizado para Security.' } : r.ok && r.d.success ? { ok: true, pagos: r.d.pagos, esperando: r.d.esperando ?? 0, direccion: buena } : { ok: false, estado: r.status, error: r.status === 401 ? 'Inicia sesión en Licitank en este Chrome para ver los pagos por subir.' : r.status === 0 ? 'No pude conectar con Licitank.' : r.d.error || `Licitank respondió con error ${r.status}.` }));
    return true;
  }
  // «Ya quedó en el banco»: la persona lo confirma y Licitank lo pasa a «En el banco». 405 = Licitank sin actualizar.
  if (Number.isInteger(mensaje?.marcarSubido)) {
    llamar({ id: mensaje.marcarSubido, banco: mensaje.banco }, RUTA + '/por-subir').then(r => responder(r.ok && r.d.success ? { ok: true } : { ok: false,
      error: r.status === 401 ? 'Inicia sesión en Licitank en este Chrome.' : r.status === 0 ? 'No pude conectar con Licitank.' : r.status === 405 ? 'Licitank todavía no está actualizado: márcalo en Pagos por hacer.' : r.d.error || `Licitank respondió con error ${r.status}.` }));
    return true;
  }
  // Antes de «Llenar»: el pago queda a nombre de esta persona, para que nadie más lo cargue. «soltar» = no se alcanzó a llenar.
  if (Number.isInteger(mensaje?.tomar) || Number.isInteger(mensaje?.soltar)) {
    const { tomar, soltar, banco, i, monto } = mensaje;
    llamar({ id: tomar ?? soltar, banco, i, monto, ...(tomar ? {} : { soltar: true }) }, RUTA + '/por-subir', 'PUT').then(r => responder(r.ok && r.d.success ? { ok: true, hora: r.d.hora } : { ok: false,
      error: r.status === 401 ? 'No se llenó: inicia sesión en Licitank en este Chrome.' : r.status === 0 ? 'No se llenó: no pude conectar con Licitank para comprobar que nadie más lo esté cargando.' : r.status === 405 ? 'No se llenó: Licitank todavía no está actualizado.' : r.d.error || `No se llenó: Licitank respondió con error ${r.status}.` }));
    return true;
  }
  const cuerpo = mensaje?.probar ? {} : { transferencias: mensaje?.transferencias ?? [], compras: mensaje?.compras ?? [], ...(Array.isArray(mensaje?.pendientes) ? { pendientes: mensaje.pendientes } : {}) };
  llamar(cuerpo)
    .then(r => {
      const d = r.d;
      const detalle = r.intentos?.length ? ` (${r.intentos.join(' · ')})` : '';
      const sinSesion = `Abre Licitank en este Chrome, inicia sesión y vuelve a intentar.${detalle} Si sigue igual, toca el ícono de la extensión en la barra de Chrome: te dice qué falla.`;
      if (r.status === 0) return responder({ ok: false, error: `No pude conectar con Licitank${detalle}. Revisa tu internet.` });
      // Prueba de sesión: con el cuerpo vacío, un 400 significa «te reconozco y no llegó nada».
      if (mensaje?.probar) responder(r.status === 400 ? { ok: true } : { ok: false, error: r.status === 401 ? sinSesion : d.error || `Licitank respondió con error ${r.status}.` });
      else responder(r.ok && d.success ? { ok: true, recibidas: d.recibidas, nuevas: d.nuevas, subidos: d.subidos ?? 0, cerrados: d.cerrados ?? 0 } : { ok: false, error: d.error || `Licitank respondió con error ${r.status}.` });
    })
    .catch(() => responder({ ok: false, error: 'No pude conectar con Licitank. Revisa tu internet y vuelve a intentar.' }));
  return true;
});

// ---------- Acceso a los sitios ----------
// Al instalar (y siempre que cambie un permiso) se revisa que Chrome le dé acceso al banco y a Licitank. Si falta algo, el ícono
// muestra una «!» roja y, al instalar, se abre la ventana de revisión con el botón «Dar acceso» (pedir un permiso exige un clic de la persona).
const ORIGENES = ['https://appempresas.bancoestado.cl/*', ...DIRECCIONES.map(d => d + '/*')];
const revisarAcceso = async () => {
  const ok = (await Promise.all(ORIGENES.map(o => chrome.permissions.contains({ origins: [o] }).catch(() => true)))).every(Boolean);
  chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
  chrome.action.setBadgeText({ text: ok ? '' : '!' });
  return ok;
};
chrome.runtime.onInstalled.addListener(async detalle => {
  const ok = await revisarAcceso();
  if (detalle.reason === 'install' || !ok) chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?bienvenida=1') });
});
chrome.runtime.onStartup.addListener(revisarAcceso);
chrome.permissions.onAdded.addListener(revisarAcceso);
chrome.permissions.onRemoved.addListener(revisarAcceso);
