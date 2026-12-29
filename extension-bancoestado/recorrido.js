// Recorrido automático (docs/memoria/bancos.md, 2026-12-14): después de que la persona ENTRÓ al banco, va sola a
// «Consultar transferencia», «Cartola en línea» y «Cartola histórica», junta transferencias y compras con débito y las
// envía a Licitank. Además muestra los pagos por subir con botones para copiar: la persona los pega y transfiere, la extensión no
// escribe en el banco. Solo aprieta esos accesos, «Consultar», «Buscar», «Volver» y los números de cartola: no transfiere,
// no autoriza, no descarga y no ve la clave. Se detiene con «Detener» o si la persona toca la página.
(() => {
  if (window !== window.top) return;

  const TOPE_PASO_MS = 120_000;
  const HORAS_ENTRE_PASADAS = 6;                     // sola, a lo más cada 6 horas
  const CLAVE = 'licitank-banco';
  const ID = 'licitank-banco';
  const ACCESOS = { transferencias: 'Consultar Transferencia', linea: 'Cartola en Línea Chequera Electrónica', historica: 'Cartola Histórica Chequera Electrónica' };

  const memoria = () => { try { return JSON.parse(localStorage.getItem(CLAVE)) || {}; } catch { return {}; } };
  const recordar = m => localStorage.setItem(CLAVE, JSON.stringify(m));

  // ---------- Lo que entrega lector.js ----------
  const recibidas = [];
  window.addEventListener('message', e => {
    if (e.origin === location.origin && e.data?.licitank === 'banco') recibidas.push(e.data);
  });

  // ---------- Manejo de la pantalla ----------
  let detenido = null;
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  const seguir = () => { if (detenido) throw new Error(detenido); };
  const esperar = async (buscar, ms = 20_000) => {
    for (const fin = Date.now() + ms; Date.now() < fin; await pausa(300)) {
      seguir();
      const r = buscar();
      if (r) return r;
    }
    return null;
  };
  const documentos = (d = document) => [d, ...[...d.querySelectorAll('iframe')].flatMap(f => {
    try { return f.contentDocument?.body ? documentos(f.contentDocument) : []; } catch { return []; }
  })];
  const visible = n => n.getClientRects().length > 0 && documentos().includes(n.ownerDocument);
  const plano = t => String(t ?? '').replace(/\s+/g, '').toLowerCase();
  const todos = selector => documentos().flatMap(d => [...d.querySelectorAll(selector)]).filter(n => n.id !== ID && visible(n));
  /** El elemento más interno cuyo texto es exactamente ese. */
  const porTexto = (texto, selector = '*') =>
    todos(selector).filter(n => plano(n.textContent) === plano(texto)).pop();
  // Algunas tarjetas del banco son enlaces «javascript:…». Una extensión no puede ejecutar eso (Chrome lo bloquea y lo anota como error);
  // se anula solo esa acción por defecto: el sitio sigue respondiendo al clic con sus propios eventos.
  const tocar = n => {
    n?.closest?.('a[href^="javascript:" i]')?.addEventListener('click', e => e.preventDefault(), { once: true, capture: true });
    n?.click();
  };
  const pulsar = async (texto, selector) => {
    const n = await esperar(() => porTexto(texto, selector));
    if (!n) throw new Error(`No encontré «${texto}» en la pantalla del banco.`);
    tocar(n);
  };
  const campos = () => todos('input[placeholder="dd/mm/aaaa"]');
  const boton = texto => todos('button').find(b => b.textContent.trim() === texto);
  const dos = n => String(n).padStart(2, '0');
  const enBanco = d => `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()}`;
  const poner = (campo, valor) => {
    campo.focus();
    campo.value = valor;
    for (const e of ['input', 'change', 'blur']) campo.dispatchEvent(new Event(e, { bubbles: true }));
  };
  const meses = desde => {
    const hoy = new Date(), out = [];
    for (let d = new Date(desde.getFullYear(), desde.getMonth(), 1); d <= hoy; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const fin = new Date(d.getFullYear(), d.getMonth() + 1, 0);
      out.push([d, fin > hoy ? hoy : fin]);
    }
    return out;
  };
  const respuesta = tipo => esperar(() => recibidas.find(r => r.tipo === tipo), 25_000);

  // Los «Accesos rápidos» del inicio no son iguales para todos los usuarios: si falta, se entra por el menú de la izquierda.
  const MENU = {
    transferencias: ['Transferencias', 'Consultar'],
    linea: ['Cuentas', 'Chequera Electrónica', 'Cartola en Línea'],
    historica: ['Cuentas', 'Chequera Electrónica', 'Cartola Histórica'],
  };
  const ir = async acceso => {
    await pulsar('Inicio');
    await pausa(1200);
    const tarjeta = await esperar(() => porTexto(ACCESOS[acceso]), 4000);
    if (tarjeta) tocar(tarjeta);
    else {
      const pasos = MENU[acceso];
      for (let i = 0; i < pasos.length; i++) {
        // Un grupo ya abierto no se aprieta de nuevo (se cerraría).
        if (i < pasos.length - 1 && porTexto(pasos[i + 1])) continue;
        await pulsar(pasos[i]);
        await pausa(900);
      }
    }
    await pausa(1500);
  };

  const rango = async ([desde, hasta], nombreBoton) => {
    const c = await esperar(() => campos().length >= 2 && campos());
    if (!c) throw new Error('No apareció el formulario de fechas del banco.');
    poner(c[0], enBanco(desde));
    poner(c[1], enBanco(hasta));
    const b = await esperar(() => { const x = boton(nombreBoton); return x && !x.disabled && x; }, 8000);
    if (!b) throw new Error(`El banco no aceptó las fechas ${enBanco(desde)} a ${enBanco(hasta)}.`);
    recibidas.length = 0;
    tocar(b);
  };

  // La cartola trae «15/12» sin año: se deduce de su fecha de emisión (muy posterior a ella = es del año anterior).
  const conAnio = (filas, emision) => {
    const [de, me, ae] = emision.split('/').map(Number);
    const limite = new Date(ae, me - 1, de + 60);
    return filas.map(f => {
      const [d, m] = f.fecha.split('/').map(Number);
      return d && m ? { ...f, fecha: `${dos(d)}/${dos(m)}/${new Date(ae, m - 1, d) > limite ? ae - 1 : ae}` } : f;
    });
  };

  // ---------- El recorrido ----------
  // `anual`: carga de una sola vez desde enero, más pausada; un mes que el banco no entregue no bota lo demás.
  const recorrer = async anual => {
    const m = memoria();
    const hoy = new Date();
    // Día a día: este mes y el anterior. Si nadie entró hace más tiempo, desde la última pasada completa (no quedan huecos).
    const anterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
    const desde = anual ? new Date(hoy.getFullYear(), 0, 1) : m.ultima && m.ultima < anterior.getTime() ? new Date(m.ultima) : anterior;
    const transferencias = [], compras = [], leidas = [], avisos = [];
    pendiente = { transferencias, compras, leidas, avisos };   // a la vista de «empezar»: si se corta, lo leído no se pierde
    const descanso = anual ? 4000 : 800;

    decir('Transferencias enviadas…');
    await ir('transferencias');
    for (const mes of meses(desde)) {
      decir(`Transferencias de ${mes[0].toLocaleDateString('es-CL', { month: 'long' })}… (${transferencias.length} hasta ahora)`);
      let r;
      for (let intento = 0; intento < 2 && !r?.filas; intento++) {   // a veces el banco no responde la primera vez
        if (intento || campos().length < 2) await ir('transferencias');
        try { await rango(mes, 'Consultar'); r = await respuesta('transferencias'); }
        catch (e) { if (!anual || detenido) throw e; }
      }
      if (r?.filas) transferencias.push(...r.filas);
      else avisos.push(`El banco no entregó las transferencias de ${enBanco(mes[0])} a ${enBanco(mes[1])}.`);
      await pausa(descanso);
    }

    decir('Compras con débito recientes…');
    recibidas.length = 0;
    await ir('linea');
    const linea = await respuesta('linea');
    if (linea?.filas) compras.push(...linea.filas);
    else avisos.push('No pude leer la Cartola en Línea.');

    await ir('historica');
    const hechas = new Set(m.cartolas ?? []);
    for (const mes of meses(desde)) {
      const nombreMes = mes[0].toLocaleDateString('es-CL', { month: 'long' });
      decir(`Cartolas de ${nombreMes}… (${compras.length} compras hasta ahora)`);
      if (campos().length < 2) await ir('historica');
      try { await rango(mes, 'Buscar'); }
      catch (e) { if (!anual || detenido) throw e; avisos.push(`El banco no aceptó buscar las cartolas de ${nombreMes}.`); continue; }
      await pausa(3500);
      // Filas «N° Cartola · Fecha de emisión» cuya emisión cae en el mes buscado (así no se toma la lista anterior).
      const sufijo = `/${dos(mes[0].getMonth() + 1)}/${mes[0].getFullYear()}`;
      const cartolas = todos('tbody tr').map(tr => [...tr.cells].slice(0, 2).map(c => c.textContent.trim()))
        .filter(([n, f]) => /^\d+$/.test(n) && f?.endsWith(sufijo));
      for (const [numero, emision] of cartolas) {
        const clave = `${numero} ${emision}`;
        if (hechas.has(clave)) continue;
        decir(`Cartola ${numero} de ${nombreMes}… (${compras.length} compras)`);
        const celda = () => todos('tbody tr').find(tr => tr.cells[0]?.textContent.trim() === numero && tr.cells[1]?.textContent.trim() === emision)?.cells[0];
        if (!await esperar(celda, 3000)) { await ir('historica'); await rango(mes, 'Buscar'); await pausa(3500); }
        const c = await esperar(celda);
        if (!c) { avisos.push(`No pude abrir la cartola ${numero}.`); continue; }
        recibidas.length = 0;
        tocar(c.querySelector('a,button,span,u') ?? c);
        const r = await respuesta('cartola');
        if (r?.filas) { compras.push(...conAnio(r.filas, emision)); leidas.push(clave); }
        else avisos.push(`No pude leer la cartola ${numero}.`);
        await pausa(descanso);
        tocar(boton('Volver') ?? boton('Regresar'));
        await pausa(1200);
      }
    }

    await pulsar('Inicio');
  };

  // ---------- Envío ----------
  const pedir = mensaje => new Promise(resolver => {
    const caida = { ok: false, error: 'La extensión se actualizó: recarga la página del banco.' };
    const sinRespuesta = { ok: false, error: 'La extensión no respondió en 45 segundos: recarga la página del banco (F5) y vuelve a intentar.' };
    const espera = setTimeout(() => resolver(sinRespuesta), 45_000);
    try { chrome.runtime.sendMessage(mensaje, r => { clearTimeout(espera); resolver(r ?? caida); }); } catch { clearTimeout(espera); resolver(caida); }
  });

  let pendiente = null, corriendo = false;
  const enviar = async (anual = false) => {
    const { transferencias, compras, leidas, avisos } = pendiente;
    decir('Enviando a Licitank…');
    let nuevas = 0;
    for (let i = 0; i < Math.max(transferencias.length, compras.length); i += 2000) {
      const r = await pedir({ transferencias: transferencias.slice(i, i + 2000), compras: compras.slice(i, i + 2000) });
      if (!r.ok) return fallo('No se envió', [r.error], 'Volver a enviar', () => enviar(anual));
      nuevas += r.nuevas;
    }
    // Con algún aviso no se da por hecho el historial: la próxima pasada vuelve desde el principio lo que faltó.
    const m = memoria();
    recordar({ ...m, cartolas: [...new Set([...(m.cartolas ?? []), ...leidas])], ultima: avisos.length ? m.ultima : Date.now(), ...(anual && !avisos.length ? { anio: new Date().getFullYear() } : {}) });
    pendiente = null;
    terminar(`${anual && avisos.length ? 'Incompleto' : 'Listo'}: ${transferencias.length} transferencias y ${compras.length} compras con débito (${nuevas} nuevas)`, avisos, 'Buscar pagos', empezar, botonAnio());
  };

  // Se ofrece hasta que el año quede completo en este computador.
  const botonAnio = () => memoria().anio === new Date().getFullYear() ? undefined : ['Traer todo el año', () => empezar(true)];

  const empezar = async (anual = false) => {
    const otraVez = () => empezar(anual);
    if (corriendo) return;
    corriendo = true;
    detenido = null;
    boton_.hidden = true;
    try {
      decir('Revisando tu sesión de Licitank…');
      const s = await pedir({ probar: true });
      if (!s.ok) {
        const d = await pedir({ diagnosticar: true });
        const sondeo = d.sondeo ?? [], lineas = sondeo.map(x => `${x.direccion}: ${x.texto}`);
        let causa;
        if (d.faltan?.length) causa = `Chrome no le da a la extensión acceso a: ${d.faltan.join(', ')}. Toca su ícono en la barra de Chrome y aprieta «Dar acceso».`;
        else if (sondeo.length && sondeo.every(x => x.estado === 0)) causa = 'Este computador no llega a Licitank: revisa el internet, el antivirus o el proxy.';
        else if (sondeo.some(x => x.estado === 403)) causa = 'Tu usuario de Licitank no tiene permiso de Compras: pide a un administrador que te lo dé.';
        else if (sondeo.some(x => x.estado === 401)) causa = 'Licitank no te reconoce en este Chrome: abre https://licitank.cl en este mismo Chrome (ventana normal) e inicia sesión.';
        else causa = s.error;
        return fallo('No empecé', [causa], 'Volver a intentar', otraVez, lineas);
      }
      pendiente = null;
      await recorrer(anual);
      if (!pendiente.transferencias.length && !pendiente.compras.length)
        return fallo('No encontré movimientos', pendiente.avisos, 'Volver a intentar', otraVez);
      await enviar(anual);
    } catch (e) {
      if (anual && pendiente && (pendiente.transferencias.length || pendiente.compras.length)) {
        pendiente.avisos.unshift(`Me detuve antes de terminar: ${e.message} Guardé lo leído; puedes volver a intentarlo.`);
        detenido = null;
        await enviar(anual);
      } else fallo('Me detuve', [e.message], 'Volver a intentar', otraVez);
    } finally {
      corriendo = false;
    }
  };

  // Si un paso no avanza en 2 minutos (el banco se colgó o cambió algo), se corta diciendo cuál era, en vez de quedar pegado.
  setInterval(() => {
    if (corriendo && !detenido && Date.now() - pasoDesde > TOPE_PASO_MS) detenido = `El banco no respondió en ${Math.round(TOPE_PASO_MS / 1000)} segundos. Se quedó en: ${paso}`;
  }, 5000);

  let tocado = false;   // usó la página antes de que partiera: no se le cambia de pantalla
  // Si la persona toca la página mientras recorre, se detiene para no pelearle el mouse.
  for (const tipo of ['mousedown', 'keydown']) {
    const alTocar = e => {
      if (!e.isTrusted || e.composedPath().some(n => n.id === ID)) return;
      tocado = true;
      if (corriendo) detenido = 'Paraste el recorrido al usar la página.';
    };
    window.addEventListener(tipo, alTocar, true);
    setInterval(() => { for (const d of documentos().slice(1)) d.addEventListener(tipo, alTocar, true); }, 1000);
  }

  // ---------- Panel ----------
  const el = (etiqueta, clase, texto) => {
    const n = document.createElement(etiqueta);
    if (clase) n.className = clase;
    if (texto != null) n.textContent = texto;
    return n;
  };
  // Ícono de LICITANK (app/icon.svg), dibujado aquí para no pedir archivos a ningún servidor.
  const logo = tam => {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 100 100', width: tam, height: tam, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    for (const [lado, x, y, radio, color] of [[64, 18, 18, 20, '#3AD5B4'], [28, 36, 30, 3, '#ffffff']]) {
      const r = document.createElementNS(NS, 'rect');
      for (const [k, v] of Object.entries({ x, y, width: lado, height: lado, rx: radio, fill: color, transform: `rotate(45 50 ${y + lado / 2})` })) r.setAttribute(k, v);
      svg.append(r);
    }
    return svg;
  };
  const CSS = `
    :host { all: initial }
    * { box-sizing: border-box; font-family: Roboto, "Segoe UI", system-ui, sans-serif; margin: 0 }
    .caja { position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; width: 340px; border-radius: 14px; background: #0b1f26; color: #fff; box-shadow: 0 16px 40px rgba(2,20,27,.3); padding: 12px 14px; font-size: 13px }
    header { display: flex; align-items: center; gap: 10px; font-weight: 600; letter-spacing: .06em }
    p { margin-top: 8px; line-height: 1.4 }
    .nota { color: #b6c7cc; font-size: 12px }
    button { cursor: pointer; border: 0; border-radius: 8px; background: #0f766e; color: #fff; font-size: 13px; font-weight: 500; padding: 8px 14px; margin-top: 10px }
    button[hidden] { display: none }
    .otro { background: transparent; color: #b6c7cc; margin-left: 6px }
    header .min { margin: 0 0 0 auto; padding: 2px 8px; background: transparent; color: #b6c7cc; font-size: 16px; line-height: 1 }
    .caja.mini { width: auto; padding: 8px; border-radius: 999px; cursor: pointer }
    .caja.mini header > :not(.logo), .caja.mini p, .caja.mini button:not(.min) { display: none }
    .caja.mini header .min { display: block; margin: 0; padding: 0 2px; font-size: 14px }
    .pagos { margin-top: 12px; border-top: 1px solid #1d3640 }
    .caja.mini .pagos { display: none }
    .pagos .otro { margin: 6px 6px 0 0; padding: 4px 0; text-align: left }
    .lista { max-height: 45vh; overflow-y: auto; margin-top: 10px; padding-right: 8px; color-scheme: dark; scrollbar-width: thin }
    .pago { border-top: 1px solid #1d3640; padding: 10px 0 }
    .pago b { font-weight: 600 }
    .dato { display: grid; grid-template-columns: 68px 1fr auto; gap: 8px; align-items: baseline; margin-top: 4px; font-size: 12px; overflow-wrap: anywhere }
    .dato button { margin: 0; padding: 3px 8px; font-size: 12px; background: #1d3640 }
    .aviso { color: #ffc857; font-size: 12px; margin-top: 4px }
    a { color: #3AD5B4 }
    button:focus-visible { outline: 2px solid #3AD5B4; outline-offset: 2px }`;

  let estado, nota, boton_, accion, otro, accionOtro, paso = 'antes de empezar', informe = [];
  let pasoDesde = Date.now();
  const decir = texto => {
    paso = texto; pasoDesde = Date.now();
    estado.textContent = texto;
    otro.hidden = true;
    nota.textContent = 'No toques la página mientras tanto.';
    if (corriendo) { boton_.hidden = false; boton_.textContent = 'Detener'; accion = () => { detenido = 'Lo detuviste.'; }; }
  };
  const copiar = async () => {
    await navigator.clipboard.writeText(`Licitank – informe del banco\n${informe.join('\n')}`).catch(() => {});
    otro.textContent = 'Copiado';
  };
  /** Un fallo: lo muestra con su causa y deja el botón para copiar el informe completo. */
  const fallo = (titulo, causas, texto, alPulsar, extra = []) => {
    informe = [
      `Extensión v${chrome.runtime.getManifest().version} · ${new Date().toLocaleString('es-CL')}`,
      `Chrome ${navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? '?'} · página del banco: ${location.pathname}`,
      `Paso: ${paso}`, `Qué pasó: ${titulo}`, ...causas, ...extra,
    ];
    terminar(titulo, causas, texto, alPulsar, ['Copiar informe', copiar]);
    avisarFallo(titulo, causas, extra);
  };
  // Le cuenta a Licitank el fallo (una vez por cada distinto), para verlo sin que nadie copie nada. Sin datos del banco.
  const avisados = new Set();
  const avisarFallo = (titulo, causas, extra) => {
    const clave = titulo + causas.join('|');
    if (avisados.has(clave)) return;
    avisados.add(clave);
    let equipo = memoria().equipo;
    if (!equipo) { equipo = Math.random().toString(36).slice(2, 10); recordar({ ...memoria(), equipo }); }
    pedir({ avisar: { equipo, version: chrome.runtime.getManifest().version, chrome: navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? '', pagina: location.pathname, paso, titulo, causa: causas.join(' '), detalle: extra } });
  };
  const terminar = (titulo, lineas, texto, alPulsar, segundo) => {
    otro.hidden = !segundo;
    if (segundo) { otro.textContent = segundo[0]; accionOtro = segundo[1]; }
    estado.textContent = titulo;
    nota.textContent = lineas.slice(0, 5).join(' ');
    boton_.hidden = false;
    boton_.textContent = texto;
    accion = alPulsar;
  };

  // ---------- Pagos por subir ----------
  // Lo que «Pagos por hacer» mandó a este banco. Cada dato con su botón de copiar; nada se escribe en la página del banco.
  let pagosCaja, abiertos = false;
  /** Copia por la vía normal y, si la página del banco la tiene bloqueada, por la antigua. */
  const alPortapapeles = async texto => {
    try { await navigator.clipboard.writeText(texto); return true; } catch { /* se intenta la otra */ }
    let puesto = false;
    const alCopiar = e => { e.clipboardData.setData('text/plain', texto); e.preventDefault(); e.stopImmediatePropagation(); puesto = true; };
    window.addEventListener('copy', alCopiar, true);
    try { return document.execCommand('copy') && puesto; } catch { return false; } finally { window.removeEventListener('copy', alCopiar, true); }
  };
  const copiable = (rotulo, valor, copia) => {
    const fila = el('div', 'dato');
    fila.append(el('span', 'nota', rotulo), el('span', null, valor || '—'));
    if (valor) {
      const b = el('button', null, 'Copiar'); b.type = 'button'; b.setAttribute('aria-label', `Copiar ${rotulo} ${valor}`);
      b.onclick = async e => {
        if (!e.isTrusted) return;
        const ok = await alPortapapeles(String(copia ?? valor));
        b.textContent = ok ? 'Copiado' : 'No se pudo';
        setTimeout(() => { b.textContent = 'Copiar'; }, 1500);
      };
      fila.append(b);
    }
    return fila;
  };
  const cargarPagos = async () => {
    const r = await pedir({ porSubir: true });
    pagosCaja.replaceChildren();
    pagosCaja.hidden = !r.ok && (r.estado === 403 || r.estado === 404);
    if (pagosCaja.hidden) return;
    const refrescar = el('button', 'otro', 'Actualizar lista'); refrescar.type = 'button';
    refrescar.onclick = e => { if (e.isTrusted) { refrescar.textContent = 'Actualizando…'; cargarPagos(); } };
    if (!r.ok) return pagosCaja.append(el('p', 'nota', r.error), refrescar);
    if (!r.pagos.length) return pagosCaja.append(el('p', 'nota', 'No hay pagos por subir a BancoEstado.'), refrescar);
    const lista = el('div', 'lista'), ver = el('button', null); ver.type = 'button';
    const pintar = () => { lista.hidden = !abiertos; ver.textContent = `${abiertos ? 'Ocultar' : 'Ver'} pagos por subir (${r.pagos.length})`; ver.setAttribute('aria-expanded', String(abiertos)); };
    // Está trabajando con los pagos: no se le cambia de pantalla con el recorrido automático.
    ver.onclick = e => { if (e.isTrusted) { tocado = true; abiertos = !abiertos; pintar(); } };
    for (const p of r.pagos) {
      const caja = el('div', 'pago');
      caja.append(el('b', null, p.proveedor), el('div', 'nota', `OC ${p.ocFolio} · ${p.codigo}`));
      if (p.cuenta) caja.append(copiable('Titular', p.titular), copiable('RUT', p.rut), el('div', 'dato'), copiable('Cuenta', p.cuenta));
      else caja.append(copiable('RUT', p.rut), el('div', 'aviso', 'Falta la cuenta bancaria: pídela y guárdala en Licitank → Proveedores.'));
      if (p.cuenta) caja.querySelector('.dato:empty').append(el('span', 'nota', 'Su banco'), el('span', null, p.banco || 'Sin banco: pídelo'));
      p.montos.forEach((m, i) => caja.append(copiable(p.montos.length > 1 ? `Monto ${i + 1}/${p.montos.length}` : 'Monto', `$${m.toLocaleString('es-CL')}`, m)));
      caja.append(copiable('Asunto', p.asunto), ...p.avisos.map(a => el('div', 'aviso', a)));
      lista.append(caja);
    }
    const marcar = el('a', null, 'Marcar como subidos en Licitank');
    marcar.href = `${r.direccion}/compras/pagos`; marcar.target = '_blank'; marcar.rel = 'noopener';
    const pie = el('p', 'nota'); pie.append('Cuando los subas: ', marcar);
    pintar();
    pagosCaja.append(ver, lista, pie, refrescar);
  };

  const armar = () => {
    const anfitrion = el('div');
    anfitrion.id = ID;
    const raiz = anfitrion.attachShadow({ mode: 'closed' });
    const caja = el('div', 'caja'), cabeza = el('header');
    const marca = logo(24); marca.classList.add('logo');
    const min = el('button', 'min', '–'); min.type = 'button'; min.setAttribute('aria-label', 'Minimizar');
    const poner = mini => { caja.classList.toggle('mini', mini); min.textContent = mini ? '+' : '–'; min.setAttribute('aria-label', mini ? 'Mostrar' : 'Minimizar'); sessionStorage.setItem(CLAVE + '-mini', mini ? '1' : ''); };
    min.onclick = e => { if (e.isTrusted) poner(!caja.classList.contains('mini')); };
    cabeza.append(marca, el('span', null, 'LICITANK'), el('span', 'nota', `v${chrome.runtime.getManifest().version}`), min);
    // Un cuadro minimizado se vuelve a abrir al tocarlo.
    caja.addEventListener('click', e => { if (e.isTrusted && caja.classList.contains('mini') && e.target !== min) poner(false); });
    estado = el('p'); estado.setAttribute('role', 'status');
    nota = el('p', 'nota');
    boton_ = el('button'); boton_.type = 'button';
    boton_.onclick = e => { if (e.isTrusted) accion(); };
    otro = el('button', 'otro'); otro.type = 'button'; otro.hidden = true;
    otro.onclick = e => { if (e.isTrusted) accionOtro(); };
    pagosCaja = el('div', 'pagos'); pagosCaja.hidden = true;
    caja.append(cabeza, estado, nota, boton_, otro, pagosCaja);
    raiz.append(el('style', null, CSS), caja);
    if (sessionStorage.getItem(CLAVE + '-mini')) poner(true);
    document.body.append(anfitrion);
    cargarPagos().catch(() => { pagosCaja.hidden = true; });   // aparte: si falla, el recorrido sigue igual
  };

  // La revisión del computador (ícono de la extensión) pregunta si la extensión está viva en esta pestaña.
  chrome.runtime.onMessage.addListener((m, _, responder) => {
    if (!m?.ping) return false;
    responder({ ok: true, enInicio: /\/home\/?$/.test(location.pathname) });
    return false;
  });

  // El cuadro aparece apenas hay una pantalla del banco ya ingresado. Parte solo únicamente si la persona está en el
  // inicio y no ha tocado nada; si no, queda el botón.
  const arrancar = async () => {
    armar();
    const ultima = memoria().ultima;
    const reciente = ultima && Date.now() - ultima < HORAS_ENTRE_PASADAS * 3_600_000;
    const esperarBoton = titulo => terminar(titulo, [], 'Buscar pagos', empezar, botonAnio());
    esperarBoton(reciente ? `Actualizado el ${new Date(ultima).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'Pagos sin actualizar');
    if (reciente) return;
    const enInicio = () => /\/home\/?$/.test(location.pathname) && porTexto('Inicio') && (porTexto(ACCESOS.transferencias) || porTexto('Transferencias'));
    if (!await esperar(enInicio, 60_000) || tocado || corriendo) return;
    let cancelado = false;
    for (let s = 8; s > 0; s--) {
      terminar(`Voy a actualizar los pagos en ${s} s`, [ultima ? 'Solo lo nuevo, cerca de un minuto.' : 'La primera vez en este computador tarda unos minutos.'], 'Buscar pagos', empezar, ['Ahora no', () => { cancelado = true; }]);
      await pausa(1000);
      if (corriendo) return;
      if (cancelado || tocado) return esperarBoton('No actualicé');
    }
    empezar();
  };
  arrancar().catch(e => {
    // Algo inesperado: al menos queda a la vista y se avisa, en vez de no mostrar nada.
    try { if (!estado) armar(); fallo('Error inesperado', [String(e?.message ?? e).slice(0, 200)], 'Volver a intentar', empezar); } catch { /* sin pantalla donde mostrarlo */ }
  });
})();
