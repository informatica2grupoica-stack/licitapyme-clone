// Extensión de Licitank (docs/memoria/bancos.md, 2026-12-14). Corre dentro de las pantallas del banco ya ingresado
// (/apps/*, nunca en la de ingreso): copia lo que el banco le responde a su propia página (no hace consultas aparte)
// y se lo entrega al recorrido (recorrido.js) de la ventana principal del mismo sitio.
(() => {
  const leerTransferencias = d => {
    const filas = d?.payload?.transferencias;
    if (!Array.isArray(filas)) return null;
    return filas.map(x => ({
      numero: String(x.numeroOperacion ?? ''),
      fecha: String(x.fechaAccion ?? '').slice(0, 10),
      monto: Math.round(Number(x.monto) || 0),
      nombre: String(x.nombreDestino ?? '').trim(),
      rut: `${x.rutDestino ?? ''}${x.dvDestino ?? ''}`.replace(/^0+/, ''),
      banco: String(x.nombreBancoDestino ?? '').trim(),
      cuenta: String(x.numCuentaDestino ?? '').trim(),
      tipoCuenta: String(x.tipoCuentaDestino ?? '').trim(),
      concepto: String(x.etiqueta || x.mensaje || '').trim(),
    }));
  };

  // «En Autorización»: lo cargado que espera aprobación. La misma dirección entrega antes las opciones del buscador (no es lista): esa se ignora.
  const leerPendientes = d => {
    const filas = d?.payload;
    if (!Array.isArray(filas)) return undefined;
    return filas.map(x => ({
      numero: String(x.idSvxNumerico ?? ''),
      monto: Math.round(Number(x.monto) || 0),
      nombre: String(x.nombreDestino ?? '').trim(),
      rut: `${x.rutDestino ?? ''}${x.dvDestino ?? ''}`.replace(/^0+/, ''),
      cuenta: String(x.numCuentaDestino ?? '').trim(),
      concepto: String(x.etiqueta || x.mensaje || '').trim(),
    }));
  };

  // Cartola en línea e histórica: se busca la lista de movimientos (descripción + fecha) dentro de la respuesta.
  const lista = (v, nivel = 0) => {
    if (!v || typeof v !== 'object' || nivel > 4) return null;
    if (Array.isArray(v)) return v.length && v[0] && ('descripcion' in v[0] || 'glosaDoc' in v[0]) && 'fecha' in v[0] ? v : null;
    for (const x of Object.values(v)) { const r = lista(x, nivel + 1); if (r) return r; }
    return null;
  };
  // La cartola histórica trae «09/11» sin año: es este año, salvo que quede en el futuro.
  const fecha = v => {
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    m = /^(\d{2})[/-](\d{2})(?:[/-](\d{4}))?/.exec(v);
    if (!m) return '';
    const hoy = new Date(), dia = Number(m[1]), mes = Number(m[2]) - 1;
    const anio = m[3] ?? (new Date(hoy.getFullYear(), mes, dia) > hoy ? hoy.getFullYear() - 1 : hoy.getFullYear());
    return `${m[1]}/${m[2]}/${anio}`;
  };
  const leerCartola = d => {
    const filas = lista(d);
    if (!filas) return null;
    return filas.map(x => ({
      // Histórica: documento / descripcion / «09/11». En línea: numDoc / glosaDoc / fechaFront.
      numero: String(x.documento ?? x.numDoc ?? '').trim().replace(/^0+(?=\d)/, ''),
      fecha: fecha(String(x.fechaFront ?? x.fecha ?? '')),
      monto: Math.round(Number(x.cargo_number ?? String(x.cargo ?? '').replace(/[^\d]/g, '')) || 0),
      descripcion: String(x.descripcion ?? x.glosaDoc ?? '').replace(/\s+/g, ' ').trim(),
    })).filter(x => x.monto > 0 && /^COMPRA /i.test(x.descripcion));
  };

  const RUTAS = [
    [/\/consultas\/enviadas/, 'transferencias', leerTransferencias],
    [/\/consultas\/pendientes/, 'pendientes', leerPendientes],
    [/cartolas-linea.*\/cartola(\?|$)/, 'linea', leerCartola],
    [/\/detalle-cartola(\?|$)/, 'cartola', leerCartola],
  ];
  const rutaDe = url => RUTAS.find(([r]) => r.test(url));

  const alResponder = (url, texto) => {
    const ruta = rutaDe(url);
    if (!ruta) return;
    let filas = null;
    try { filas = ruta[2](JSON.parse(texto)); } catch { /* respuesta que no se entiende: se avisa con filas = null */ }
    if (filas === undefined) return;
    let destino = window;
    try { if (window.top.location.origin === location.origin) destino = window.top; } catch { /* otro origen: se queda en el marco */ }
    destino.postMessage({ licitank: 'banco', tipo: ruta[1], filas }, location.origin);
  };

  const { open, send } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (metodo, url, ...resto) { this.__url = url; return open.call(this, metodo, url, ...resto); };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      if (!this.responseType || this.responseType === 'text') alResponder(String(this.__url), this.responseText);
      else if (this.responseType === 'json') alResponder(String(this.__url), JSON.stringify(this.response));
    });
    return send.apply(this, args);
  };
  const pedir = window.fetch;
  window.fetch = async function (entrada, opciones) {
    const r = await pedir.call(this, entrada, opciones);
    const url = String(entrada?.url ?? entrada);
    if (rutaDe(url)) r.clone().text().then(t => alResponder(url, t)).catch(() => {});
    return r;
  };
})();
