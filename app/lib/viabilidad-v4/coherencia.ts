// app/lib/viabilidad-v4/coherencia.ts
// Lo que el modelo ACONSEJA se contrasta con lo que el mismo informe ya sabe y con las bases, sin IA.
// Caso 2831-51-LR26: con «menor plazo gana» aconsejó ofertar el máximo; exigió la «alternativa A» cuando
// valían A o B; puso como causal de quedar fuera tener 36 meses (el mínimo es 12) y «la mayor cantidad
// posible» de contratos; citó la multa de reposición como si fuera la de entrega, y mostró bajo la oferta
// temeraria (50 %) la frase de las uniones de proveedores. Lo usan los dos motores (ICA y clientes).

type Doc = { nombre: string; texto: string };
type Localizar = (cita: any) => any;

// «OFERTAR EL PLAZO MÁXIMO (90 días)» sigue siendo un texto en mayúsculas.
const enMayusculas = (s: string) => (s.match(/\p{Lu}/gu)?.length ?? 0) > (s.match(/\p{Ll}/gu)?.length ?? 0);
const igualCaja = (original: string, nuevo: string) => (enMayusculas(original) ? nuevo.toUpperCase() : nuevo);

const RE_VARIAS_ALTERNATIVAS = /siguientes\s+alternativas|alternativas?\s+[a-z]\)\s*(?:o|u)\s+(?:la\s+)?[a-z]\)/i;
const RE_UNA_ALTERNATIVA = /(?:con\s+)?la\s+alternativa\s+[a-z]\)?(?![a-záéíóúñ0-9])/gi;
const RE_PLAZO_MAXIMO = /ofertar\s+el\s+plazo\s+m[aá]ximo/i;
const RE_LO_MAS_POSIBLE = /mayor\s+(?:cantidad|n[uú]mero)\s+posible/i;

/** Corrige en el lugar y devuelve qué cambió. */
export function corregirConsejos(p3: any, docs: Doc[]): string[] {
  const cambios: string[] = [];
  const criterios: any[] = Array.isArray(p3?.criterios_evaluacion?.criterios) ? p3.criterios_evaluacion.criterios : [];
  const plazo = criterios.find(c => c?.tema === 'PLAZO_ENTREGA' && c?.clase === 'LEY_DEL_MINIMO');
  const minGarantia = Number(String(criterios.find(c => c?.tema === 'GARANTIA')?.rango_admisibilidad?.min ?? '').match(/\d+/)?.[0]) || 0;
  const variasAlternativas = docs.some(d => RE_VARIAS_ALTERNATIVAS.test(d.texto || ''));
  const tarjeta = p3?.tarjeta_decision && typeof p3.tarjeta_decision === 'object' ? p3.tarjeta_decision : {};

  const sinAlternativaFija = (t: string) => {
    if (!variasAlternativas) return t;
    const nuevo = t.replace(RE_UNA_ALTERNATIVA, m => igualCaja(m, 'marcando la alternativa que corresponda'));
    if (nuevo !== t) cambios.push('alternativa fija → la que corresponda');
    return nuevo;
  };
  const sinPlazoMaximo = (t: string) => {
    if (!plazo || !RE_PLAZO_MAXIMO.test(t)) return t;
    cambios.push('plazo máximo → menor plazo');
    const max = String(plazo.rango_admisibilidad?.max || '').trim();
    return igualCaja(t, `Ofertar el menor plazo de entrega que puedas cumplir${max ? ` (máximo ${max})` : ''}`);
  };

  if (Array.isArray(tarjeta.para_ganar)) {
    tarjeta.para_ganar = tarjeta.para_ganar.map((x: unknown) => sinPlazoMaximo(sinAlternativaFija(String(x))));
  }
  if (Array.isArray(tarjeta.no_quedes_fuera)) {
    tarjeta.no_quedes_fuera = tarjeta.no_quedes_fuera.map((x: unknown) => {
      const t = sinAlternativaFija(String(x));
      // «Para no quedar fuera» solo admite lo que de verdad deja fuera, no la estrategia de puntaje.
      if (RE_LO_MAS_POSIBLE.test(t)) { cambios.push('puntaje fuera de «no quedes fuera»'); return ''; }
      const meses = Number(t.match(/(\d+)\s*meses/i)?.[1]) || 0;
      if (minGarantia && /garant/i.test(t) && meses > minGarantia) {
        cambios.push(`garantía mínima ${minGarantia} meses (decía ${meses})`);
        return igualCaja(t, `Declarar al menos ${minGarantia} meses de garantía (mínimo para no quedar fuera)`);
      }
      return t;
    }).filter(Boolean);
  }
  for (const a of Array.isArray(p3?.acciones_y_advertencias?.acciones) ? p3.acciones_y_advertencias.acciones : []) {
    if (typeof a?.orden === 'string') a.orden = sinPlazoMaximo(sinAlternativaFija(a.orden));
  }
  // Un aviso que habla de un porcentaje cuya frase no lo trae: la cita es de otra cosa.
  for (const a of Array.isArray(p3?.acciones_y_advertencias?.advertencias) ? p3.acciones_y_advertencias.advertencias : []) {
    const pct = String(a?.riesgo || '').match(/(\d+(?:,\d+)?)\s*%/)?.[1];
    if (pct && a.cita?.verificada && !String(a.cita.frase || '').includes(pct)) {
      a.cita = { ...a.cita, verificada: false, motivo_semantica: `La frase citada no menciona el ${pct} %.` };
      cambios.push(`cita de advertencia sin el ${pct} % marcada como no verificada`);
    }
  }
  return cambios;
}

/**
 * La multa por atraso EN LA ENTREGA debe citar su cláusula. Si la frase citada no habla de entrega y las
 * bases tienen «incumplimiento/atraso del plazo … entrega» bajo una multa del mismo valor, se cita esa.
 */
export function reubicarCitaMultaAtraso(atraso: any, docs: Doc[], localizar: Localizar): boolean {
  const valor = String(atraso?.valor ?? '').match(/\d+(?:[.,]\d+)?\s*%/)?.[0]?.replace(/\s+/g, '');
  const frase = String(atraso?.cita?.frase || '');
  if (!valor || !frase || /entrega/i.test(frase)) return false;
  const reClausula = /(?:por\s+)?(?:incumplimiento|atraso|retraso)\s+(?:del?|en\s+el)\s+plazo[^.;]{0,60}?entrega[^.;]{0,100}/gi;
  for (const d of docs) {
    if (!d.texto || /^COSTEO_/i.test(d.nombre)) continue;
    for (const m of d.texto.matchAll(reClausula)) {
      const antes = d.texto.slice(Math.max(0, m.index - 900), m.index);
      if (!/multa/i.test(antes) || !antes.replace(/\s+/g, '').includes(valor)) continue;
      const cita = localizar({ documento: d.nombre, numeral: String(atraso.cita.numeral || ''), frase: m[0].replace(/\s+/g, ' ').trim() });
      if (!cita?.verificada) continue;
      atraso.cita = cita;
      // El texto de «al superar el tope» venía de la misma cláusula equivocada.
      if (!/tope|super|exced|t[eé]rmino (?:anticipado|del contrato|unilateral)|resoluci[oó]n del contrato|liquidaci/i.test(String(atraso.al_superar_tope || ''))) atraso.al_superar_tope = '';
      return true;
    }
  }
  return false;
}
