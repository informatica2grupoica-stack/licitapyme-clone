// Banco Security Empresas → Transferencias → Transferir en línea a terceros (vive en un marco interno de la página).
// Muestra los pagos que «Pagos por hacer» mandó a Security y llena el paso 1. NUNCA aprieta Continuar, Pagar ni Enviar: eso lo hace la persona.
(() => {
  const ID = 'licitank-security', AMBITO = '#no-preestablecidas-tab ', HECHAS = 'licitank-llenadas';
  if (document.getElementById(ID)) return;
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  const campo = id => document.querySelector(AMBITO + '#' + id);
  const pedir = m => new Promise(r => { try { chrome.runtime.sendMessage(m, x => r(chrome.runtime.lastError || !x ? { ok: false, error: 'Recarga la página: la extensión se actualizó.' } : x)); } catch { r({ ok: false, error: 'Recarga la página: la extensión se actualizó.' }); } });
  const el = (t, clase, texto) => { const n = document.createElement(t); if (clase) n.className = clase; if (texto != null) n.textContent = texto; return n; };
  const boton = (clase, texto, alPulsar) => { const b = el('button', clase, texto); b.type = 'button'; b.onclick = e => { if (e.isTrusted) alPulsar(b); }; return b; };
  const sinTildes = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const rutPlano = t => String(t ?? '').replace(/[^0-9k]/gi, '').toUpperCase();
  const digitos = t => String(t ?? '').replace(/\D/g, '');

  // El mismo banco se llama distinto en Licitank y en la lista de Security. El que no está aquí, o calza con más de uno, lo elige la persona.
  const BANCOS = [/estado/, /santander/, /scotiabank/, /credito e inv|\bbci\b/, /itau/, /\bbice\b/, /security/, /falabella/, /ripley/, /consorcio/, /internacional/, /coopeuch/, /mercado ?pago/, /los heroes/, /^banco (de )?chile|edwards/];
  const reglaDe = t => BANCOS.findIndex(x => x.test(sinTildes(t)));
  const tipoDe = t => { const s = sinTildes(t); return /corriente/.test(s) ? 'cuenta corriente' : /vista|rut/.test(s) ? 'cuenta vista' : /ahorro/.test(s) ? 'cuenta ahorro' : null; };

  /** Escribe como una persona (el banco da formato al teclear y al salir) y comprueba que quedó; si no, lo deja vacío. */
  const escribir = async (id, valor, igual = (a, b) => a === b) => {
    const c = campo(id);
    if (!c || c.disabled || c.readOnly) return false;
    const poner = v => {
      c.focus();
      c.value = v;
      for (const e of [new Event('input', { bubbles: true }), new KeyboardEvent('keyup', { bubbles: true }), new Event('change', { bubbles: true })]) c.dispatchEvent(e);
      c.blur();
    };
    poner(valor);
    await pausa(150);
    if (igual(c.value, valor)) return true;
    poner('');
    return false;
  };

  const llenar = async (p, monto) => {
    const banco = campo('destinatario-banco'), guardadas = campo('destinatarios');
    if (!banco || !campo('Monto')?.offsetParent) throw new Error('Entra a «Transferir en línea a terceros», pestaña «No Preestablecidas», paso 1.');
    if (banco.disabled) throw new Error('Elige arriba una cuenta de origen en pesos y aprieta otra vez.');
    // Si había una cuenta guardada elegida, se quita: los datos son los de Licitank.
    if (guardadas?.selectedIndex > 0) { guardadas.selectedIndex = 0; guardadas.dispatchEvent(new Event('change', { bubbles: true })); await pausa(500); }
    // Primero se borra lo anterior: si algo falla, que no quede el monto de un pago con la cuenta de otro.
    const radios = [...document.querySelectorAll(AMBITO + 'input[name="tipo-cuenta"]')];
    for (const id of ['Monto', 'destinatario-nombre', 'destinatario-rut', 'destinatario-cuenta', 'Email', 'Comentario', 'guardar-como']) if (campo(id)?.value) await escribir(id, '');
    banco.selectedIndex = 0; radios.forEach(r => { r.checked = false; });
    if (digitos(campo('Monto').value) > 0 || campo('destinatario-cuenta').value) throw new Error('No pude borrar los datos anteriores. Recarga la página y aprieta otra vez.');

    const [nombreBanco, tipo] = String(p.banco ?? '').split(' · '), faltan = [];
    if (!await escribir('destinatario-nombre', p.titular)) faltan.push('nombre');
    if (!await escribir('destinatario-rut', rutPlano(p.rut), (a, b) => rutPlano(a) === b)) faltan.push('RUT');
    // Sin ceros adelante, como la muestra la cartola del banco: con ceros podría tomarla por un destinatario nuevo.
    if (!await escribir('destinatario-cuenta', digitos(p.cuenta).replace(/^0+/, ''))) faltan.push('N° de cuenta');
    const regla = reglaDe(nombreBanco), iguales = regla < 0 ? [] : [...banco.options].filter(o => reglaDe(o.text) === regla);
    if (iguales.length === 1) { banco.value = iguales[0].value; banco.dispatchEvent(new Event('change', { bubbles: true })); }
    if (iguales.length !== 1 || banco.selectedOptions[0] !== iguales[0]) faltan.push('banco');
    const t = tipoDe(tipo), radio = t && radios.find(r => sinTildes((r.closest('label') ?? r.parentElement).textContent).trim() === t);
    if (radio) radio.click();
    if (!radio?.checked) faltan.push('tipo de cuenta');
    if (p.correo && !await escribir('Email', p.correo)) faltan.push('e-mail');
    if (!await escribir('Comentario', p.asunto.slice(0, 70).trim())) faltan.push('comentario');
    // El monto va al final, con todo lo demás puesto.
    if (!await escribir('Monto', String(monto), (a, b) => digitos(a) === b)) faltan.push('monto');
    return faltan;
  };

  // ---------- Qué partes ya se llenaron hoy en este computador (solo número de pago y hora), para no cargar una dos veces ----------
  const hoy = () => new Date().toLocaleDateString('es-CL');
  const hechas = () => { try { const h = JSON.parse(localStorage.getItem(HECHAS)); return h?.dia === hoy() ? h.partes : {}; } catch { return {}; } };
  const anotar = clave => { try { localStorage.setItem(HECHAS, JSON.stringify({ dia: hoy(), partes: { ...hechas(), [clave]: new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }) } })); } catch { /* sin memoria: igual se llena */ } };

  const CSS = `
    :host { all: initial }
    * { box-sizing: border-box; font-family: Roboto, "Segoe UI", system-ui, sans-serif; margin: 0 }
    .caja { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; width: 320px; border-radius: 14px; background: #0b1f26; color: #fff; box-shadow: 0 16px 40px rgba(2,20,27,.3); padding: 12px 14px; font-size: 13px; line-height: 1.4 }
    header { display: flex; align-items: center; gap: 10px; font-weight: 600; letter-spacing: .06em }
    .nota { color: #b6c7cc; font-size: 12px; font-weight: 400; letter-spacing: 0 }
    .aviso { color: #ffc857; font-size: 12px; margin-top: 4px }
    button { cursor: pointer; border: 0; border-radius: 8px; background: #0f766e; color: #fff; font-size: 13px; font-weight: 500; padding: 7px 12px; margin: 8px 6px 0 0 }
    button:disabled { opacity: .6; cursor: default }
    .otro { background: #1d3640 }
    .min { margin: 0 0 0 auto; padding: 2px 8px; background: transparent; color: #b6c7cc }
    .mini > :not(header) { display: none }
    .mini { width: auto }
    .lista { max-height: 50vh; overflow-y: auto; margin-top: 10px; padding-right: 6px; color-scheme: dark; scrollbar-width: thin }
    .pago { border-top: 1px solid #1d3640; padding: 10px 0 }
    .pago b { font-weight: 600 }
    .paso2 { margin-top: 10px; border-top: 1px solid #1d3640; padding-top: 10px; font-weight: 500 }
    a { color: #3AD5B4 }
    button:focus-visible, a:focus-visible { outline: 2px solid #3AD5B4; outline-offset: 2px }`;

  let zona, paso2, ocupado = false;
  const siguiente = new Map();   // pago → llena su primera parte pendiente
  const pintarPago = p => {
    const caja = el('div', 'pago'), resultado = el('p', 'nota'), partes = []; resultado.setAttribute('role', 'status');
    const decir = (texto, mal) => { resultado.className = mal ? 'aviso' : 'nota'; resultado.textContent = texto; };
    caja.append(el('b', null, p.proveedor), el('div', 'nota', `${p.asunto} · ${p.codigo ?? ''}`));
    if (p.leer) { /* el aviso de abajo dice que falta leer el banco */ }
    else if (!p.cuenta) caja.append(el('div', 'aviso', 'Todavía no se puede llenar: en LICITANK, revisa al proveedor o guarda su cuenta.'));
    else {
      caja.append(el('div', 'nota', `${p.banco} · ${p.cuenta}`));
      p.montos.forEach((m, i) => {
        const clave = `${p.id}-${i}-${m}`, parte = p.montos.length > 1 ? ` ${i + 1}/${p.montos.length}` : '', plata = `$${m.toLocaleString('es-CL')}`;
        const rotular = b => { const h = hechas()[clave]; b.className = h ? 'otro' : ''; b.textContent = h ? `Llenada${parte} a las ${h} · ${plata}` : `Llenar${parte} · ${plata}`; };
        const correr = async b => {
          delete b.dataset.repetir;
          ocupado = b.disabled = true; decir('Llenando… no toques la página.');
          try {
            const faltan = await llenar(p, m);
            anotar(clave);
            decir(`${faltan.length ? `Completa tú: ${faltan.join(', ')}.` : 'Listo.'} Revisa nombre, RUT, cuenta y monto, y aprieta «Continuar» tú.`, faltan.length > 0);
          } catch (e) { decir(e.message, true); } finally { ocupado = b.disabled = false; rotular(b); }
        };
        const b = boton('', '', () => {
          if (ocupado) return;
          const antes = hechas()[clave];
          if (antes && !b.dataset.repetir) { b.dataset.repetir = '1'; b.textContent = `¿Llenar${parte} otra vez?`; return decir(`Ya la llenaste a las ${antes}. Mira en la cartola si se cargó antes de repetirla.`, true); }
          correr(b);
        });
        rotular(b);
        partes.push({ clave, correr: () => correr(b) });
        caja.append(b);
      });
      siguiente.set(p.id, () => {
        caja.scrollIntoView({ block: 'nearest' });
        const parte = partes.find(x => !hechas()[x.clave]);
        if (parte) return parte.correr();
        decir('Hoy ya llenaste todas las partes de este pago. Mira en la cartola si se cargaron.', true);
      });
    }
    if (p.cuenta) {
      const n = p.montos.length, total = `$${p.montos.reduce((s, m) => s + m, 0).toLocaleString('es-CL')}`;
      caja.append(boton('otro', 'Ya quedó en el banco', async b => {
        if (ocupado) return;
        if (!b.dataset.seguro) {
          b.dataset.seguro = '1'; b.className = ''; b.textContent = 'Sí, marcar subido';
          const faltan = partes.filter(x => !hechas()[x.clave]).length;
          return decir(`${n > 1 ? `¿El banco ya recibió las ${n} transferencias, por ${total}?` : `¿El banco ya recibió la transferencia de ${total}?`}${n > 1 && faltan ? ` Con «Llenar» te ${faltan === 1 ? 'falta 1' : `faltan ${faltan}`}.` : ''} Se le avisa a quien aprueba.`, true);
        }
        b.disabled = true; b.textContent = 'Marcando…';
        const r = await pedir({ marcarSubido: p.id, banco: 'security' });
        if (r.ok) { siguiente.delete(p.id); return cargar(`${p.proveedor}, OC ${p.ocFolio}: quedó marcado como subido.`); }
        delete b.dataset.seguro; b.disabled = false; b.className = 'otro'; b.textContent = 'Ya quedó en el banco'; decir(r.error, true);
      }));
    }
    caja.append(resultado, ...p.avisos.map(a => el('div', 'aviso', a)));
    return caja;
  };

  const cargar = async listo => {
    const r = await pedir({ porSubir: 'security' }), bien = listo ? [el('p', null, listo)] : [];
    const refrescar = boton('otro', 'Actualizar lista', b => { b.textContent = 'Actualizando…'; cargar(); });
    if (!r.ok) return zona.replaceChildren(...bien, el('p', 'aviso', r.error), refrescar);
    if (!r.pagos.length) return zona.replaceChildren(...bien, el('p', 'nota', 'No hay pagos por subir a Security.'), refrescar);
    const lista = el('div', 'lista'), pie = el('p', 'nota'), abrir = el('a', null, 'Ver Pagos por hacer en LICITANK');
    lista.append(...r.pagos.map(pintarPago));
    abrir.href = `${r.direccion}/compras/pagos`; abrir.target = '_blank'; abrir.rel = 'noopener';
    pie.append(abrir);
    zona.replaceChildren(...bien, lista, pie, refrescar);
  };

  /** Llegó desde el botón «Llenar en Security» de Licitank: espera el formulario y llena ese pago. */
  const atender = async () => {
    siguiente.clear();
    await cargar();
    for (let i = 0; i < 40 && !campo('Monto')?.offsetParent; i++) await pausa(500);
    if (ocupado || !campo('Monto')?.offsetParent) return;
    const { id } = await pedir({ tomarSecurity: true });
    if (!id) return;
    const llenarlo = siguiente.get(id);
    if (llenarlo) return llenarlo();
    zona.prepend(el('p', 'aviso', 'El pago que elegiste en LICITANK no se puede llenar: revisa que siga por hacer, con Security y con su cuenta guardada.'));
  };

  /** En el paso 2 el banco rotula su botón según el usuario: «Pagar» (apoderado: la plata sale) o «Enviar a …» (queda para que otro la apruebe). */
  const mirarPaso2 = () => {
    const b = campo('enviar-paso-2'), texto = b?.offsetParent ? b.textContent.trim() : '';
    const dice = /^pagar$/i.test(texto) ? ['aviso paso2', 'Ojo: con este usuario, «Pagar» transfiere la plata ahora. Si la tiene que aprobar el jefe, no sigas.']
      : /^enviar a/i.test(texto) ? ['nota paso2', `«${texto}»: con este usuario queda para que otra persona la apruebe en el banco.`] : null;
    paso2.hidden = !dice;
    if (dice && paso2.textContent !== dice[1]) { paso2.className = dice[0]; paso2.textContent = dice[1]; }
  };

  const armar = () => {
    const anfitrion = el('div'); anfitrion.id = ID;
    const caja = el('section', 'caja'), cabeza = el('header'); caja.setAttribute('aria-label', 'Pagos de LICITANK');
    cabeza.append(el('span', null, 'LICITANK'), el('span', 'nota', `v${chrome.runtime.getManifest().version}`),
      boton('min', 'Minimizar', b => { b.textContent = caja.classList.toggle('mini') ? 'Mostrar' : 'Minimizar'; }));
    zona = el('div'); zona.append(el('p', 'nota', 'Buscando los pagos…'));
    paso2 = el('p'); paso2.hidden = true; paso2.setAttribute('role', 'status');
    caja.append(cabeza, paso2, zona);
    anfitrion.attachShadow({ mode: 'closed' }).append(el('style', null, CSS), caja);
    document.body.append(anfitrion);
    setInterval(mirarPaso2, 700);
    chrome.runtime.onMessage.addListener(m => { if (m?.irSecurity && campo('Monto')?.offsetParent) atender(); return false; });
    atender();
  };
  armar();
})();
