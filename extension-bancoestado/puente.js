// Pasa lo que la persona manda desde el panel (página del banco) al proceso de la extensión, y devuelve la respuesta.
window.addEventListener('message', e => {
  if (e.source !== window || e.origin !== location.origin || e.data?.licitank !== 'enviar') return;
  const responder = r => window.postMessage({ licitank: 'respuesta', ...r }, location.origin);
  try {
    chrome.runtime.sendMessage({ transferencias: e.data.transferencias }, r => responder(r ?? { ok: false, error: 'La extensión se actualizó: recarga la página del banco.' }));
  } catch { responder({ ok: false, error: 'La extensión se actualizó: recarga la página del banco.' }); }
});
