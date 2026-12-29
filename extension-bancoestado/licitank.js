// Dentro de Licitank: avisa que la extensión está instalada y recibe el botón «Llenar en Security» de «Pagos por hacer».
// Solo pasa el número del pago: los datos los lee la extensión de Licitank, con la sesión de la persona.
(() => {
  document.documentElement.dataset.extensionBancos = chrome.runtime.getManifest().version;
  window.addEventListener('message', e => {
    if (e.source !== window || e.origin !== location.origin || !Number.isInteger(e.data?.licitankLlenarSecurity)) return;
    try { chrome.runtime.sendMessage({ abrirSecurity: e.data.licitankLlenarSecurity }); } catch { delete document.documentElement.dataset.extensionBancos; }
  });
})();
