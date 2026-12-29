// Banco Security, después de ingresar. Si desde Licitank se pidió llenar un pago, avisa a security-ir.js que abra el formulario.
(() => {
  const ir = () => document.dispatchEvent(new CustomEvent('licitank-ir'));
  chrome.runtime.onMessage.addListener(m => { if (m?.irSecurity) ir(); return false; });
  chrome.runtime.sendMessage({ pendienteSecurity: true }, r => { if (!chrome.runtime.lastError && r?.id) ir(); });
})();
