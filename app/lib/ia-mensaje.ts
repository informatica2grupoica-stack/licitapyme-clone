// app/lib/ia-mensaje.ts
// Los errores de la IA llegan en inglés y con nombres de modelos («Connection error.», «Kimi no pudo leerlo… glm-4.7…»). A la persona se le
// dice qué pasó y qué hacer; el detalle técnico queda en la BD y en el log del servidor. Un error que ya está escrito para la persona no se toca.
export function textoErrorIA(msg: string): string {
  const prefijo = msg.match(/^No se pudo completar la comparación técnica: /)?.[0];   // lo antepone el comparador al error crudo de la IA
  if (prefijo) { const m = textoErrorIA(msg.slice(prefijo.length)); return m === msg.slice(prefijo.length) ? msg : `No se pudo comparar el ítem. ${m}`; }
  const deModelo = /\b(kimi|glm|gpt|deepseek|gemini|claude|openai|moonshot|zhipu|z\.ai)\b/i.test(msg);
  if (/filtro de contenido|unsafe or sensitive content/i.test(msg)) return 'La IA rechazó este documento por error de su filtro de contenido. Vuelve a intentarlo en unos minutos.';
  if (/insufficient (balance|quota|credit)|sin saldo|cuenta no tiene saldo|\b1113\b/i.test(msg)) return 'La IA no tiene saldo disponible. Avísale a un administrador.';
  if (/^(connection error|fetch failed|terminated)\b/i.test(msg.trim()) || (deModelo && /connection error|fetch failed|ECONN\w+|ENOTFOUND|socket hang up/i.test(msg)))
    return 'No hay conexión con la IA en este momento. Vuelve a intentarlo en unos minutos.';
  if (/^(timeout:|request timed out)/i.test(msg.trim()) || (deModelo && /time(d )?\s?out|aborted/i.test(msg))) return 'La IA tardó demasiado en responder. Vuelve a intentarlo en unos minutos.';
  if (deModelo || /el modelo no devolvió una respuesta interpretable/i.test(msg)) return 'La IA no pudo terminar esta tarea. Vuelve a intentarlo en unos minutos.';
  return msg;
}
