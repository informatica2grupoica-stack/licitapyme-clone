// app/lib/viabilidad-v4/presupuesto.ts
// P2 · PRESUPUESTO — el modelo copia los montos TAL CUAL ("M$ 872.079"); el código los interpreta.
//
// Cholchol: "M$ 872.079" podía leerse como $872.079 cuando son $872.079.000 (M$ = miles de pesos).
// El carácter (EXCLUYENTE/REFERENCIAL/NO_DECLARADO) lo reporta el modelo con su cita; la cláusula
// de modificación del contrato hasta 30 % no es evidencia de nada.

export interface MontoInterpretado { pesos: number | null; miles: boolean; con_iva: boolean | null }

/**
 * Interpreta un monto escrito como en las bases. Acepta "$52.000.000", "M$ 872.079",
 * "$ 1.970.640 (IVA incluido)", "52000000", "$52 millones". Devuelve null si no hay cifra.
 */
export function interpretarMonto(texto: unknown): MontoInterpretado {
  const s = String(texto ?? '').trim();
  if (!s) return { pesos: null, miles: false, con_iva: null };
  const miles = /\bM\s*\$|\$\s*M\b|miles\s+de\s+pesos/i.test(s);
  const millones = /millones?\b|MM\s*\$|\$\s*MM\b/i.test(s);
  const con_iva = /iva\s+inclu|impuestos?\s+inclu|con\s+iva/i.test(s) ? true : /\bneto\b|sin\s+iva|\+\s*iva/i.test(s) ? false : null;
  // La cifra pegada al "$" manda ("2 motoniveladoras: $872.079.000" no es 2); si no hay "$", la
  // cifra más larga del texto.
  // Las bases (o el OCR) a veces separan los miles con coma: "$11,200,000.-" se leía como $11
  // (2585-174-LE26). Coma seguida de tres cifras = miles: en pesos no hay tres decimales.
  const CIFRA = String.raw`\d{1,3}(?:,\d{3}(?!\d))+(?:\.\d{1,2}(?!\d))?|\d{1,3}(?:[.\s]\d{3})+(?:,\d+)?|\d+(?:,\d+)?`;
  const reCifra = new RegExp(CIFRA, 'g');
  const trasPeso = s.match(new RegExp(String.raw`\$\s*(${CIFRA})`));
  const cifra = trasPeso?.[1] ?? (s.match(reCifra) || []).sort((a, b) => b.length - a.length)[0];
  if (!cifra) return { pesos: null, miles, con_iva };
  const milesConComa = /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(cifra);
  const t = milesConComa ? cifra.replace(/,/g, '') : cifra.replace(/[.\s](?=\d{3}\b)/g, '').replace(',', '.');
  let n = Number(t);
  if (!Number.isFinite(n)) return { pesos: null, miles, con_iva };
  // Una cifra suelta, sin "$", sin puntos de miles y chica no es un monto: es un numeral o un N°
  // ("…se encuentra especificado en el numeral 13 de las presentes Bases", 2905-52-LE26 → $13).
  if (!trasPeso && !miles && !millones && !/[.,\s]\d{3}/.test(cifra) && n < 100_000) return { pesos: null, miles, con_iva };
  // Un "M$" con una cifra ya de 10+ dígitos ("M$ 1.158.670.000", total que el modelo sumó en pesos y
  // rotuló M$) multiplicado por 1.000 daría más de un billón de pesos: ya viene en pesos. Ninguna
  // licitación de este negocio se acerca a ese monto (golden Cholchol 4993-70-LR26, 07-oct-2026).
  if (miles && n < 1_000_000_000) n *= 1_000;
  // Lo mismo con "millones": una cifra que ya viene en millones de pesos es el monto escrito en
  // número y la palabra es la glosa en letras ("$28.003.098.-(Veintiocho millones tres mil…)",
  // 2446-307-LE26, leído como $28 billones).
  else if (millones && n < 1_000_000) n *= 1_000_000;
  return { pesos: Math.round(n), miles, con_iva };
}

export interface LineaPresupuesto {
  linea: string; numero: number; monto_texto: string; monto_pesos: number | null; neto: number | null; cita?: any;
}

const numLinea = (x: unknown) => { const m = String(x ?? '').match(/\d+/); return m ? Number(m[0]) : 0; };

/** Presupuesto por línea interpretado (con neto). `exento` = sin IVA que descontar. */
export function interpretarPorLinea(porLinea: unknown, exento: boolean, conIvaDefault = true): LineaPresupuesto[] {
  if (!Array.isArray(porLinea)) return [];
  return porLinea.filter(p => p && typeof p === 'object').map((p: any) => {
    // Informes que ya traen el monto numérico (bruto) — tabla determinista de distribución.
    const directo = typeof p.bruto === 'number' && p.bruto > 0 ? p.bruto : null;
    let it = directo != null ? { pesos: directo, miles: false, con_iva: true } : interpretarMonto(p.monto_texto);
    // El modelo a veces antepone un "M$" que las bases no escriben (1079694-51-LE26: «M$ 1.000.000» sobre la
    // frase «…MAMBO 10.1MM 60 MT $1.000.000» → $1.000 millones). Si la frase citada trae la misma cifra y NO
    // trae marca de miles, la marca es del modelo: se lee el monto en pesos.
    if (directo == null && it.miles && p.cita?.frase) {
      const frase = String(p.cita.frase);
      const sinMarca = (s: string) => s.replace(/\bM\s*\$|\$\s*M\b/gi, '$');
      const cifra = sinMarca(String(p.monto_texto ?? '')).match(/\d[\d.\s]*\d|\d/)?.[0]?.trim();
      if (cifra && frase.includes(cifra) && !/\bM\s*\$|\$\s*M\b|miles\s+de\s+pesos/i.test(frase)) it = interpretarMonto(sinMarca(String(p.monto_texto)));
    }
    const conIva = it.con_iva ?? conIvaDefault;
    const neto = it.pesos == null ? null : Math.round(exento || !conIva ? it.pesos : it.pesos / 1.19);
    // `monto_pesos` va siempre CON IVA (salvo exento), como el total: el costeo y el Motor Comercial lo
    // dividen por 1,19 para sacar el tope neto. Un monto que las bases escriben "(neto)" se guardaba tal
    // cual y se descontaba el IVA dos veces (1488-39-LE26: cada hoja con un tope 16 % más bajo).
    const montoPesos = it.pesos == null ? null : exento || conIva ? it.pesos : Math.round(it.pesos * 1.19);
    const numero = numLinea(p.linea);
    return { linea: numero ? `L${numero}` : String(p.linea ?? ''), numero, monto_texto: String(p.monto_texto ?? (directo != null ? `$${directo.toLocaleString('es-CL')}` : '')), monto_pesos: montoPesos, neto, cita: p.cita };
  }).filter(l => l.numero > 0);
}

/**
 * Montos por línea escritos en MILES sin "M$" en la frase ("VALOR TOTAL IVA INCLUIDO $ 10.710" de una
 * tabla cuyo encabezado dice M$ — 1057898-88-LP26, -103-LP26, -74-LE26): si la suma ×1.000 da el total
 * (±2 %) y ninguna línea llega a $1.000.000, se multiplican por 1.000 (muta). Devuelve si escaló.
 */
export function escalarLineasEnMiles(lineas: LineaPresupuesto[], totalBruto: number | null): boolean {
  const con = lineas.filter(l => l.monto_pesos != null);
  if (con.length < 2 || con.length !== lineas.length || !totalBruto) return false;
  if (con.some(l => (l.monto_pesos as number) >= 1_000_000)) return false;
  const suma = con.reduce((a, l) => a + (l.monto_pesos as number), 0);
  if (Math.abs(suma * 1000 - totalBruto) / totalBruto > 0.02) return false;
  for (const l of con) { l.monto_pesos = (l.monto_pesos as number) * 1000; if (l.neto != null) l.neto *= 1000; }
  return true;
}

/**
 * Bruto total a usar según el monto que el modelo copió de las bases. El texto manda: el modelo a veces
 * escribe en `bruto` otra cifra (2711-19-LP26: texto $72.911.000, bruto $61.163.293) o le suma un IVA
 * que las bases no piden (1057898-74-LE26: texto $14.544.000, bruto $17.287.376). Si el texto dice
 * "neto" (y no es exento), el bruto es el texto × 1,19. null = el texto no trae cifra: queda el del modelo.
 */
export function brutoDesdeTexto(montoTexto: unknown, brutoModelo: number | null, exento: boolean): { bruto: number; cambia: boolean; miles: boolean } | null {
  // Con dos montos distintos en el texto no se sabe cuál es el total: "LINEA 1 … $36.419.000.- LINEA 2 …
  // $46.882.000.-" (4697-25-LP26) o "$20.168.067.- Valor neto $24.000.000.- con impuestos" (948354-149-LE26).
  const montos = new Set((String(montoTexto ?? '').match(/\$\s*\d(?:[\d.\s]|,(?=\d{3}))*\d/g) || []).map(m => m.replace(/\D/g, '')));
  if (montos.size >= 2) return null;
  const it = interpretarMonto(montoTexto);
  if (!it.pesos) return null;
  const bruto = it.con_iva === false && !exento ? Math.round(it.pesos * 1.19) : it.pesos;
  const cambia = brutoModelo == null || brutoModelo <= 0 || Math.abs(brutoModelo - bruto) / bruto > 0.01;
  return { bruto, cambia, miles: it.miles };
}

/** Ningún presupuesto de una línea baja de esto: una cifra menor es una mala lectura (decimal, miles, un numeral). */
export const MINIMO_PRESUPUESTO_LINEA = 10_000;

/**
 * Último control, venga como venga escrito el monto: una línea con una cifra imposible queda SIN presupuesto (mejor
 * sin tope que con uno falso: 2585-174-LE26 mostraba $11 en vez de $11.200.000). Muta; devuelve las descartadas.
 */
export function descartarLineasImposibles(lineas: LineaPresupuesto[]): string[] {
  const malas: string[] = [];
  for (const l of lineas) {
    if (l.monto_pesos == null || l.monto_pesos >= MINIMO_PRESUPUESTO_LINEA) continue;
    malas.push(`${l.linea} («${l.monto_texto}»)`);
    l.monto_pesos = null; l.neto = null;
  }
  return malas;
}

/** ¿La suma de las líneas cuadra con el total (±1 %)? null si no hay con qué comparar. */
export function sumaLineasCuadra(lineas: LineaPresupuesto[], totalBruto: number | null): boolean | null {
  const con = lineas.filter(l => l.monto_pesos != null);
  if (con.length < 2 || !totalBruto) return null;
  const suma = con.reduce((a, l) => a + (l.monto_pesos || 0), 0);
  return Math.abs(suma - totalBruto) / totalBruto <= 0.01;
}

/**
 * El «total» es en realidad el monto de UNA sola línea (324-57-LP26: «$73.616.000 para una línea y $50.682.039 para la
 * otra» dejaba el total en $73.616.000): coincide con el de una línea y las demás también tienen monto propio, así que el
 * total es la suma. null = no es el caso.
 */
export function totalQueEsUnaSolaLinea(totalBruto: number | null, lineas: LineaPresupuesto[]): number | null {
  if (!totalBruto || lineas.length < 2 || lineas.some(l => !((l.monto_pesos ?? 0) > 0))) return null;
  const montos = lineas.map(l => l.monto_pesos as number);
  const suma = montos.reduce((a, b) => a + b, 0);
  const esUnaLinea = montos.some(m => Math.abs(m - totalBruto) / totalBruto <= 0.001);
  // Líneas todas por el mismo monto = tope repetido (convenio), no un desglose que se sume.
  return esUnaLinea && new Set(montos).size > 1 && suma > totalBruto * 1.01 ? suma : null;
}

/**
 * Margen sobre el presupuesto que las bases TOLERAN: «las ofertas que superen en más de un 30 % el monto referencial
 * serán declaradas inadmisibles». Ese presupuesto NO es excluyente: el límite real es el monto más el margen. Caso real
 * 2427-115-LE26: se mostraba «si lo superas ($28M), quedas fuera» y el límite era $36,4M. La frase debe hablar de la
 * OFERTA y de una exclusión: la cláusula de ampliar el contrato hasta un 30 % no cuenta.
 */
export function detectarToleranciaPresupuesto(docs: { nombre: string; texto: string }[]): { pct: number; documento: string; frase: string } | null {
  const re = /(?:(?:exced|super|sobrepas)\w*[^.\n]{0,40}?\ben\s+m[aá]s\s+de(?:l)?\s+(?:un\s+)?(\d{1,3})\s*%|\ben\s+m[aá]s\s+de(?:l)?\s+(?:un\s+)?(\d{1,3})\s*%[^.\n]{0,60}?(?:exced|super|sobrepas)\w*)[^.\n]{0,60}?(?:presupuesto|monto)/gi;
  for (const d of docs) {
    if (!d.texto || /^COSTEO_/i.test(d.nombre)) continue;
    for (const m of d.texto.matchAll(re)) {
      const pct = Number(m[1] || m[2]);
      const i = m.index ?? 0;
      const ini = Math.max(d.texto.lastIndexOf('.', i - 1) + 1, d.texto.lastIndexOf('\n', i - 1) + 1, 0);
      const finPunto = d.texto.indexOf('.', i + m[0].length);
      const frase = d.texto.slice(ini, finPunto < 0 ? i + m[0].length + 200 : finPunto + 1).replace(/\s+/g, ' ').trim();
      if (pct > 0 && pct <= 100 && /(ofert|propuest)/i.test(frase) && /(inadmisib|rechaza|fuera\s+de\s+bases|quedar\w*\s+fuera|desestim|no\s+ser[aá]n?\s+(?:evaluad|considerad|admitid))/i.test(frase)) {
        return { pct, documento: d.nombre, frase: frase.slice(0, 300) };
      }
    }
  }
  return null;
}

export const notaTolerancia = (pct: number, tope: number | null) =>
  'Referencial con margen: la oferta queda inadmisible solo si lo supera en más de ' + pct + ' %'
  + (tope ? ' (sobre $' + tope.toLocaleString('es-CL') + ')' : '') + '.';

const DICE_TOPE_DURO = /(presupuesto|monto\s+(disponible|m[aá]ximo|referencial))/i;
const DICE_EXCLUSION = /(super|exced|sobrepas|por\s+sobre|no\s+pas|dentro\s+del?\s+|m[aá]ximo|excluyente)/i;

/**
 * Quita de la tarjeta, las jugadas y las advertencias las frases que presentan el presupuesto como tope duro, y deja
 * la regla correcta en «no quedes fuera». Solo se usa cuando las bases toleran un margen.
 */
export function corregirTextosDeTope(informe: any, nota: string): number {
  const mala = (x: unknown) => { const t = typeof x === 'string' ? x : JSON.stringify(x ?? ''); return DICE_TOPE_DURO.test(t) && DICE_EXCLUSION.test(t); };
  let quitadas = 0;
  const limpiar = (arr: any) => {
    if (!Array.isArray(arr)) return arr;
    const out = arr.filter((x: any) => !mala(x && typeof x === 'object' ? [x.orden, x.por_que, x.riesgo, x.lectura, x.que].join(' ') : x));
    quitadas += arr.length - out.length;
    return out;
  };
  const t = informe?.tarjeta_decision;
  if (t && typeof t === 'object') {
    t.para_ganar = limpiar(t.para_ganar);
    t.no_quedes_fuera = [...(limpiar(t.no_quedes_fuera) || []), nota.toUpperCase()];
    if (t.antes_de_ir && mala(t.antes_de_ir)) { t.antes_de_ir = ''; quitadas++; }
  }
  const acc = informe?.acciones_y_advertencias;
  if (acc) { acc.acciones = limpiar(acc.acciones); acc.advertencias = limpiar(acc.advertencias); }
  if (informe?.estrategia?.jugadas) informe.estrategia.jugadas = limpiar(informe.estrategia.jugadas);
  return quitadas;
}

const esMonto = (x: unknown) => Number(x) > 0;

/** La «cita» que repite la línea del prompt con el monto de la API de MP no es de las bases. */
export const esCitaDePortada = (cita: any) => /PRESUPUESTO\s+PORTADA/i.test(String(cita?.frase ?? '') + ' ' + String(cita?.numeral ?? ''));

/**
 * Sin total declarado no queda ningún monto ni texto que lo suponga: ni ceros (en Compras un 0 marcaba «excede el
 * presupuesto»), ni la nota del art. 32 («se puede ofertar sobre el estimado»), ni los montos que la IA escribe aparte
 * en «atractivo» (3141-6-LE26: «28151.26» y «el monto total es de $33.500.000»). Muta; sirve también para informes ya
 * guardados. Devuelve false si había presupuesto y no se tocó nada.
 */
export function limpiarSinPresupuesto(informe: any): boolean {
  const pres = informe?.presupuesto;
  if (!pres || typeof pres !== 'object' || esMonto(pres.bruto) || esMonto(pres.neto)) return false;
  pres.bruto = null;
  pres.neto = null;
  if (!pres.tolerancia_pct) delete pres.nota_art_32;
  if (esCitaDePortada(pres.cita)) delete pres.cita;
  if (!/\d/.test(String(pres.monto_texto ?? ''))) pres.monto_texto = '';
  const atr = informe.atractivo;
  if (atr && typeof atr === 'object') {
    atr.presupuesto_neto = null;
    atr.presupuesto_mostrar = '';
    if (typeof atr.lectura_comercial === 'string') {
      atr.lectura_comercial = atr.lectura_comercial.split(/(?<=[.!?])\s+/)
        .filter((f: string) => !(/(monto\s+(total|estimado|disponible|referencial)|presupuesto)/i.test(f) && /\$\s*\d/.test(f))).join(' ');
    }
  }
  return true;
}

/**
 * Nota de pedido interna con monto, citada en las bases. NO es el presupuesto de la licitación (regla del dueño,
 * 30-nov-2026): solo se muestra como mención cuando no hay presupuesto declarado; no entra en el nivel ni en el costeo.
 */
export function detectarNotaDePedido(docs: { nombre: string; texto: string }[]): { documento: string; frase: string; texto: string } | null {
  const re = /nota\s+de\s+pedido\b[^;]{0,200}?\bpor\s+(?:un\s+)?(?:monto|valor|total)\s+(?:de\s+)?\$\s*(\d{1,3}(?:\.\d{3})+)[^;]{0,60}/i;
  for (const d of docs) {
    if (!d.texto || /^COSTEO_/i.test(d.nombre)) continue;
    const m = d.texto.replace(/\s+/g, ' ').match(re);
    if (!m) continue;
    const iva = /\biva\b|impuesto/i.test(m[0]);
    return {
      documento: d.nombre, frase: m[0].trim().slice(0, 300),
      texto: 'Las bases mencionan una nota de pedido interna por $' + m[1] + '; no dicen que sea el presupuesto de la licitación' + (iva ? '.' : ' ni si incluye IVA.'),
    };
  }
  return null;
}

export type CaracterPresupuesto = 'EXCLUYENTE' | 'REFERENCIAL' | 'NO_DECLARADO';
export function normalizarCaracter(x: unknown): CaracterPresupuesto {
  const s = String(x ?? '').toUpperCase();
  if (s.startsWith('EXCLU')) return 'EXCLUYENTE';
  if (s.startsWith('REFER') || s.startsWith('ESTIM')) return 'REFERENCIAL';
  return 'NO_DECLARADO';
}

export const NOTA_ART_32 = 'Presupuesto no excluyente: se puede ofertar sobre el estimado. Si se adjudica más de un 30 % sobre el monto estimado, el organismo debe justificarlo (art. 32, D661). Riesgo acotado.';

/**
 * Detector en código de un presupuesto EXCLUYENTE con texto expreso ("El oferente que exceda el
 * presupuesto máximo disponible quedará fuera de bases", "no podrá superar el presupuesto…").
 * Respaldo del modelo: en el golden Cholchol (4993-70-LR26) citó otra frase y el chequeo semántico
 * lo bajó a NO_DECLARADO aunque las bases lo dicen expresamente. La cláusula de modificación del
 * contrato (hasta 30 %) NO cuenta: exige que la frase hable de exceder/superar el PRESUPUESTO o
 * monto disponible y de una consecuencia de exclusión.
 */
export function detectarPresupuestoExcluyente(docs: { nombre: string; texto: string }[]): { documento: string; frase: string } | null {
  const re = /(?:(?:exced\w+|supe\w+|sobrepas\w+)\s+(?:de\s+)?(?:el\s+|al?\s+)?(?:presupuesto|monto)\s+(?:m[aá]ximo\s+|m[aá]x\.?\s+)?(?:disponible|estimado|referencial|oficial|asignado)?[^.\n]{0,80}(?:quedar[aá]n?\s+fuera|ser[aá]n?\s+(?:declarad\w+\s+)?(?:inadmisible|rechazad|desestimad)|no\s+ser[aá]n?\s+(?:evaluad|considerad|admitid))|no\s+podr[aá]n?\s+(?:superar|exceder)\s+(?:el\s+)?(?:presupuesto|monto)\s+(?:m[aá]ximo\s+)?(?:disponible|estimado|asignado|oficial)[^.\n]{0,100}(?:fuera|inadmisible|rechaz|desestim))/i;
  for (const d of docs) {
    if (!d.texto || /^COSTEO_/i.test(d.nombre)) continue;
    const m = d.texto.match(re);
    if (!m || m.index == null) continue;
    // La oración completa que contiene la coincidencia (para que la frase sea citable y literal).
    const ini = Math.max(d.texto.lastIndexOf('.', m.index - 1) + 1, d.texto.lastIndexOf('\n', m.index - 1) + 1, 0);
    const finPunto = d.texto.indexOf('.', m.index + m[0].length);
    const fin = finPunto < 0 ? m.index + m[0].length : finPunto + 1;
    const frase = d.texto.slice(ini, fin).replace(/\s+/g, ' ').replace(/^[\s:·-]*(?:observaci[oó]n:)?\s*/i, '').trim();
    return { documento: d.nombre, frase: frase.slice(0, 300) };
  }
  return null;
}

/**
 * Si el total y la suma de los montos por línea difieren por un factor de ~1.000 (300–3.000×), uno de los dos
 * quedó mal escalado por un "M$" que no estaba en las bases. Las líneas son lo que se verifica contra la frase
 * citada: manda su suma. null = no hay descuadre de escala.
 */
export function totalPorEscalaDeLineas(totalBruto: number | null, lineas: LineaPresupuesto[]): number | null {
  const con = lineas.filter(l => l.monto_pesos != null);
  if (con.length < 2 || !totalBruto) return null;
  const suma = con.reduce((a, l) => a + (l.monto_pesos as number), 0);
  if (suma <= 0) return null;
  const r = totalBruto / suma;
  return r >= 300 && r <= 3000 ? suma : null;
}

// ─── Montos por línea que faltan: relectura puntual ─────────────────────────────────────────
// 1057390-80-LE26: el análisis grande devolvió un marcador vacío en vez de la tabla (escaneada) y el costeo quedó
// sin topes, aunque preguntando solo por el presupuesto el chat la leía. Si es por línea y faltan montos, se pide
// SOLO eso, el código lo comprueba y, si no se puede, queda avisado.
export const PROMPT_MONTOS_POR_LINEA = `Eres un lector de bases de licitación chilenas. El texto puede venir escaneado, con errores de OCR y tablas desarmadas.
Responde SOLO JSON: {"lineas":[{"linea":1,"monto":1234567}]}
"monto" es el presupuesto disponible o máximo que las bases fijan para ESA línea, en pesos, tal como aparece (no sumes, no restes IVA, no repartas el total).
Si las bases no fijan un monto por línea, responde {"lineas":[]}. No inventes.`;

/** Trozos de las bases que hablan de presupuesto o montos junto a «línea» (tolera «lfnea» del OCR). '' = no hablan de eso. */
export function trozosDePresupuestoPorLinea(textos: string[], tope = 40_000): string {
  const re = /(?:presupuesto|monto)[\s\S]{0,200}?\bl\S{1,2}neas?\b|\bl\S{1,2}neas?\b[\s\S]{0,200}?(?:presupuesto|monto\s+(?:disponible|m[aá]ximo))/gi;
  const trozos: string[] = [];
  for (const t of textos) {
    let hasta = 0;
    for (const m of t.matchAll(re)) {
      if (m.index < hasta) continue;
      hasta = m.index + 3000;
      trozos.push(t.slice(Math.max(0, m.index - 500), hasta));
    }
  }
  return trozos.join('\n---\n').slice(0, tope);
}

/**
 * Completa los montos de las líneas del manifiesto. Lo releído solo se acepta si cada monto está escrito en las bases (se tolera
 * uno ilegible cuando la suma da el total) y la suma no supera el total. `faltan` = líneas que siguen sin monto (hay que avisarlo).
 */
export async function completarMontosPorLinea(e: {
  lineas: number[]; porLinea: LineaPresupuesto[]; totalBruto: number | null; exento: boolean; textos: string[];
  pedir: (system: string, user: string) => Promise<any>;
}): Promise<{ porLinea: LineaPresupuesto[]; faltan: number[]; releido: boolean }> {
  const lineas = [...new Set(e.lineas)].sort((a, b) => a - b);
  const sinMonto = (pl: LineaPresupuesto[]) => lineas.filter(n => !pl.some(l => l.numero === n && l.monto_pesos != null));
  const previo = { porLinea: e.porLinea, faltan: sinMonto(e.porLinea), releido: false };
  if (lineas.length < 2 || !previo.faltan.length) return { ...previo, faltan: [] };
  const trozos = trozosDePresupuestoPorLinea(e.textos);
  if (!trozos) return previo;
  const r = await e.pedir(PROMPT_MONTOS_POR_LINEA, `La licitación tiene estas líneas: ${lineas.join(', ')}.\n${trozos}`);
  const leidas = interpretarPorLinea((Array.isArray(r?.lineas) ? r.lineas : [])
    .map((x: any) => ({ linea: `L${String(x?.linea ?? '').match(/\d+/)?.[0]}`, bruto: Number(x?.monto) }))
    .filter((x: { linea: string; bruto: number }) => x.bruto >= MINIMO_PRESUPUESTO_LINEA), e.exento)
    .filter((l, i, todas) => lineas.includes(l.numero) && todas.findIndex(o => o.numero === l.numero) === i);
  if (!leidas.length) return previo;
  const suma = leidas.reduce((a, l) => a + (l.monto_pesos as number), 0);
  const escrito = e.textos.join('\n').replace(/(\d)[._ ]+(?=\d{3})/g, '$1');
  const noEscritas = leidas.filter(l => !new RegExp('(?<!\\d)' + l.monto_pesos + '(?!\\d{3})').test(escrito)).length;
  // Sumando el total se tolera UN monto ilegible en el escaneo (la suma lo fija); un reparto inventado falla en varios.
  const sumaElTotal = !sinMonto(leidas).length && sumaLineasCuadra(leidas, e.totalBruto) === true;
  if (noEscritas > (sumaElTotal ? 1 : 0) || (e.totalBruto != null && suma > e.totalBruto * 1.01)) return previo;
  return { porLinea: leidas, faltan: sinMonto(leidas), releido: true };
}
