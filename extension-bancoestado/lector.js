// Extensión de Licitank (docs/memoria/bancos.md, 2026-12-14). Solo corre en la pantalla «Consulta de transferencias» de
// BancoEstado Empresas, después de que la persona entró. No ve el ingreso ni la clave, no entra sola ni consulta en segundo
// plano: muestra lo que el banco respondió y, solo si la persona aprieta «Enviar a Licitank», lo manda (puente.js → fondo.js).
(() => {
  const RUTA = '/consultas/enviadas';
  const ID = 'licitank-transferencias';
  const peso = n => '$' + Number(n).toLocaleString('es-CL');

  const leer = texto => {
    const filas = JSON.parse(texto)?.payload?.transferencias;
    if (!Array.isArray(filas)) return null;
    return filas.map(x => ({
      numero: String(x.numeroOperacion ?? ''),
      fecha: String(x.fechaAccion ?? '').slice(0, 10),
      monto: Math.round(Number(x.monto) || 0),
      nombre: String(x.nombreDestino ?? '').trim(),
      rut: `${x.rutDestino ?? ''}${x.dvDestino ?? ''}`.replace(/^0+/, ''),
      banco: String(x.nombreBancoDestino ?? '').trim(),
      concepto: String(x.etiqueta || x.mensaje || '').trim(),
    }));
  };

  // La consulta vive en un marco más alto que la pantalla: el panel se pone en la ventana principal (mismo sitio del banco)
  // para que quede siempre abajo a la derecha.
  let doc = document;
  try { if (window.top.document.body) doc = window.top.document; } catch { /* otro origen: se queda en el marco */ }

  const el = (etiqueta, clase, texto) => {
    const n = doc.createElement(etiqueta);
    if (clase) n.className = clase;
    if (texto != null) n.textContent = texto;
    return n;
  };

  // Ícono de LICITANK (app/icon.svg), dibujado aquí para no pedir archivos a ningún servidor.
  const logo = tam => {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('width', tam);
    svg.setAttribute('height', tam);
    svg.setAttribute('aria-hidden', 'true');
    for (const [lado, x, y, radio, color] of [[64, 18, 18, 20, '#3AD5B4'], [28, 36, 30, 3, '#ffffff']]) {
      const r = doc.createElementNS(NS, 'rect');
      for (const [k, v] of Object.entries({ x, y, width: lado, height: lado, rx: radio, fill: color, transform: `rotate(45 50 ${y + lado / 2})` })) r.setAttribute(k, v);
      svg.append(r);
    }
    return svg;
  };

  const CSS = `
    :host { all: initial }
    * { box-sizing: border-box; font-family: Roboto, "Segoe UI", system-ui, sans-serif; margin: 0 }
    .caja { position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; display: flex; flex-direction: column; align-items: flex-end; gap: 10px }
    button { cursor: pointer; border: 0 }
    button:focus-visible { outline: 2px solid #0f766e; outline-offset: 2px }
    .boton { display: flex; align-items: center; gap: 10px; padding: 10px 18px 10px 12px; border-radius: 999px; background: #0b1f26; color: #fff; font-size: 14px; font-weight: 500; box-shadow: 0 8px 24px rgba(2,20,27,.28) }
    .boton:hover { background: #12323c }
    .tarjeta { width: 360px; background: #fff; color: #0f172a; border: 1px solid #e2e8f0; border-radius: 14px; box-shadow: 0 16px 40px rgba(2,20,27,.18); overflow: hidden }
    .tarjeta[hidden] { display: none }
    header { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid #e2e8f0 }
    .marca { font-size: 14px; font-weight: 600; letter-spacing: .06em }
    .sub { font-size: 11px; color: #475569 }
    .cerrar { margin-left: auto; width: 28px; height: 28px; border-radius: 8px; background: transparent; color: #475569; font-size: 18px; line-height: 1 }
    .cerrar:hover { background: #f1f5f9 }
    .cuerpo { padding: 12px 14px; max-height: 340px; overflow: auto; font-size: 12px }
    .numero { font-size: 26px; font-weight: 600; font-variant-numeric: tabular-nums }
    .gris { color: #475569 }
    .fila { display: flex; gap: 12px; justify-content: space-between; padding: 8px 0; border-top: 1px solid #e2e8f0 }
    .fila b { font-weight: 500; display: block }
    .monto { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap }
    .enviar { display: block; width: calc(100% - 28px); margin: 10px 14px; padding: 9px; border-radius: 8px; background: #0f766e; color: #fff; font-size: 13px; font-weight: 500 }
    .enviar:disabled { opacity: .6; cursor: default }
    .enviar[hidden] { display: none }
    .nota { padding: 8px 14px; border-top: 1px solid #e2e8f0; font-size: 11px; color: #475569 }`;

  let tarjeta, cuerpo, enviar, leidas = [];
  const abrir = () => { if (tarjeta) tarjeta.hidden = false; };
  const decir = texto => { if (!cuerpo) return; enviar.hidden = true; abrir(); cuerpo.replaceChildren(el('div', 'gris', texto)); };

  const mostrar = lista => {
    if (!lista) return decir('El banco respondió algo que no reconozco.');
    if (!cuerpo) return;
    leidas = lista;
    enviar.hidden = !lista.length;
    enviar.disabled = false;
    enviar.textContent = `Enviar ${lista.length} a Licitank`;
    const conOc = lista.filter(t => /OC ?\d{3}/i.test(t.concepto)).length;
    cuerpo.replaceChildren(
      el('div', 'numero', String(lista.length)),
      el('div', 'gris', `transferencias leídas · ${lista.filter(t => t.rut).length} con RUT · ${conOc} con OC`),
      el('div', 'gris', 'Las más recientes:'),
      ...lista.slice(0, 5).map(t => {
        const fila = el('div', 'fila'), izq = el('div');
        izq.append(el('b', null, t.nombre), el('span', 'gris', `${t.fecha} · ${t.concepto || 'sin concepto'}`));
        fila.append(izq, el('span', 'monto', peso(t.monto)));
        return fila;
      }),
    );
    abrir();
  };

  // Escucha la respuesta que el banco le manda a su propia página (no hace consultas aparte).
  const alResponder = (url, texto) => {
    if (!String(url).includes(RUTA)) return;
    try { mostrar(leer(texto)); } catch { decir('No pude leer la respuesta del banco.'); }
  };
  const { open, send } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (metodo, url, ...resto) { this.__url = url; return open.call(this, metodo, url, ...resto); };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => { if (!this.responseType || this.responseType === 'text') alResponder(this.__url, this.responseText); else if (this.responseType === 'json') alResponder(this.__url, JSON.stringify(this.response)); });
    return send.apply(this, args);
  };
  const pedir = window.fetch;
  window.fetch = async function (entrada, opciones) {
    const r = await pedir.call(this, entrada, opciones);
    const url = entrada?.url ?? entrada;
    if (String(url).includes(RUTA)) r.clone().text().then(t => alResponder(url, t)).catch(() => {});
    return r;
  };

  // El botón: pone las fechas (día 1 del mes anterior a hoy) y aprieta «Consultar», como lo haría la persona.
  const traer = () => {
    const campos = [...document.querySelectorAll('input[placeholder="dd/mm/aaaa"]')];
    const boton = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Consultar');
    if (campos.length < 2 || !boton) return decir('Abre el formulario «Buscar Transferencias» y vuelve a apretar.');
    const hoy = new Date();
    const fecha = d => d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/-/g, '/');
    const poner = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    [new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1), hoy].forEach((d, i) => {
      campos[i].focus();
      poner.call(campos[i], fecha(d));
      for (const e of ['input', 'change', 'blur']) campos[i].dispatchEvent(new Event(e, { bubbles: true }));
    });
    decir('Consultando…');
    setTimeout(() => {
      if (boton.disabled) return decir('El banco no tomó las fechas. Escríbelas tú y aprieta «Consultar»: igual las leo.');
      boton.click();
    }, 800);
  };

  const armar = () => {
    doc.getElementById(ID)?.remove();
    const anfitrion = el('div');
    anfitrion.id = ID;
    const raiz = anfitrion.attachShadow({ mode: 'closed' });   // los estilos del banco no la tocan, y los suyos no tocan al banco

    tarjeta = el('section', 'tarjeta');
    tarjeta.hidden = true;
    const cabeza = el('header'), titulos = el('div');
    titulos.append(el('div', 'marca', 'LICITANK'), el('div', 'sub', 'Transferencias BancoEstado'));
    const cerrar = el('button', 'cerrar', '×');
    cerrar.type = 'button';
    cerrar.setAttribute('aria-label', 'Cerrar');
    cerrar.onclick = () => { tarjeta.hidden = true; };
    cabeza.append(logo(28), titulos, cerrar);
    cuerpo = el('div', 'cuerpo');
    const nota = el('div', 'nota', 'Nada se envía hasta que aprietes «Enviar».');
    enviar = el('button', 'enviar');
    enviar.type = 'button';
    enviar.hidden = true;
    enviar.onclick = () => {
      enviar.disabled = true;
      enviar.textContent = 'Enviando…';
      nota.textContent = 'Enviando a Licitank…';
      window.postMessage({ licitank: 'enviar', transferencias: leidas }, location.origin);
    };
    window.addEventListener('message', e => {
      if (e.source !== window || e.data?.licitank !== 'respuesta') return;
      enviar.disabled = !!e.data.ok;
      enviar.textContent = e.data.ok ? 'Enviadas' : 'Volver a enviar';
      nota.textContent = e.data.ok ? `Licitank recibió ${e.data.recibidas}: ${e.data.nuevas} nuevas y ${e.data.recibidas - e.data.nuevas} que ya estaban.` : e.data.error;
    });
    tarjeta.append(cabeza, cuerpo, enviar, nota);

    const boton = el('button', 'boton');
    boton.type = 'button';
    boton.append(logo(24), el('span', null, 'Traer transferencias'));
    boton.onclick = traer;

    const caja = el('div', 'caja');
    caja.append(tarjeta, boton);
    raiz.append(el('style', null, CSS), caja);
    doc.body.append(anfitrion);
    window.addEventListener('pagehide', () => anfitrion.remove());   // al salir de la consulta, el botón se va
  };
  if (document.body) armar(); else document.addEventListener('DOMContentLoaded', armar);
})();
