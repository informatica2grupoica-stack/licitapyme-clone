// Pasa lo que la persona manda desde el panel (página del banco) al proceso de la extensión, y devuelve la respuesta.
window.addEventListener('message', e => {
  if (e.source !== window || e.origin !== location.origin || e.data?.licitank !== 'enviar') return;
  // Solo justo después de un clic real de la persona: un mensaje fabricado por código no envía nada.
  let clic = navigator.userActivation?.isActive;
  try { clic ||= window.top.navigator.userActivation.isActive; } catch { /* marco de otro origen */ }
  if (!clic) return;
  const responder = r => window.postMessage({ licitank: 'respuesta', ...r }, location.origin);
  try {
    chrome.runtime.sendMessage({ transferencias: e.data.transferencias }, r => responder(r ?? { ok: false, error: 'La extensión se actualizó: recarga la página del banco.' }));
  } catch { responder({ ok: false, error: 'La extensión se actualizó: recarga la página del banco.' }); }
});
