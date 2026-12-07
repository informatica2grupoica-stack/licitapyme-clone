// Firma y timbre se estampan sin el fondo blanco de la foto o del escaneo.
// Devuelve un PNG con ese fondo transparente, o null si no hay que tocar la imagen: ya trae
// transparencia, su borde no es blanco (una foto sobre fondo de color) o no se pudo leer.

const BLANCO = 235;  // desde aquí es fondo: totalmente transparente
const TINTA = 200;   // hasta aquí es trazo: queda igual. Entre medio, borde suave.

export async function quitarFondoBlanco(imagen: Buffer): Promise<Buffer | null> {
  try {
    const sharp = (await import('sharp')).default;
    const { data, info } = await sharp(imagen).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    // «Qué tan blanco» es el canal más oscuro: la tinta azul o roja tiene alguno bajo.
    const claridad = (i: number) => Math.min(data[i], data[i + 1], data[i + 2]);

    let borde = 0, bordeBlanco = 0, transparentes = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (data[i + 3] < 20) transparentes++;
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
          borde++;
          if (claridad(i) >= BLANCO) bordeBlanco++;
        }
      }
    }
    if (transparentes > width * height * 0.05 || bordeBlanco < borde * 0.8) return null;

    for (let i = 0; i < data.length; i += 4) {
      const c = claridad(i);
      if (c > TINTA) data[i + 3] = c >= BLANCO ? 0 : Math.round(data[i + 3] * (BLANCO - c) / (BLANCO - TINTA));
    }
    return await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
  } catch {
    return null;
  }
}
