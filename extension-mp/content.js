// LICITANK para Mercado Público — panel que rellena «Realizar Oferta» con el paquete de LICITANK.
// REGLAS (no se rompen): esta extensión NO pulsa «Siguiente», «Volver», «Guardar», «Salir», «Declarar y firmar» ni «Confirmar e ingresar»;
// no firma ninguna declaración jurada, no envía la oferta y no toca la Clave Única. Solo escribe en los campos y, si la persona lo pide,
// adjunta y sube los anexos. Avanzar, firmar y enviar lo hace SIEMPRE una persona. (La prueba extension-mp-segura.test.mts lo vigila.)
// El formulario vive en un marco del mismo origen (#fraDetalle); los archivos, en otro marco dentro de ese (…_IFrameAttachment).
(() => {
  if (window.__licitankMP) return; window.__licitankMP = true;
  const P = 'ctl00_mpcphFormWizardFields_';
  let paquete = null;

  const llamar = (m) => new Promise((ok) => chrome.runtime.sendMessage(m, (r) => ok(r || { ok: false, error: chrome.runtime.lastError?.message || 'Sin respuesta.' })));
  const marco = () => { try { return document.getElementById('fraDetalle')?.contentDocument || null; } catch { return null; } };
  const marcoArchivos = () => { try { return marco()?.getElementById(P + '_IFrameAttachment')?.contentDocument || null; } catch { return null; } };
  const paso = () => marco()?.getElementById('ctl00_hidActiveStepKey')?.value || '';
  const codigoDelFormulario = () => (marco()?.body?.innerText.match(/\b\d{1,6}-\d{1,4}-[A-Z]{1,3}\d{2}\b/) || [])[0] || '';
  const fmt = (n) => '$' + Math.round(n).toLocaleString('es-CL');

  function escribir(el, valor) {
    if (!el) return false;
    const w = el.ownerDocument.defaultView;
    el.focus(); el.value = String(valor);
    for (const t of ['input', 'change', 'blur']) el.dispatchEvent(new w.Event(t, { bubbles: true }));
    return true;
  }
  function marcar(el) { if (!el) return false; el.click(); return true; }

  // ---------- Paso 1: nombre y descripción ----------
  function rellenarPaso1() {
    const d = marco(); if (!d) return ['No encuentro el formulario de oferta.'];
    if (paso() !== 'CompletarNombreDeOferta') return ['Estás en otro paso: ve al paso 1 (Completar Nombre de Oferta).'];
    const p = paquete.paso_1_nombre_de_la_oferta, out = [];
    out.push(escribir(d.getElementById(P + 'txtBIDName'), p.nombre) ? 'Nombre escrito.' : 'No encontré el campo Nombre.');
    const ed = d.getElementById('wysiwyg' + P + 'EditZone');
    const cuerpo = ed?.contentDocument?.body;
    const area = d.getElementById(P + 'EditZone');
    if (cuerpo) cuerpo.textContent = p.descripcion;
    if (area) area.value = p.descripcion;
    out.push(cuerpo || area ? 'Descripción escrita.' : 'No encontré el campo Descripción.');
    out.push('Oferta como proveedor individual (sin UTP): no se cambió.');
    return out;
  }

  // ---------- Paso 2: oferta económica, línea por línea ----------
  function lineasDelFormulario() {
    const d = marco(); const res = [];
    for (let i = 0; i < 200; i++) {
      const k = `${P}rptBids_ctl${String(i).padStart(2, '0')}_`;
      const num = d.getElementById(k + '_lblNumber'); if (!num) break;
      res.push({ k, numero: Number(num.textContent.trim()), cantidad: Number((d.getElementById(k + '_LblRBICuantityNumber')?.textContent || '').replace(/\D/g, '')) || 1 });
    }
    return res;
  }
  function rellenarPaso2() {
    const d = marco(); if (!d) return ['No encuentro el formulario de oferta.'];
    if (paso() !== 'CompletarOfertaEconomica') return ['Estás en otro paso: ve al paso 2 (Completar Oferta Económica).'];
    const ofertas = new Map(paquete.paso_2_oferta_economica.lineas.map((l) => [l.linea_mercado_publico, l]));
    const noOfertas = new Set(paquete.paso_2_oferta_economica.lineas_que_se_marcan_no_oferto.map((l) => l.linea_mercado_publico));
    const out = [];
    for (const f of lineasDelFormulario()) {
      const o = ofertas.get(f.numero);
      if (o) {
        if (o.precio_total_neto == null) { out.push(`Línea ${f.numero}: LICITANK no tiene precio; no se tocó.`); continue; }
        marcar(d.getElementById(f.k + 'rblBids_0')); // «Sí oferto»
        escribir(d.getElementById(f.k + '_TxtSupplierComment'), o.especificacion_proveedor);
        const unit = Math.round(o.precio_total_neto / f.cantidad); // el formulario pide precio UNITARIO NETO por su propia cantidad
        escribir(d.getElementById(f.k + '_TxtUnitNetPriceN'), unit);
        out.push(`Línea ${f.numero}: Sí oferto, ${fmt(unit)} neto${f.cantidad > 1 ? ` × ${f.cantidad}` : ' (total de la línea)'}.`);
      } else if (noOfertas.has(f.numero)) {
        marcar(d.getElementById(f.k + 'rblBids_1')); // «No oferto»
        out.push(`Línea ${f.numero}: No oferto.`);
      } else out.push(`Línea ${f.numero}: LICITANK no dice nada de esta línea; no se tocó.`);
    }
    if (!out.length) out.push('No encontré líneas en el formulario.');
    return out;
  }

  // ---------- Paso 3: adjuntar y subir anexos ----------
  const CAJAS = { administrativo: ['browse_local_admin_file', 'submit_admin_file'], tecnico: ['browse_local_tec_file', 'submit_tec_file'], economico: ['browse_local_eco_file', 'submit_eco_file'] };
  async function subirArchivos() {
    const a = marcoArchivos(); if (!a) return ['No encuentro las cajas de archivos: ve al paso 3 (Documentación Anexa).'];
    const out = [];
    for (const f of paquete.paso_3_documentacion_anexa.archivos) {
      const caja = CAJAS[f.categoria_sugerida];
      if (!caja) { out.push(`${f.nombre_para_mercado_publico}: no se sabe en qué caja va; súbelo a mano.`); continue; }
      if (!f.url) { out.push(`${f.nombre_para_mercado_publico}: LICITANK no entregó el archivo.`); continue; }
      const r = await llamar({ tipo: 'archivo', url: f.url });
      if (!r.ok) { out.push(`${f.nombre_para_mercado_publico}: ${r.error}`); continue; }
      const bin = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
      const w = a.defaultView;
      const dt = new w.DataTransfer(); dt.items.add(new w.File([bin], f.nombre_para_mercado_publico, { type: r.tipo }));
      const input = a.getElementById(caja[0]); input.files = dt.files; input.dispatchEvent(new w.Event('change', { bubbles: true }));
      // Mercado Público llena estos 5 campos del formulario de la caja solo con un clic de persona; sin ellos rechaza la subida.
      // Los valores están en campos ocultos globales de la misma página.
      const boton = a.getElementById(caja[1]), formulario = boton.form;
      const COPIA = { docNumber: 'docNumberClassGlobal', orgCode: 'orgCodeClassGlobal', userCode: 'userCodeClassGlobal', rlrRFBCode: 'rlrCodeGlobal', rutProveedor: 'rutProveedorGlobal' };
      let faltaCampo = false;
      for (const [campo, clase] of Object.entries(COPIA)) {
        const fuente = a.querySelector('input.' + clase);
        if (!formulario.elements[campo].value && fuente?.value) formulario.elements[campo].value = fuente.value;
        if (!formulario.elements[campo].value) faltaCampo = true;
      }
      if (faltaCampo) { out.push(`${f.nombre_para_mercado_publico}: la página aún no trae sus códigos internos; súbelo a mano con la flecha verde.`); continue; }
      boton.click(); // la flecha verde: sube ESTE archivo a Mercado Público (no envía la oferta)
      out.push(`${f.nombre_para_mercado_publico}: subido a la caja «${f.categoria_sugerida}».`);
      await new Promise((ok) => setTimeout(ok, 2500)); // el marco se recarga después de cada subida
      if (!marcoArchivos()) break;
    }
    out.push('Los «Documentos solicitados para contratar» (RUT, vigencia, etc.) y la declaración jurada son manuales.');
    return out;
  }

  // ---------- Verificar lo escrito contra el paquete ----------
  function verificar() {
    const d = marco(); if (!d) return ['No encuentro el formulario de oferta.'];
    const out = [];
    if (paso() === 'CompletarNombreDeOferta') {
      const v = d.getElementById(P + 'txtBIDName')?.value;
      out.push(v === paquete.paso_1_nombre_de_la_oferta.nombre ? 'Paso 1: el nombre coincide.' : `Paso 1: el nombre NO coincide (dice «${v}»).`);
    } else if (paso() === 'CompletarOfertaEconomica') {
      const ofertas = new Map(paquete.paso_2_oferta_economica.lineas.map((l) => [l.linea_mercado_publico, l]));
      for (const f of lineasDelFormulario()) {
        const o = ofertas.get(f.numero); if (!o || o.precio_total_neto == null) continue;
        const escrito = Number((d.getElementById(f.k + '_TxtUnitNetPriceN')?.value || '').replace(/\D/g, ''));
        const total = escrito * f.cantidad, esperado = o.precio_total_neto, ok = Math.abs(total - esperado) <= f.cantidad; // redondeo
        out.push(`Línea ${f.numero}: ${ok ? 'OK' : 'NO COINCIDE'} — formulario ${fmt(total)} vs LICITANK ${fmt(esperado)} (total neto).`);
      }
    } else out.push('Para verificar, ponte en el paso 1 o en el paso 2.');
    return out.length ? out : ['Nada que verificar en este paso.'];
  }

  // ---------- Panel ----------
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;font:13px/1.35 system-ui,Segoe UI,sans-serif';
  const sh = host.attachShadow({ mode: 'open' });
  // Estilo LICITANK: teal de marca #0f766e, tinta #0f172a, línea #e2e8f0, esquinas redondeadas, sin degradados.
  const LOGO = `<svg width="26" height="26" viewBox="0 0 100 100" fill="none" aria-hidden="true"><defs><linearGradient id="g" x1="20" y1="18" x2="80" y2="82" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4BE3C0"/><stop offset="1" stop-color="#2FC7A6"/></linearGradient></defs><rect x="18" y="18" width="64" height="64" rx="20" transform="rotate(45 50 50)" fill="url(#g)"/><rect x="36" y="30" width="28" height="28" rx="3" transform="rotate(45 50 44)" fill="#fff"/></svg>`;
  sh.innerHTML = `<style>
    *{box-sizing:border-box;font-family:Roboto,system-ui,Segoe UI,sans-serif}
    .c{width:340px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 12px 32px rgba(15,23,42,.16);color:#0f172a;overflow:hidden}
    .h{display:flex;align-items:center;gap:10px;padding:12px 14px;cursor:pointer;border-bottom:1px solid transparent}
    .c.abierto .h{border-bottom-color:#e2e8f0}
    .t{flex:1;line-height:1.2}.t b{display:block;font-size:14px;font-weight:600;letter-spacing:-.01em}.t span{font-size:11px;color:#475569}
    #mas{width:24px;height:24px;border-radius:8px;display:flex;align-items:center;justify-content:center;color:#475569;font-size:16px}
    .h:hover #mas{background:#f1f5f9}
    .b{padding:12px 14px 14px;display:none}.c.abierto .b{display:block}
    label{font-size:11px;color:#475569}
    input{width:100%;height:36px;padding:0 12px;border:1px solid #e2e8f0;border-radius:8px;margin:4px 0 10px;font-size:13px;color:#0f172a;background:#fff}
    input:focus{outline:2px solid rgba(15,118,110,.6);outline-offset:0;border-color:transparent}
    button{width:100%;height:36px;margin:4px 0 0;border:1px solid #e2e8f0;border-radius:8px;background:#fff;color:#0f172a;font-size:13px;font-weight:500;cursor:pointer;text-align:left;padding:0 12px;transition:background .15s,border-color .15s}
    button:hover:not(:disabled){background:#f8fafc;border-color:#cbd5e1}
    button:focus-visible{outline:2px solid rgba(15,118,110,.6);outline-offset:1px}
    button.p{background:#0f766e;border-color:#0f766e;color:#fff;font-weight:600}
    button.p:hover:not(:disabled){background:#115e59;border-color:#115e59}
    button:disabled{color:#94a3b8;background:#f8fafc;cursor:default}
    .s{margin-top:12px;max-height:220px;overflow:auto;font-size:12px;line-height:1.45;background:#f0fdfa;border:1px solid #ccfbf1;color:#0f172a;border-radius:8px;padding:8px 10px;white-space:pre-wrap}
    .n{font-size:11px;color:#475569;margin-top:10px;line-height:1.4}
    @media (prefers-reduced-motion:reduce){button{transition:none}}
  </style>
  <div class="c abierto"><div class="h" id="cab">${LOGO}<div class="t"><b>LICITANK</b><span>Postulación asistida · Mercado Público</span></div><span id="mas">–</span></div><div class="b">
    <label>Licitación</label><input id="cod" placeholder="1434-38-LE26">
    <button class="p" id="bpaq">1. Traer paquete de LICITANK</button>
    <button id="b1" disabled>2. Rellenar paso 1 (nombre)</button>
    <button id="b2" disabled>3. Rellenar paso 2 (precios)</button>
    <button id="b3" disabled>4. Subir anexos (paso 3)</button>
    <button id="bv" disabled>Verificar lo escrito</button>
    <div class="s" id="sal">Primero trae el paquete.</div>
    <div class="n">No firmo ni envío nada. Avanzar de paso, firmar la declaración jurada y «Confirmar e ingresar» los haces tú.</div>
  </div></div>`;
  document.documentElement.appendChild(host);
  const $ = (id) => sh.getElementById(id);
  const mostrar = (lineas) => { $('sal').textContent = (Array.isArray(lineas) ? lineas : [lineas]).join('\n'); };
  const habilitar = (si) => ['b1', 'b2', 'b3', 'bv'].forEach((id) => { $(id).disabled = !si; });
  $('cab').onclick = () => { const c = sh.querySelector('.c'); c.classList.toggle('abierto'); $('mas').textContent = c.classList.contains('abierto') ? '–' : '+'; };
  setInterval(() => { if (!$('cod').value && !$('cod').matches(':focus')) { const c = codigoDelFormulario(); if (c) $('cod').value = c; } }, 2000);

  $('bpaq').onclick = async () => {
    const codigo = $('cod').value.trim() || codigoDelFormulario();
    if (!codigo) return mostrar('Escribe el código de la licitación (o abre el formulario de oferta).');
    mostrar('Trayendo el paquete…'); habilitar(false);
    const r = await llamar({ tipo: 'paquete', codigo });
    if (!r.ok) return mostrar(`No se pudo traer el paquete: ${r.error}`);
    paquete = r.paquete; habilitar(true);
    const falta = paquete.falta?.length ? `\nFalta en LICITANK:\n- ${paquete.falta.join('\n- ')}` : '';
    mostrar([`Paquete de ${paquete.codigo} (${paquete.empresa_que_postula ?? 'sin empresa'}).`, paquete.listo_para_llenar ? 'Listo para llenar.' : 'Todavía NO está listo en LICITANK.'].join('\n') + falta);
  };
  const accion = (id, fn) => { $(id).onclick = async () => { if (!paquete) return; if (codigoDelFormulario() && codigoDelFormulario() !== paquete.codigo) return mostrar(`El formulario es de ${codigoDelFormulario()} y el paquete de ${paquete.codigo}: no se escribe nada.`); mostrar('Trabajando…'); try { mostrar(await fn()); } catch (e) { mostrar(`Error: ${e instanceof Error ? e.message : e}`); } }; };
  accion('b1', rellenarPaso1); accion('b2', rellenarPaso2); accion('b3', subirArchivos); accion('bv', verificar);
})();
