// Abre «Transferir en línea a terceros» en el menú de Security: solo toca esos dos enlaces y no sale de una transferencia en el paso 2.
// Corre como parte de la página (world MAIN) porque Chrome no deja que una extensión active enlaces «javascript:».
(() => {
  const pausa = ms => new Promise(r => setTimeout(r, ms));
  const documentos = (w = window, lista = []) => { for (let i = 0; i < w.frames.length; i++) { try { lista.push(w.frames[i].document); documentos(w.frames[i], lista); } catch { /* marco de otro sitio */ } } return lista; };
  const visible = sel => documentos().some(d => d.querySelector('#no-preestablecidas-tab ' + sel)?.offsetParent);
  const tocar = async texto => {
    for (let i = 0; i < 40; i++) {
      for (const d of documentos()) {
        const a = [...d.querySelectorAll('a')].find(x => x.textContent.replace(/\s+/g, ' ').trim() === texto);
        if (a) { a.click(); return true; }
      }
      await pausa(500);
    }
    return false;
  };
  let yendo = false;
  document.addEventListener('licitank-ir', async () => {
    if (yendo || visible('#Monto') || visible('#enviar-paso-2')) return;   // ya está en el formulario: sigue security.js
    yendo = true;
    try { if (await tocar('Transferencias')) await tocar('Transferir en línea a terceros'); } finally { yendo = false; }
  });
})();
