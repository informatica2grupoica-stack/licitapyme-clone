// app/lib/reparar-letras.ts
// Letras rotas de algunos PDF: «adjudicaciÛn», «deber· presentar», «LICITACI”N P⁄BLICA». El PDF guarda las letras en la tabla de
// Windows y se leen con la de Mac: cada letra cambia siempre por la misma, así que se puede deshacer exacto. Módulo puro.
// Solo se toca un documento que viene roto (sus palabras lo delatan): en un texto sano «·», «—» o «”» son puntuación y quedan igual.

// Mac Roman, bytes 0x80 a 0xFF, en orden.
const MAC = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';
const DE_MAC = new Map([...MAC].map((c, i) => [c, new TextDecoder('windows-1252').decode(Uint8Array.of(0x80 + i))]));
// Letras que no existen dentro de una palabra en castellano: delatan el documento.
const ROTA = /[a-zñ][ÛÌÈÒ˙](?![A-ZÁÉÍÓÚÑ])|(?<![A-Za-zÁÉÍÓÚÑÀ-ÿ])[ÛÌÈÒ˙][a-z]/g;
// Puntuación que además es una letra rota (Á=¡, É=…, Ó=”, Ñ=—, á=·, ¿=ø): solo es letra si va pegada a otra letra.
const MAYUS = 'A-ZÁÉÍÓÚÑÕ⁄';
const DUDOSA = new RegExp(`(?<=[${MAYUS}])[¡…”—](?=[${MAYUS}])|(?<![A-Za-z${MAYUS}])[¡…”](?=[${MAYUS}]{2})|(?<=[A-Za-zÛÌÈÒ˙])·|·(?=[a-z])|ø(?=[A-Za-z])`, 'g');
const SEGURA = /[ÛÌÈÒ˙Õ⁄∫∞™]|(?<=[A-Za-z])¸|¸(?=[a-z])/g;

function repararRenglon(t: string): string {
  // Un renglón sano dentro de un documento roto (página escaneada, timbre): no se toca.
  if (/[áéíóúñ]/.test(t) && !t.match(ROTA)) return t;
  return t.replace(/(?<=[A-Z])\.\.\.(?=[A-Z]{2})/g, 'É').replace(DUDOSA, c => DE_MAC.get(c) ?? c).replace(SEGURA, c => DE_MAC.get(c) ?? c);
}

/** Devuelve el texto con las letras en su lugar. Un texto sano vuelve idéntico. */
export function repararLetras(texto: string): string {
  if (!texto) return texto;
  // Fórmulas de evaluación («푷풖풏풕풐풔» = «Puntos»): letras matemáticas a las que se les perdió la mitad del código.
  let t = texto.replace(/[\ud400-\ud7ff]/g, c => String.fromCodePoint(0x10000 + c.charCodeAt(0)).normalize('NFKC'));
  // «licitaciÃ³n»: UTF-8 leído como Windows.
  t = t.replace(/[ÂÃ][\u0080-\u00bf]/g, p => String.fromCharCode(((p.charCodeAt(0) & 0x1f) << 6) | (p.charCodeAt(1) & 0x3f)));
  // «˙» y «¸» llegan a veces descompuestas como espacio + tilde suelta: «p ̇blico» = «público».
  const junto = t.replace(/ \u0307/g, '˙').replace(/ \u0327/g, '¸');
  if ((junto.match(ROTA)?.length ?? 0) < 3) return t;
  return junto.split('\n').map(repararRenglon).join('\n');
}
