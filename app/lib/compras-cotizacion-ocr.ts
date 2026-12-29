// app/lib/compras-cotizacion-ocr.ts
// LECTURA AUTOMÁTICA DE COTIZACIONES (spec §8.2: "de cada cotización se extrae: precio, SKU,
// producto, precio unitario, dirección de bodega, plazo de entrega y ficha técnica"). Hasta acá,
// subir un PDF/imagen solo lo guardaba como respaldo — nadie leía el contenido; el encargado tenía
// que tipear todo a mano igual, aunque el documento ya trajera esos datos.
//
// Usa el MISMO motor GLM-OCR que ya lee bases y documentos en el resto del proyecto
// (app/lib/zai-ocr.ts) — no se agrega ningún proveedor nuevo.
//
// REGLA DE ORO: esto solo PROPONE valores para los campos que el usuario dejó vacíos. Nunca pisa
// lo que alguien tipeó a mano (mismo criterio que "la ficha del catálogo manda sobre el texto
// suelto" en compras-auditor.ts) y, si la IA no está segura de un dato, lo deja en null — no
// inventa (feedback_datos_reales_nunca_inventados: "un default también desactiva los gates").
import { transcribirArchivo, leidoDeImagen, tipoDeArchivo } from '@/app/lib/lectura-archivo';
import { transcribirConVision } from '@/app/lib/lectura-vision';
import { MAX_TEXTO_COTIZACION, textoParaGuardar, turnoDeRevision, precioRebajado, completarProductos } from '@/app/lib/lectura-verificar';
import { crearChatIA as crearChatIABase, KIMI_CON_RESPALDO_GLM } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
import { lectorClaudeActivo, leerConClaude as leerConClaudeBase } from '@/app/lib/lector-claude';
const crearChatIA = conModuloIA('compras', crearChatIABase);
const leerConClaude = conModuloIA('compras', leerConClaudeBase, 'lector');
import { parseJsonIA } from '@/app/lib/json-ia';
import { AVISO_LECTURA_INCOMPLETA } from '@/app/lib/carga-masiva-core';
import { juntarMilesConEspacio, normalizarLineas, tablaDeLineas, proveedorDesdeTexto, proveedorDesdeCorreo, esEmpresaPropia, numeroDeTexto, descuentoPctDelTexto, descuentoMontoDelTexto, descuentoGlobalPorAplicar, type LineaCotizacion } from '@/app/lib/compras-cotizacion-lineas';
import { marcarLineasEnDolares } from '@/app/lib/compras-cotizacion-dolares-core';
import { empresasPropias } from '@/app/lib/auditor-compras-datos';
import pool from '@/app/lib/db';
import { conCupo } from '@/app/lib/cupo-ia';
import { ivaIncluidoDelTexto, vigenciaDelTexto, incluyeFleteDelTexto, minimoDeVentaDelTexto, precioONull, textoLegible } from '@/app/lib/compras-cotizacion-lectura';

export interface DatosExtraidosCotizacion {
  proveedorNombre: string | null; proveedorRut: string | null;
  // `precioUnitario` es el BRUTO (antes de descuento) tal como aparece en la línea del producto —
  // mismo criterio de siempre, "lo que dice el documento". `descuentoPct`, si el documento trae un
  // descuento explícito sobre el subtotal (caso real, 14-sep-2026: cotización de Trotec Chile con
  // "Descuento 4%"), para que quien registre la cotización vea el precio NETO real ya calculado en
  // vez de tener que restarlo a mano.
  precioUnitario: number | null; precioTotal: number | null; descuentoPct: number | null; moneda: string | null;
  // Monto de flete/despacho que el proveedor cobra APARTE, si el documento lo desglosa como línea
  // propia (caso real, 14-sep-2026: "si pongo no incluye flete es porque nos cobran el flete pero
  // no me deja poner cuánto es") — sin esto, el sistema le aplicaba un flete interno GENÉRICO
  // ($40.000, spec §8.10.2) a cualquier cotización marcada "no incluye flete", aunque el documento
  // ya dijera el monto real que cobra el proveedor.
  fleteMonto: number | null;
  plazoEntregaTexto: string | null; direccionBodega: string | null;
  // Pedido explícito del usuario (15-sep-2026): "si yo subo la cotización tiene que poder decirme
  // algo... sobre todo si esa cotización tiene información más allá de los precios del producto,
  // algunos traen más cosas, pero solo algunos" — garantía ofrecida, condiciones de pago, vigencia
  // de la oferta, certificaciones, servicio postventa, etc. Antes existía un solo campo `notas` de
  // UNA frase que la pantalla nunca mostraba (se extraía y se tiraba); ahora es una LISTA — un
  // documento puede traer varias cosas distintas — y sí se muestra (ver leerArchivo en
  // AuditorComprasCard.tsx). Vacío si el documento de verdad no trae nada más allá de precio/plazo.
  notasAdicionales: string[];
  // El texto transcrito completo del documento (no solo los campos estructurados de arriba).
  // Existe para cotizaciones de VARIOS ítems (spec §8.6-§8.8): esos campos solo describen "el
  // producto principal" — sin el texto completo, homologarCotizacionIA (compras-auditor.ts) no
  // tiene de dónde sacar los otros 29 ítems de una cotización de 30, y quedaba obligando a
  // retipear a mano lo que el documento ya traía. Se usa SOLO para rellenar `descripcionLibre`
  // cuando el usuario la dejó vacía — mismo criterio de "propone, nunca pisa" del resto del módulo.
  textoCompleto: string | null;
  // Lo que el documento dice y antes se leía pero no se usaba (auditoría 07-oct-2026). Todos null si el documento calla.
  /** true = los precios del documento YA incluyen IVA (hay que pasarlos a neto). */
  ivaIncluido: boolean | null;
  /** YYYY-MM-DD hasta cuándo vale la oferta (explícita, o emisión + días de validez). */
  vigenciaAt: string | null;
  /** true = despacho/flete incluido; false = no incluido. */
  incluyeFlete: boolean | null;
  /** Cantidad mínima de venta, si el proveedor la exige (> 1). */
  minimoVenta: number | null;
  /** Líneas del documento leídas Y verificadas contra su texto y su aritmética (compras-cotizacion-lineas.ts). */
  lineas: LineaCotizacion[];
  /** true/false = las líneas suman (o no) el neto del documento; null = no se pudo comprobar. */
  lineasCuadran: boolean | null;
  /** Avisos de la lectura para mostrar a quien revisa (datos que no cuadran, precios descartados). */
  avisosLectura: string[];
}

/** Caso real (09-sep-2026, cotización de Unisource): la IA leyó "2.052,00" (formato chileno) como
 *  2.05 — un error de separador de miles/decimales que el precioTotal (bien leído, 8.243) permite
 *  detectar sin volver a llamar a la IA: si hay cantidad, precioUnitario × cantidad debería
 *  aproximarse al precioTotal. Cuando no cuadra ni de cerca, el precioUnitario no es confiable —
 *  se anula (null) en vez de usarse mal: mejor pedirle al encargado que lo tipee que dejar pasar un
 *  precio equivocado a los escenarios y el margen (feedback_no_inventar_datos_parser).
 *
 *  10-sep-2026 — el MISMO documento volvió a fallar de la MISMA forma: esta vez la IA no devolvió
 *  `cantidadPrincipal`, así que el chequeo de arriba nunca corría (early return) y el "2.05" pasó
 *  igual. Se agrega un segundo resguardo que NO depende de la cantidad: un precio unitario que es
 *  una fracción minúscula del total (más de 10 veces menor) es sospechoso sea cual sea la cantidad
 *  — nadie compra >10 unidades a un precio que ni se acerca al total sin que aparezca también una
 *  cantidad grande explícita. Mejor pedir confirmación humana que dejar pasar el mismo bug dos veces. */
function precioUnitarioConfiable(
  precioUnitario: number | null, precioTotal: number | null, cantidad: number | null,
): number | null {
  if (precioUnitario == null) return null;
  if (precioTotal == null) return precioUnitario;

  if (cantidad && cantidad > 0) {
    const esperado = precioUnitario * cantidad;
    // Tolerancia amplia (30%): despacho, descuentos u otros ítems de la cotización pueden mover el
    // total sin que el precio unitario esté mal. Lo que se busca es un desfase de ORDEN DE MAGNITUD.
    const razon = esperado > precioTotal ? esperado / precioTotal : precioTotal / esperado;
    return razon > 3 ? null : precioUnitario;
  }

  // Sin cantidad confiable: chequeo más laxo, pero sigue atajando el error de orden de magnitud.
  if (precioUnitario > precioTotal) return null; // un ítem no puede costar más que el total del documento
  if (precioTotal / precioUnitario > 10) return null; // implicaría >10 unidades sin que la IA haya visto esa cantidad
  return precioUnitario;
}

/** Caso real (15-sep-2026, cotización de Zhengzhou Meiwo — proveedor chino): la factura decía
 *  clarísimo "Transportation fee by air to Santiago airport with insurance 1400" (US$1.400 de
 *  flete sobre un producto de US$16.000), pero la IA de extracción devolvió fleteMonto=500.000 —
 *  31 VECES el precio del producto. Al convertir a CLP con el tipo de cambio ($957,53), ese error
 *  se infló a $478.765.000 y voló los escenarios del Auditor de Compras a casi $500 millones.
 *  Mismo criterio que `precioUnitarioConfiable`: un flete no puede razonablemente costar más que
 *  el producto mismo (ni por asomo un orden de magnitud más) — si lo hace, es casi seguro un error
 *  de lectura, no un flete real. Mejor pedir que se tipee a mano que dejar pasar un número
 *  disparatado a los escenarios y al cuadro comparativo. */
function fleteMontoConfiable(
  fleteMonto: number | null, precioTotal: number | null, precioUnitario: number | null,
): number | null {
  if (fleteMonto == null) return null;
  const referencia = precioTotal ?? precioUnitario;
  if (referencia == null || referencia <= 0) return fleteMonto; // sin nada con qué comparar
  if (fleteMonto / referencia > 10) return null; // orden de magnitud, mismo umbral que el precio unitario
  return fleteMonto;
}

/** Caso real (14-oct-2026, negocio 1120, oferta italiana de CFC srl): el PDF digital parte los dígitos con
 *  espacios ("€ 1 5 .9 60 ,00" = €15.960,00; "€ 2 3.470, 00"). La IA no pudo leer el precio y tomó el único número
 *  limpio, el transporte "€ 710 , 00", como precio del producto. Se juntan solo los montos precedidos por un
 *  símbolo de moneda y solo si hay fragmentos claramente partidos (≤2 caracteres o con separador pegado), para no
 *  fusionar un "$ 1.200 3 unidades" legítimo. */
function juntarMontosPartidos(texto: string): string {
  return texto.replace(/(US\$|[€$])[ \t]*((?:[\d.,]+[ \t]+)+[\d.,]+)/g, (m, simbolo: string, resto: string) => {
    const t = resto.split(/[ \t]+/);
    const partido = t[0].length <= 2 || /[.,]$/.test(t[0]) || /^[.,]/.test(t[1]);
    return partido ? `${simbolo} ${t.join('')}` : m;
  });
}

/** Comentario de la IA sobre quién emite («no se identifica como emisor con certeza», 622): sobra si el proveedor ya quedó puesto. */
const DUDA_DEL_EMISOR = /\b(?:emisor|proveedor)\b.*\bno (?:se|queda)\b.*(?:certeza|identific)|\bno se (?:identifica|asigna) como (?:emisor|proveedor)\b/i;

/** Respaldo determinístico (regex, no IA) para el flete — mismo criterio que el descuento: solo
 *  dispara si el documento trae una etiqueta explícita de flete/despacho seguida de un monto.
 *  Nunca asume que hay flete solo porque el retiro es en bodega del proveedor — eso sería inventar
 *  un cargo que el documento no dice (feedback_no_inventar_datos_parser).
 *
 *  CASO REAL (15-sep-2026, cotización italiana de Eter srl): "Spedizione 427,00 €" nunca se
 *  detectó — el regex solo conocía las palabras en español. Se agregan sus equivalentes en
 *  inglés/italiano (los idiomas más comunes en cotizaciones de proveedores extranjeros); no es
 *  exhaustivo para cualquier idioma, pero cubre los casos reales vistos hasta ahora. */
function fleteMontoDelTexto(texto: string): number | null {
  const m = texto.match(/(?:flete|despacho|env[ií]o|spedizione|shipping|freight)\s*[:\-]?\s*[€$]?\s*([\d.,]{3,})/i);
  if (!m) return null;
  // Formato chileno/italiano: punto de miles, coma decimal — se limpia igual que parsearMontoCL.
  const limpio = m[1].replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const monto = Number(limpio);
  return Number.isFinite(monto) && monto > 0 ? Math.round(monto) : null;
}

/** Respaldo determinístico (regex, no IA) para la moneda: el mismo documento que falló en el
 *  precio unitario también le hizo perder a la IA la etiqueta "5.- TIPO MONEDA: DOLAR" — que
 *  SÍ está literal en el texto transcrito. No reemplaza a la IA (sigue siendo la fuente principal,
 *  entiende contexto que un regex no), pero sirve de segunda opinión barata cuando la IA no
 *  devolvió nada: si el texto trae una etiqueta de moneda explícita, se usa esa. */
function monedaDelTexto(texto: string): 'USD' | 'EUR' | 'CLP' | null {
  const cerca = texto.match(/(?:TIPO\s+MONEDA|MONEDA|CURRENCY|VALUTA)\s*[:\-]?\s*([A-ZÁÉÍÓÚÑ$€]+)/i);
  const candidato = (cerca?.[1] || '').toUpperCase();
  if (/USD|D[OÓ]LAR/.test(candidato)) return 'USD';
  if (/EUR|EURO/.test(candidato)) return 'EUR';
  if (/CLP|PESO/.test(candidato)) return 'CLP';
  // Sin etiqueta explícita cerca de "moneda": buscar el símbolo/código suelto en el documento como
  // última pista, pero solo si NO aparece también un signo "$"/"CLP" claro de peso chileno, para
  // no adivinar cuando el documento es ambiguo. El símbolo € es inequívoco (ninguna otra moneda que
  // lee este sistema lo usa) — caso real, 15-sep-2026: cotización italiana de Eter srl, "10.573,00
  // €" sin ninguna etiqueta "MONEDA"/"CURRENCY" en ningún lado del documento.
  if (/€/.test(texto)) return 'EUR';
  if (/\bUSD\b|US\$/.test(texto) && !/\bCLP\b/.test(texto)) return 'USD';
  return null;
}

const SYS_EXTRACCION = `Eres un asistente que lee cotizaciones de proveedores (PDF o imagen, ya transcritas a texto) para una empresa chilena que compra productos adjudicados en licitaciones públicas.

Del texto que te paso, extrae SOLO lo que esté explícito y sea inequívoco:
- proveedorNombre: nombre o razón social del proveedor que EMITE la cotización (no el destinatario). El emisor es quien tiene el membrete/logo, quien factura ("Razón social" en DATOS DE FACTURACIÓN, datos bancarios para el pago). Las filas rotuladas "Cliente", "Señor(es)", "Sr(es)" o "Para" son el COMPRADOR, nunca el proveedor. Una fila "Empresa" también es el comprador, salvo que traiga su RUT, no sea una de NUESTRAS empresas y el documento no muestre otro emisor: ahí es el proveedor. NUESTRAS empresas (los compradores) son: {{PROPIAS}} — jamás las devuelvas como proveedor.
- proveedorRut: RUT del proveedor, formato XX.XXX.XXX-X si aparece.
- precioUnitario: precio unitario del producto principal, en número (sin símbolo de moneda ni puntos de miles). Si el documento muestra una tabla con "Unitario"/"Unitario Neto" por un lado y un descuento aplicado DESPUÉS sobre el subtotal, usa el precio unitario de la TABLA (antes del descuento) — el descuento se extrae aparte, en descuentoPct.
- precioTotal: precio total de la cotización, en número (el que corresponda ANTES del descuento — el mismo subtotal que multiplicarías por precioUnitario × cantidad).
- cantidadPrincipal: la cantidad del producto principal en la línea de ese precio unitario (ej. "4,00" → 4), si aparece. Sirve para verificar que precioUnitario × cantidadPrincipal cuadre con precioTotal — sin ella no se puede validar el precio unitario.
- descuentoPct: si el documento aplica un descuento porcentual explícito sobre el subtotal (ej. "Descuento 4%", "Dscto. 10%"), el número solo (4, 10...). Si el descuento viene solo como monto fijo, o no hay descuento, usa null — no lo calcules ni lo adivines desde otros campos.
- descuentoMonto: si el documento imprime el MONTO del descuento global (ej. "Descuento: -$920.448"), ese número sin signo; si no, null.
- fleteMonto: si el documento cobra flete/despacho/envío/transporte como una línea de costo APARTE con un monto explícito, ese número — en CUALQUIER idioma en que venga la cotización (ej. "Flete: $50.000", "Despacho $30.000", "Envío $25.000", "Shipping: $1,400", "Transportation fee: $1,400", "Spedizione 427,00 €"). Los proveedores extranjeros cotizan en su propio idioma; no te limites a las palabras en español. Si el documento dice que el despacho está incluido en el precio, o no menciona flete para nada, usa null — no inventes un monto ni asumas que hay flete porque el retiro es en bodega del proveedor.
- moneda: "CLP", "USD", "EUR" u otra si se indica explícitamente; si no dice nada, usa "CLP".
- plazoEntregaTexto: el plazo de entrega tal como lo describe el documento (ej. "15 días hábiles").
- direccionBodega: dirección de despacho/bodega del proveedor, si aparece.
- notasAdicionales: LISTA de datos o condiciones relevantes que el documento menciona y que NO calzan en ninguno de los campos anteriores — ej. garantía ofrecida ("Garantía: 12 meses"), condiciones/plazo de pago ("Pago: 30 días fecha factura"), vigencia de la oferta ("Válida por 15 días"), certificaciones, incluye instalación/capacitación, servicio técnico o postventa, mínimo de compra, forma de pago exigida, etc. Cada elemento de la lista es UNA frase corta y concreta, tal como la dice el documento (no la inventes ni la generalices). Si el documento de verdad no trae nada más allá de precio/plazo/flete, usa una lista vacía — no fuerces algo solo por rellenar.

FORMATO DE NÚMEROS CHILENO/LATINOAMERICANO — el documento casi siempre usa PUNTO como separador de
MILES y COMA como separador DECIMAL (al revés que en inglés): "2.052,00" es DOS MIL CINCUENTA Y DOS
(2052.00), NO dos coma cero cinco. "8.243,00" es OCHO MIL DOSCIENTOS CUARENTA Y TRES (8243.00). No
confundas un punto de miles con un punto decimal.

MONEDA — revisa TODO el documento, incluyendo tablas chicas de "condiciones comerciales" o pie de
página, no solo el encabezado. Busca explícitamente una etiqueta de tipo "TIPO MONEDA", "MONEDA",
"CURRENCY", "VALUTA" y frases como "DOLAR"/"DÓLAR"/"USD"/"US$" (→ moneda: "USD"), "EURO"/"EUR"/"€"
(→ moneda: "EUR") o "PESO"/"PESOS CHILENOS"/"CLP" (→ moneda: "CLP"). El símbolo € por sí solo (sin
ninguna etiqueta "moneda"/"currency" cerca, como en muchas facturas europeas que solo ponen "€"
junto a cada monto) ya es suficiente para moneda: "EUR" — no hace falta una etiqueta explícita
además del símbolo. Un documento puede mostrar precios en una moneda extranjera aunque el proveedor
tenga nombre chileno o viceversa — no asumas CLP solo por el idioma o el domicilio, mira los montos.

- precioUnitario / precioTotal: si el documento NO trae un precio (dice "consultar", "a convenir", "cotizar" o el monto es 0), usa null — nunca 0.

Si un dato no aparece con certeza, usa null — NUNCA inventes ni asumas un valor.

- lineas: TODAS las líneas de productos de la tabla, una por producto, tal como las imprime el documento (no inventes ni agrupes): {"descripcion":<texto>,"cantidad":<número>,"unidad":<la unidad de medida TAL COMO la imprime el documento: columna UMED / U.M. / Unidad — "MT.", "KG.", "UND", "BOLS", "ROLL", "PLS", "CJ", "LT"… o null si no hay>,"precioUnitario":<número>,"descuentoPct":<número o null>,"total":<total de ESA línea tal como aparece impreso>}. La línea se lee EXACTA: cantidad en esa unidad × precio por esa unidad = total (140 MT × $2.000 el metro = $280.000; 100 BOLS × $2.500 la bolsa = $250.000). No conviertas unidades ni cambies la cantidad: copia lo impreso. "descripcion" lleva marca + modelo/código + descripción de ESA línea (y el título del producto si la tabla lo trae sobre la fila), SIN la cantidad pegada al inicio: la cantidad va solo en "cantidad". "precioUnitario" es el unitario de la línea (si hay columna "P. c/Desc." o similar, ese). Si la tabla trae DOS columnas de precio según la forma de pago ("TARJETAS" / "EFECTIVO" o "TRANSFERENCIA", "CRÉDITO" / "CONTADO"), usa SIEMPRE la de efectivo/transferencia/contado en TODAS las líneas (la empresa paga por transferencia) y que "total" sea cantidad × ese mismo precio; nunca mezcles columnas entre líneas. Si una línea no trae un dato, null. No incluyas filas de subtotal, IVA, flete ni totales.
- totalNetoDocumento: el neto FINAL impreso en el documento: la cifra que queda justo antes de sumar el IVA (ya con el descuento global restado y el flete sumado, si el documento los trae), en número; null si no aparece. Si el documento no muestra neto sino solo un total con IVA, null — no lo calcules.

Responde SOLO JSON: {"proveedorNombre":<string o null>,"proveedorRut":<string o null>,"precioUnitario":<número o null>,"precioTotal":<número o null>,"cantidadPrincipal":<número o null>,"descuentoPct":<número o null>,"descuentoMonto":<número o null>,"fleteMonto":<número o null>,"moneda":<string o null>,"plazoEntregaTexto":<string o null>,"direccionBodega":<string o null>,"totalNetoDocumento":<número o null>,"lineas":[{"descripcion":"","cantidad":0,"unidad":null,"precioUnitario":0,"descuentoPct":null,"total":0}],"notasAdicionales":[<string, ...>]}`;

/** Lee un archivo de cotización (PDF por URL pública, imagen por buffer) y extrae los campos que
 *  la spec pide (§8.2). Devuelve todo en null si el OCR no logró transcribir nada legible — nunca
 *  se le pasa texto vacío a la IA para que no "complete" con una adivinanza. */
/** true si el texto de un PDF no muestra ningún precio ni palabra de tabla de cotización: el membrete es texto pero la tabla es una
 *  imagen pegada (caso INSTRU PRODUCTOS, 16-nov). Un texto con «$ 123», «total», «neto», «cantidad», «precio» ya trae su tabla. */
export function textoPdfSinPrecios(t: string): boolean {
  return !/(\$|US\$|USD|€|EUR)\s?\d/i.test(t) && !/\b(sub ?total|neto|total|cantidad|cant\.|precio|p\. ?unit)\b/i.test(t);
}

export async function extraerDatosCotizacionDeDocumento(
  archivoUrl: string, buffer: Buffer, mimeType: string,
): Promise<DatosExtraidosCotizacion | null> {
  // La lectura de cada formato vive en lectura-archivo.ts, compartida con el Auditor. Si no se puede leer lanza ErrorLectura
  // con el motivo en castellano: antes devolvía null y la cotización quedaba «(por completar)» sin que nadie supiera por qué.
  const nombre = decodeURIComponent(archivoUrl.split('?')[0].split('/').pop() || 'cotizacion');
  const archivo = { buffer, nombre, mime: mimeType, url: archivoUrl };
  const leido = await transcribirArchivo(archivo, { faltanDatos: textoPdfSinPrecios, modulo: 'compras' });
  let texto = juntarMilesConEspacio(juntarMontosPartidos(leido.texto));

  try {
    const propias = await empresasPropias();
    const sistema = SYS_EXTRACCION.replace('{{PROPIAS}}', propias.nombres.length ? propias.nombres.map((n, i) => `${n}${propias.ruts[i] ? ` (RUT ${propias.ruts[i]})` : ''}`).join('; ') : '(no registradas)');
    const mensajes = [{ role: 'system', content: sistema }, { role: 'user', content: texto.slice(0, MAX_TEXTO_COTIZACION) }];
    let conClaude = lectorClaudeActivo();
    const unaVez = async (msgs: Array<{ role: string; content: string }>) => {
      if (conClaude) {
        try {
          const c = (await leerConClaude(msgs, { archivo: buffer })).choices[0];
          return { crudo: c.message.content, json: (parseJsonIA(c.message.content) || null) as any, cortada: c.finish_reason === 'length' };
        } catch (e) { conClaude = false; console.warn(`[compras-cotizacion-ocr] Claude no pudo leer «${nombre}», se lee con Kimi:`, String(e).slice(0, 200)); }
      }
      const completion: any = await conCupo('compras-lectura', 3, () => crearChatIA({
        messages: msgs,
        // Una cotización larga necesita más salida; el razonamiento de Kimi gasta del mismo presupuesto que el JSON.
        temperature: 0, stream: false, max_tokens: texto.length > 12_000 ? 24_000 : 10_000,
        response_format: { type: 'json_object' }, _esfuerzoKimi: 'low',
      } as any, KIMI_CON_RESPALDO_GLM));
      const crudo = String(completion.choices?.[0]?.message?.content ?? '');
      return { crudo, json: (parseJsonIA(crudo) || null) as any, cortada: completion.choices?.[0]?.finish_reason === 'length' };
    };
    // Una cotización muy larga llega cortada y el reparador de JSON la hacía pasar por completa: se piden las líneas que siguen hasta tenerlas todas.
    let incompleta = false;
    const preguntar = async (msgs: Array<{ role: string; content: string }>) => {
      const r = await unaVez(msgs);
      if (!r.cortada || !Array.isArray(r.json?.lineas) || r.json.lineas.length < 2) return r;
      try {
        r.json.lineas = await completarProductos<any>({ productos: r.json.lineas, cortada: true }, async leidas => {
          const sig = await unaVez([...msgs, { role: 'user', content: `Tu respuesta anterior se cortó por largo. Ya tengo las primeras ${leidas.length} líneas del documento, en orden; la última es «${String(leidas[leidas.length - 1]?.descripcion ?? '').slice(0, 160)}». Responde el mismo JSON, pero en "lineas" pon SOLO las que vienen después de esa, sin repetir ninguna.` }]);
          for (const k of Object.keys(sig.json ?? {})) if (k !== 'lineas' && r.json[k] == null) r.json[k] = sig.json[k];
          return { productos: Array.isArray(sig.json?.lineas) ? sig.json.lineas : [], cortada: sig.cortada || !sig.json };
        });
      } catch (e) { incompleta = true; console.warn(`[compras-cotizacion-ocr] «${nombre}» quedó incompleta:`, String(e).slice(0, 200)); }
      return r;
    };
    let primera_ = await preguntar(mensajes);
    let parsed: any = primera_.json || {};
    const revisar = (p: any, doc = texto) => normalizarLineas(p.lineas, doc, numeroDeTexto(p.totalNetoDocumento), {
      descuentoPct: Number(p.descuentoPct) > 0 ? Number(p.descuentoPct) : descuentoPctDelTexto(texto),
      fleteMonto: Number(p.fleteMonto) > 0 ? Number(p.fleteMonto) : fleteMontoDelTexto(texto),
      descuentoMonto: numeroDeTexto(p.descuentoMonto) ?? descuentoMontoDelTexto(texto),
    });
    // SEGUNDA PASADA solo si algo no cuadra: se le dice qué falló. Se adopta únicamente si queda mejor que la primera.
    const antes = revisar(parsed);
    const problemas = !primera_.json ? ['La respuesta no era un JSON válido.']
      : antes.avisos.filter(a => /no aparece|no cuadra/i.test(a));
    if (problemas.length) {
      try {
        const segunda = await preguntar([...mensajes, ...turnoDeRevision(primera_.crudo, problemas)]);
        if (segunda.json) {
          const despues = revisar(segunda.json);
          const malos = (r: typeof antes) => r.avisos.filter(a => /no aparece|no cuadra/i.test(a)).length;
          if (!primera_.json || (despues.lineas.length >= antes.lineas.length && (malos(despues) < malos(antes) || (despues.cuadra === true && antes.cuadra !== true)))) parsed = segunda.json;
        }
      } catch (e) { console.warn('[compras-cotizacion-ocr] segunda pasada falló:', String(e).slice(0, 150)); }
    }
    // Si salió de una imagen y sigue sin cuadrar (o sin ninguna línea), se MIRA la hoja con visión: el error puede estar en el OCR.
    const actual = revisar(parsed);
    const malas = (r: typeof antes) => r.avisos.filter(a => /no aparece|no cuadra/i.test(a)).length;
    if (leidoDeImagen(leido.metodo) && (actual.cuadra === false || malas(actual) > 0 || actual.lineas.length === 0)) {
      const tipo = tipoDeArchivo(archivo);
      if (tipo === 'pdf' || tipo === 'imagen') {
        const visto = juntarMilesConEspacio(juntarMontosPartidos(await transcribirConVision(buffer, { esPdf: tipo === 'pdf', mime: mimeType.startsWith('image/') ? mimeType : undefined, modulo: 'compras' })));
        if (visto.length >= 50) {
          try {
            const otra = await preguntar([mensajes[0], { role: 'user', content: visto.slice(0, MAX_TEXTO_COTIZACION) }]);
            if (otra.json) {
              const r = revisar(otra.json, visto);
              if (r.lineas.length >= actual.lineas.length && (r.cuadra === true && actual.cuadra !== true || r.lineas.length > actual.lineas.length && malas(r) <= malas(actual) || malas(r) < malas(actual))) { parsed = otra.json; texto = visto; }
            }
          } catch (e) { console.warn('[compras-cotizacion-ocr] relectura con visión falló:', String(e).slice(0, 150)); }
        }
      }
    }
    // Capturas de tienda: rige el precio de oferta, no el tachado (caso real 18-dic-2026: cuna $97.999 tachado, $91.139 vigente).
    parsed.precioUnitario = precioRebajado(parsed.precioUnitario, texto);
    parsed.precioTotal = precioRebajado(parsed.precioTotal, texto);
    if (Array.isArray(parsed.lineas)) parsed.lineas = parsed.lineas.map((l: any) => ({ ...l, precioUnitario: precioRebajado(l?.precioUnitario, texto), total: precioRebajado(l?.total, texto) }));
    // Number(null) es 0 y "consultar precio" volvía como $0 (auditoría 07-oct-2026): un 0 es "sin precio", no un precio.
    const precioUnitario = precioONull(parsed.precioUnitario == null ? null : Number(parsed.precioUnitario));
    const precioTotal = precioONull(parsed.precioTotal == null ? null : Number(parsed.precioTotal));
    const cantidadPrincipal = Number.isFinite(Number(parsed.cantidadPrincipal)) ? Number(parsed.cantidadPrincipal) : null;
    const descuentoPct = Number.isFinite(Number(parsed.descuentoPct)) && Number(parsed.descuentoPct) > 0
      ? Number(parsed.descuentoPct) : descuentoPctDelTexto(texto);
    const fleteMonto = Number.isFinite(Number(parsed.fleteMonto)) && Number(parsed.fleteMonto) > 0
      ? Number(parsed.fleteMonto) : fleteMontoDelTexto(texto);
    // Si la IA no trajo moneda (o solo detectó "CLP" por defecto sin decirlo explícito), el regex
    // determinístico sobre el texto transcrito es la segunda opinión — barata y no inventa: solo
    // dispara si hay una etiqueta o mención de moneda literal en el documento.
    let moneda = parsed.moneda || monedaDelTexto(texto);
    // Un documento sin proveedor ni precio (unas Bases, una carta) no es una cotización: no se le rellena
    // plazo ni notas con lo que dice OTRO documento (auditoría 07-oct-2026: las Bases rellenaban "10 días corridos").
    // PROVEEDOR: nunca una empresa nuestra. Caso real (1552047): "Empresa: INVERSIONES CLARO ARZ SPA" es el CLIENTE de la cotización
    // y el sistema lo tomó como proveedor. Si la IA dio una empresa propia (o nada), se busca el emisor en el texto sin IA.
    let proveedorNombre: string | null = parsed.proveedorNombre || null;
    let proveedorRut: string | null = parsed.proveedorRut || null;
    if (proveedorNombre) proveedorNombre = proveedorNombre.replace(/\bSP\s+A\b/gi, 'SPA').replace(/\bS\s+P\s+A\b/gi, 'SPA').replace(/\s+/g, ' ').trim();   // el texto digital a veces parte "SPA" en "SP A"
    if (esEmpresaPropia(proveedorNombre, proveedorRut, propias)) { proveedorNombre = null; proveedorRut = null; }
    if (!proveedorNombre) {
      const p = proveedorDesdeTexto(texto, propias);
      if (p) { proveedorNombre = p.nombre; proveedorRut = proveedorRut || p.rut; }
    }
    if (!proveedorNombre) {
      // Presupuesto sin membrete (solo el cliente = nuestra empresa): el emisor se reconoce por el dominio del correo de quien lo creó.
      const [provs] = await pool.query('SELECT nombre_empresa AS nombre, rut FROM compras_proveedor WHERE activo = 1').catch(() => [[]] as any) as any;
      const p = proveedorDesdeCorreo(texto, propias, provs as Array<{ nombre: string; rut: string | null }>);
      if (p) { proveedorNombre = p.nombre; proveedorRut = proveedorRut || p.rut; }
    }
    if (proveedorRut && esEmpresaPropia(null, proveedorRut, propias)) proveedorRut = null;

    // LÍNEAS: lo que la IA leyó se comprueba contra el documento (los números tienen que aparecer) y contra su aritmética.
    const totalNetoDoc = numeroDeTexto(parsed.totalNetoDocumento);
    const descuentoMonto = numeroDeTexto(parsed.descuentoMonto) ?? descuentoMontoDelTexto(texto);
    const norm = normalizarLineas(parsed.lineas, texto, totalNetoDoc, { descuentoPct, fleteMonto, descuentoMonto });
    let ivaIncl = ivaIncluidoDelTexto(texto);
    if (norm.base === 'bruto') ivaIncl = true;       // las líneas suman el total CON IVA: los precios ya incluyen IVA
    else if (norm.base === 'neto') ivaIncl = false;  // las líneas suman el NETO del documento: son netos aunque el pie diga "IVA incluido" (1110)
    let unitFinal = precioUnitarioConfiable(precioUnitario, precioTotal, cantidadPrincipal);
    let totalFinal = precioTotal;
    let descuentoFinal = descuentoPct;
    if (norm.lineas.length > 0 && norm.cuadra !== false) {
      // Los precios de línea ya traen el descuento aplicado y el total impreso también: NO se vuelve a descontar (caso 30464: 10 % dos veces).
      const primera = norm.lineas.find(l => l.precioUnitario != null && l.precioUnitario > 0);
      if (primera?.precioUnitario != null) unitFinal = primera.precioUnitario;
      if (norm.suma != null) totalFinal = norm.suma;
      // Salvo que el documento PRUEBE que el descuento global va después de las líneas (VENTUS EC-1214): ahí es real y se conserva.
      const dg = descuentoGlobalPorAplicar(norm, descuentoPct, descuentoMonto, totalNetoDoc, texto);
      descuentoFinal = dg.pct;
      if (dg.aviso) norm.avisos.push(dg.aviso);
    }
    // Unas líneas en dólares y otras en pesos: la cotización va en pesos y las de dólares quedan marcadas para PREGUNTAR (no se convierten solas).
    const mezcla = marcarLineasEnDolares(norm.lineas, texto);
    if (mezcla.mixta) {
      moneda = 'CLP';
      norm.lineas = mezcla.lineas;
      const enPesos = norm.lineas.filter(l => l.moneda !== 'USD');
      unitFinal = enPesos.find(l => l.precioUnitario != null && l.precioUnitario > 0)?.precioUnitario ?? null;
      totalFinal = enPesos.reduce((s, l) => s + (l.total ?? 0), 0) || null;
      norm.avisos = norm.avisos.filter(a => !/no cuadra/i.test(a));   // sumar dólares con pesos no puede cuadrar
    }
    if (!proveedorNombre && !proveedorRut && unitFinal == null && totalFinal == null && norm.lineas.length === 0) return null;
    norm.avisos.push(...(leido.avisos || []));
    if (incompleta) norm.avisos.push(`${AVISO_LECTURA_INCOMPLETA} el documento es muy largo y pueden faltar líneas: divídelo en archivos más cortos o vuelve a leerlo.`);
    // La tabla de líneas verificadas va ANTES del texto: es lo que lee la homologación para asignar cada línea a su producto.
    const guardar = textoParaGuardar(tablaDeLineas(norm.lineas), textoLegible(texto));
    if (texto.length > MAX_TEXTO_COTIZACION || !guardar.cabe) norm.avisos.push(`${AVISO_LECTURA_INCOMPLETA} el documento es demasiado largo y no entró completo: divídelo en archivos más cortos.`);
    return {
      proveedorNombre, proveedorRut,
      precioUnitario: unitFinal,
      precioTotal: totalFinal, descuentoPct: descuentoFinal, fleteMonto: fleteMontoConfiable(fleteMonto, totalFinal, unitFinal),   // contra el total en pesos: en una cotización mezclada el de la IA puede venir en US$ (622)
      moneda, plazoEntregaTexto: parsed.plazoEntregaTexto || null,
      direccionBodega: parsed.direccionBodega || null,
      notasAdicionales: Array.isArray(parsed.notasAdicionales) ? parsed.notasAdicionales.filter((n: unknown) => typeof n === 'string' && n.trim() && !(proveedorNombre && DUDA_DEL_EMISOR.test(n))) : [],
      textoCompleto: guardar.texto,
      ivaIncluido: ivaIncl, vigenciaAt: vigenciaDelTexto(texto),
      incluyeFlete: incluyeFleteDelTexto(texto), minimoVenta: minimoDeVentaDelTexto(texto),
      lineas: norm.lineas, lineasCuadran: norm.cuadra, avisosLectura: norm.avisos,
    };
  } catch (e) {
    console.error('[compras-cotizacion-ocr] extracción IA falló:', String(e).slice(0, 200));
    // El OCR sí transcribió texto legible — aunque la IA de campos estructurados haya fallado, ese
    // texto sigue sirviendo para rellenar `descripcionLibre` y que homologarCotizacionIA lo use.
    return {
      proveedorNombre: null, proveedorRut: null, precioUnitario: null, precioTotal: null,
      descuentoPct: descuentoPctDelTexto(texto), fleteMonto: fleteMontoDelTexto(texto),
      moneda: null, plazoEntregaTexto: null, direccionBodega: null, notasAdicionales: [],
      textoCompleto: textoParaGuardar('', textoLegible(texto)).texto,
      ivaIncluido: ivaIncluidoDelTexto(texto), vigenciaAt: vigenciaDelTexto(texto),
      incluyeFlete: incluyeFleteDelTexto(texto), minimoVenta: minimoDeVentaDelTexto(texto),
      lineas: [], lineasCuadran: null, avisosLectura: [`${AVISO_LECTURA_INCOMPLETA} la IA no pudo ordenar el documento; se guardó el texto para revisarlo.`],
    };
  }
}
