// Revisión del computador: comprueba lo que la extensión necesita y dice en palabras simples qué falla y cómo arreglarlo.
// Solo lee el estado de Chrome y consulta a Licitank; no toca el banco.
const BANCO = 'https://appempresas.bancoestado.cl/*';
const LICITANK = ['https://licitank.cl/*', 'https://www.licitank.cl/*'];
const SIMBOLO = { ok: '✓', mal: '✗', aviso: '!' };

const el = (etiqueta, clase, texto) => { const n = document.createElement(etiqueta); if (clase) n.className = clase; if (texto != null) n.textContent = texto; return n; };
let informe = [];

const revisar = async () => {
  const lista = document.getElementById('lista');
  lista.replaceChildren(el('li', null, 'Revisando…'));
  const filas = [];
  const poner = (estado, titulo, detalle, boton) => filas.push({ estado, titulo, detalle, boton });

  const version = chrome.runtime.getManifest().version;
  document.getElementById('version').textContent = `v${version}`;
  const chromeV = navigator.userAgent.match(/Chrome\/(\d+)/)?.[1];
  poner('ok', `Extensión v${version}${chromeV ? ` · Chrome ${chromeV}` : ''}`, 'Si otra computadora tiene un número distinto, esa carpeta está desactualizada: reemplázala por la última.');

  if (chrome.extension.inIncognitoContext)
    poner('mal', 'Estás en una ventana de incógnito', 'Aquí la extensión no funciona. Abre una ventana normal de Chrome para el banco y para Licitank.');

  // Permisos sobre los sitios (Chrome deja a la persona quitarlos con «Acceso a los sitios: Al hacer clic»).
  const faltan = [];
  for (const origen of [BANCO, ...LICITANK]) if (!await chrome.permissions.contains({ origins: [origen] })) faltan.push(origen.replace('/*', '').replace('https://', ''));
  if (faltan.length) poner('mal', `Chrome no le da acceso a: ${faltan.join(', ')}`,
    'Aprieta «Dar acceso». Si no se puede: chrome://extensions → Detalles de esta extensión → «Acceso a los sitios» → «En todos los sitios».',
    ['Dar acceso', async () => { await chrome.permissions.request({ origins: [BANCO, ...LICITANK] }).catch(() => {}); revisar(); }]);
  else poner('ok', 'Tiene acceso al banco y a Licitank', '');

  // Sesión de Licitank en este Chrome, en cada dirección.
  const s = await chrome.runtime.sendMessage({ sondear: true }).catch(() => null);
  if (!s) poner('mal', 'No pude consultar a Licitank', 'Recarga la extensión en chrome://extensions (flecha circular) y vuelve a abrir esta ventana.');
  else {
    const detalle = s.map(x => `${x.direccion}: ${x.texto}`).join(' · ');
    if (s.some(x => x.ok)) poner('ok', 'Licitank te reconoce en este Chrome', detalle);
    else if (s.some(x => x.estado === 403)) poner('mal', 'Tu usuario de Licitank no tiene permiso de Compras', `${detalle}. Pide a un administrador que te dé el permiso «Compras administración».`);
    else if (s.every(x => x.estado === 0)) poner('mal', 'Este computador no llega a Licitank', `${detalle}. Revisa el internet, o si un antivirus o proxy bloquea licitank.cl.`);
    else poner('mal', 'Licitank no te reconoce en este Chrome', `${detalle}. Abre https://licitank.cl en este mismo Chrome (mismo perfil, ventana normal) e inicia sesión.`);
  }

  // El banco abierto y la extensión activa en esa pestaña.
  const pestanas = await chrome.tabs.query({ url: 'https://appempresas.bancoestado.cl/apps/*' }).catch(() => []);
  if (!pestanas.length) poner('aviso', 'No hay una pantalla del banco abierta', 'Entra a BancoEstado Empresas con tu clave y vuelve a abrir esta ventana. (Esta revisión no necesita el banco, pero el recorrido sí.)');
  else {
    const vivas = (await Promise.all(pestanas.map(t => chrome.tabs.sendMessage(t.id, { ping: true }).catch(() => null)))).filter(Boolean);
    if (vivas.length) poner('ok', 'La extensión está activa en la pestaña del banco', vivas[0].enInicio ? 'Estás en el inicio: ya puede buscar pagos.' : 'Para buscar pagos, ve al «Inicio» del banco.');
    else poner('mal', 'El banco está abierto, pero la extensión no está activa en esa pestaña', 'Recarga esa pestaña del banco (F5) y entra de nuevo. Si no cambia, revisa el «Acceso a los sitios» en chrome://extensions.');
  }

  informe = filas.map(f => `${SIMBOLO[f.estado]} ${f.titulo}${f.detalle ? ` — ${f.detalle}` : ''}`);
  lista.replaceChildren(...filas.map(f => {
    const li = el('li', f.estado), cuerpo = el('div');
    cuerpo.append(el('div', null, f.titulo));
    if (f.detalle) cuerpo.append(el('div', 'det', f.detalle));
    if (f.boton) { const b = el('button', null, f.boton[0]); b.type = 'button'; b.onclick = f.boton[1]; cuerpo.append(b); }
    li.append(el('span', 'marca', SIMBOLO[f.estado]), cuerpo);
    return li;
  }));
};

if (new URLSearchParams(location.search).has('bienvenida')) {
  document.body.classList.add('pestana');
  document.getElementById('bienvenida').hidden = false;
}
document.getElementById('otra').onclick = revisar;
document.getElementById('copiar').onclick = async e => {
  await navigator.clipboard.writeText(`Licitank – informe del computador\n${informe.join('\n')}`).catch(() => {});
  e.target.textContent = 'Copiado';
  setTimeout(() => { e.target.textContent = 'Copiar informe'; }, 1500);
};
revisar();
