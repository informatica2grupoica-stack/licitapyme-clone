// Motor DETERMINISTA de anexos (anexos-determinista.ts, 17-ago-2026). Cada regla del motor tiene
// su test acá — esa es la razón de ser del cambio: el prompt que reemplaza no tenía UN SOLO test
// que lo ejercitara, y por eso dos regresiones verificadas en un día pasaron los 227 tests sin
// despeinarse. Los casos con código de licitación son documentos reales del banco de pruebas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolverDeterminista, campoDeEtiquetaInequivoca, resolverPeladaPorBloque,
  campoDeBlancoInline, clasificarPendiente, normalizarEtiqueta, direccionSinComuna,
  esBloqueDesignadoPorNosotros, encabezadoDeSeccionMasCercano, esFilaDeSocioPosterior, campoDeFechaEnFormula, campoDeCodigoEnPartes, etiquetaPropia,
} from '../anexos-determinista';
import type { EmpresaCampos, Resolucion } from '../anexos-ia-motor';
import type { CandidatoCelda, CandidatoInline } from '../anexos-detectar';
import type { Parrafo } from '../anexos-docx';

const EMPRESA: EmpresaCampos = {
  razon_social: 'Comercial Los Robles SpA', rut: '76.902.659-2',
  direccion: 'Av. Alemania 0671, Temuco', region: 'Región de La Araucanía', giro: 'Venta de equipos',
  tipo_persona_juridica: 'SpA', fecha_sociedad: null, fecha_escritura: null, notaria: null,
  numero_repertorio: null, fojas_numero_anio: null,
  representante_nombre: 'Lidia Valenzuela Soto', representante_rut: '6.736.698-0',
  representante_cargo: 'Gerente General',
  email1: 'contacto@losrobles.cl', telefono1: '+56 45 2 123456',
  banco_tipo_cuenta: null, banco_numero: null, banco_nombre: null, banco_email: null,
  banco_titular_nombre: null, banco_titular_rut: null, firma_url: null, timbre_url: null,
  licitacion_comuna: 'Nueva Imperial', licitacion_codigo: '3713-7-LE26',
} as EmpresaCampos;

const parrafo = (indice: number, texto: string): Parrafo => ({
  paraId: `p${indice}`, texto, vacio: !texto, indice,
  centrado: false, bordeInferior: false, tapadoPorCuadroOpaco: false,
});
const celda = (indice: number, etiqueta: string, extra: Partial<CandidatoCelda> = {}): CandidatoCelda =>
  ({ etiqueta, paraId: `p${indice}`, indice, ...extra });
/** Valor auto de una casilla, o null si quedó pendiente — evita repetir el narrowing en cada test. */
const valorAuto = (m: Map<number | string, Resolucion>, k: number | string): string | null => {
  const r = m.get(k);
  return r?.tipo === 'auto' ? r.valor : null;
};
const blanco = (parrafoCompleto: string, posEnParrafo: number, extra: Partial<CandidatoInline> = {}): CandidatoInline => ({
  indiceRun: 1, indiceParrafo: 1, textoRunOriginal: parrafoCompleto, posEnTexto: posEnParrafo,
  largo: 5, contexto: parrafoCompleto, parrafoCompleto, posEnParrafo, ...extra,
});

// ── Capa 1: diccionario de etiquetas inequívocas ─────────────────────────────────────────────
test('diccionario: la MISMA pregunta con los remates de distintos organismos cae en el mismo campo', () => {
  for (const e of ['RUT', 'R.U.T.', 'Rut del oferente', 'R.U.T. DEL PROPONENTE', 'Rol Único Tributario de la empresa']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'rut', e);
  }
  for (const e of ['Razón Social', 'Nombre o Razón Social', 'NOMBRE COMPLETO O RAZÓN SOCIAL DEL PROPONENTE', 'Nombre de la Empresa']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'razon_social', e);
  }
});

test('diccionario: una casilla que nombra los tres tipos de oferente es la de la empresa (1274285-66-L126)', () => {
  assert.equal(campoDeEtiquetaInequivoca('Razón social oferente, nombre persona natural o nombre UTP.'), 'razon_social');
  assert.equal(campoDeEtiquetaInequivoca('RUT del oferente, persona jurídica, persona natural.'), 'rut');
});

test('diccionario: la etiqueta que ya nombra al representante no depende del contexto', () => {
  assert.equal(campoDeEtiquetaInequivoca('NOMBRE REPRESENTANTE LEGAL'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Nombre completo del apoderado'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Cédula de Identidad N°'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('RUT del representante legal'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('Cargo del representante'), 'representante_cargo');
});

// BUG REAL (2-sep-2026, FORMULARIO C, 2704-67-LE26, reportado por el usuario: "no me pone el nombre
// del representante lega o apoderado"): la etiqueta EXACTA de la casilla es "REPRESENTANTE LEGAL O
// APODERADO:" — el organismo cubre las dos figuras jurídicas en una sola casilla, tal como ya hace
// la leyenda de firma del mismo documento ("FIRMA REPRESENTANTE LEGAL O APODERADO"). El patrón
// anterior solo aceptaba "representante legal" O "apoderado" por separado (match exacto anclado),
// nunca el compuesto — la casilla quedaba pendiente con "la etiqueta no corresponde a ningún dato"
// pese a que la ficha de la empresa sí tenía el nombre cargado.
test('diccionario: "REPRESENTANTE LEGAL O APODERADO" (compuesto) resuelve igual que cada mitad por separado', () => {
  assert.equal(campoDeEtiquetaInequivoca('REPRESENTANTE LEGAL O APODERADO'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Apoderado o Representante Legal'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Representante Legal'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Apoderado'), 'representante_nombre');
});

// BUG REAL (7-sep-2026, FORMATO N°1 "IDENTIFICACIÓN DEL PROPONENTE", capturado por el usuario: "no
// se por que no lo llena"): tres casillas de la MISMA tabla de identificación quedaban pendientes
// mientras el resto (razón social, domicilio, teléfono, contacto) sí se llenaba solo.
//  1. "RUT Persona Natural – Empresa o Sociedad" — el guion largo "–" a mitad de etiqueta (no al
//     INICIO, que ya se limpiaba como viñeta) nunca se quitaba, así que le llegaba al diccionario
//     pegado y ningún patrón lo esperaba.
//  2. "Nombre del o los Representantes Legales" y 3. "RUT del o los Representantes Legales" — el
//     plural sin barra ("representantes legales", no "representante legal" ni "del/los
//     Representante/es Legal/es") no lo cubría REPRE, que solo aceptaba singular.
test('REGRESIÓN FORMATO N°1 (7-sep-2026): RUT con guion largo a mitad de etiqueta, y "del o los Representantes Legales" en plural', () => {
  assert.equal(campoDeEtiquetaInequivoca('RUT Persona Natural – Empresa o Sociedad'), 'rut');
  assert.equal(campoDeEtiquetaInequivoca('Nombre del o los Representantes Legales'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('RUT del o los Representantes Legales'), 'representante_rut');
});

test('REGRESIÓN 2928-17-LE26: "Comuna y región" resuelve igual que "Región y comuna" (orden invertido)', () => {
  assert.equal(campoDeEtiquetaInequivoca('Región y comuna'), 'region');
  assert.equal(campoDeEtiquetaInequivoca('Comuna y región'), 'region');
});

test('diccionario: es CONSERVADOR — las etiquetas ambiguas NO entran (las decide el bloque)', () => {
  for (const e of ['Nombre', 'NOMBRE', 'Firma', 'Observaciones']) {
    assert.equal(campoDeEtiquetaInequivoca(e), null, e);
  }
});

test('diccionario: "Cargo" pelado SÍ entra — no existe un cargo de la empresa que compita', () => {
  // A diferencia de "Nombre"/"RUT" (que tienen dos titulares posibles en el mismo bloque), el
  // cargo solo puede ser el de la persona que suscribe. Dejarlo ambiguo pendiente no protegía nada.
  assert.equal(campoDeEtiquetaInequivoca('Cargo'), 'representante_cargo');
  assert.equal(campoDeEtiquetaInequivoca('Cargo o función'), 'representante_cargo');
});

test('diccionario: normaliza tildes, numeración de lista y "(si correspondiere)"', () => {
  assert.equal(normalizarEtiqueta('3. DIRECCIÓN (comercial):'), 'direccion');
  assert.equal(campoDeEtiquetaInequivoca('1) Giro comercial:'), 'giro');
  assert.equal(campoDeEtiquetaInequivoca('Comuna (si correspondiere)'), 'comuna');
});

test('diccionario: los datos de ESTA licitación salen de la API de MP, no de un juicio', () => {
  assert.equal(campoDeEtiquetaInequivoca('ID Licitación Pública'), 'licitacion_codigo');
  assert.equal(campoDeEtiquetaInequivoca('Nombre Licitación Pública'), 'licitacion_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Organismo comprador'), 'licitacion_organismo');
});

// ── Capa 2: desambiguación por bloque ────────────────────────────────────────────────────────
test('REGRESIÓN 1058086-43-LP26 Anexo N°5: con "NOMBRE DE LA EMPRESA" al lado, el NOMBRE pelado es la PERSONA', () => {
  const hermanas = ['nombre', 'rut', 'nombre de la empresa'];
  assert.equal(resolverPeladaPorBloque('NOMBRE', hermanas, '', false), 'representante_nombre');
  // Y el RUT pelado sigue al nombre de su propio bloque — nunca se mezcla la persona con la empresa.
  assert.equal(resolverPeladaPorBloque('RUT', hermanas, '', false), 'representante_rut');
});

test('bloque: si la casilla propia de la persona ya existe, el pelado es la EMPRESA', () => {
  const hermanas = ['nombre', 'rut', 'nombre del representante legal'];
  assert.equal(resolverPeladaPorBloque('NOMBRE', hermanas, '', false), 'razon_social');
  assert.equal(resolverPeladaPorBloque('RUT', hermanas, '', false), 'rut');
});

test('bloque: sin hermana explícita, manda el encabezado que precede al bloque', () => {
  assert.equal(resolverPeladaPorBloque('NOMBRE', ['nombre', 'rut'], 'identificacion del representante legal', false), 'representante_nombre');
  assert.equal(resolverPeladaPorBloque('NOMBRE', ['nombre', 'rut'], 'antecedentes del oferente', false), 'razon_social');
});

test('bloque: encabezado que nombra a los DOS no decide — mejor pendiente que un dato equivocado', () => {
  assert.equal(resolverPeladaPorBloque('NOMBRE', ['nombre'], 'datos del oferente y su representante legal', false), null);
  assert.equal(resolverPeladaPorBloque('NOMBRE', ['nombre'], '', false), null);
});

test('bloque: al pie de una firma sin más contexto, quien firma es la persona', () => {
  assert.equal(resolverPeladaPorBloque('NOMBRE', ['nombre'], 'firma del representante legal', true), 'representante_nombre');
});

// Pedido explícito del usuario (1-sep-2026, FORMULARIO N°2 DECLARACIÓN JURADA): un "NOMBRE" pelado
// genuinamente ambiguo no debe quedar en blanco sin ninguna pista — se ofrecen las dos respuestas
// posibles de la ficha, representante legal PRIMERO (el valor que se sugiere por defecto).
test('NOMBRE pelado ambiguo: en vez de quedar ciego, ofrece representante y empresa como alternativas', () => {
  const parrafos = [parrafo(0, 'DECLARACIÓN JURADA SIMPLE'), parrafo(1, 'NOMBRE'), parrafo(2, '')];
  const r = resolverDeterminista({
    candidatos: [celda(2, 'NOMBRE')], blancosInline: [], parrafos, empresa: EMPRESA,
  });
  const res = r.celda.get(2);
  assert.equal(res?.tipo, 'pendiente');
  assert.equal(r.celdaSinResolver.length, 0, 'no debe caer al fallback genérico de clasificarPendiente');
  const alternativas = res && res.tipo === 'pendiente' ? res.alternativas : undefined;
  assert.deepEqual(alternativas?.map(a => a.campo), ['representante_nombre', 'razon_social']);
  assert.equal(alternativas?.[0].valor, 'Lidia Valenzuela Soto');
  assert.equal(alternativas?.[1].valor, 'Comercial Los Robles SpA');
});

test('NOMBRE pelado ambiguo: sin ficha con ninguno de los dos datos, sigue sin alternativas (celdaSinResolver)', () => {
  const parrafos = [parrafo(0, 'DECLARACIÓN JURADA SIMPLE'), parrafo(1, 'NOMBRE'), parrafo(2, '')];
  const empresaVacia = { ...EMPRESA, representante_nombre: null, razon_social: null } as EmpresaCampos;
  const r = resolverDeterminista({
    candidatos: [celda(2, 'NOMBRE')], blancosInline: [], parrafos, empresa: empresaVacia,
  });
  assert.equal(r.celda.has(2), false);
  assert.equal(r.celdaSinResolver.some(c => c.indice === 2), true);
});

// ── Capa 3: declaración jurada corrida ───────────────────────────────────────────────────────
test('ANEXO N°4 antisindicales: las 5 casillas de la MISMA oración piden 5 campos DISTINTOS', () => {
  const oracion = 'Yo , Cédula de identidad N.º , con domicilio en la ciudad de , en representación de , Rut Nº , declaro bajo juramento que:';
  const pos = (frag: string) => oracion.indexOf(frag) + frag.length;
  assert.equal(campoDeBlancoInline(blanco(oracion, pos('Yo '))), 'representante_nombre');
  assert.equal(campoDeBlancoInline(blanco(oracion, pos('Cédula de identidad N.º '))), 'representante_rut');
  assert.equal(campoDeBlancoInline(blanco(oracion, pos('con domicilio en la ciudad de '))), 'direccion');
  assert.equal(campoDeBlancoInline(blanco(oracion, pos('en representación de '))), 'razon_social');
  assert.equal(campoDeBlancoInline(blanco(oracion, pos('Rut Nº '))), 'rut');
});

test('declaración jurada: "don ___" es el nombre del representante, no la empresa', () => {
  const o = 'El proponente, por medio de su representante legal, don  declara bajo juramento lo siguiente:';
  assert.equal(campoDeBlancoInline(blanco(o, o.indexOf('don ') + 4)), 'representante_nombre');
});

test('declaración jurada: "en representación de" gana aunque venga tras la palabra representante', () => {
  const o = 'comparece en representación de  la sociedad';
  assert.equal(campoDeBlancoInline(blanco(o, o.indexOf('de ') + 3)), 'razon_social');
});

// BUG REAL (1443565-2-LE26, ANEXO N°5, reportado por el usuario con captura): "(completar si
// aplica)" se cuela ENTRE "legal" y "de", no después de "de" como el caso ya cubierto de
// 1042-9-LE26 ("de (si corresponde)"). La casilla de la empresa quedaba vacía aunque el RUT de al
// lado (mismo blanco vecino) sí resolvía bien.
test('declaración jurada: "en representación legal (completar si aplica) de" resuelve la empresa', () => {
  const o = 'Cédula Nacional de Identidad N° ; en representación legal (completar si aplica) de , RUT ';
  const pos = o.indexOf('de ,') + 3;
  assert.equal(campoDeBlancoInline(blanco(o, pos)), 'razon_social');
});

// BUG REAL (26-oct-2026, 1414396-26-LP26, ANEXO N°3, reportado con captura): "Mi representada
// ___ (SÍ/NO) posee un programa de integridad" salía con la razón social en la casilla del SÍ/NO.
test('"Mi representada ___ (SÍ/NO) posee…": el blanco es la respuesta SÍ/NO, decisión del usuario', () => {
  const o = 'Mi representada  (SÍ/NO) posee un programa de integridad que es conocido por su personal';
  assert.equal(campoDeBlancoInline(blanco(o, o.indexOf('representada ') + 13, { largo: 0 })), null);
  assert.equal(clasificarPendiente('(SÍ/NO) posee un programa de integridad').categoria, 'decision_del_usuario');
  // Sin el "(Sí/No)" detrás, "mi representada ___" sigue siendo la empresa.
  const o2 = 'Mi representada  declara bajo juramento';
  assert.equal(campoDeBlancoInline(blanco(o2, o2.indexOf('representada ') + 13)), 'razon_social');
});

test('"representación de ___" sin el "en" delante también es la empresa (1414396-26-LP26)', () => {
  const o = 'con domicilio en Camino El Oliveto 575 representación de , RUT';
  assert.equal(campoDeBlancoInline(blanco(o, o.indexOf('representación de ') + 18, { largo: 0 })), 'razon_social');
});

// ── Capa 5: localidad de la firma (hueco abierto del instructivo) ────────────────────────────
test('localidad de firma: "En ____ a 12 de agosto" es la comuna del ORGANISMO, no la región de la empresa', () => {
  const o = 'En  a 12 de agosto de 2026';
  assert.equal(campoDeBlancoInline(blanco(o, 3)), 'licitacion_comuna');
});

test('localidad: "en" sin fecha detrás no es localidad — no se fuerza', () => {
  const o = 'participa en  el proceso';
  assert.equal(campoDeBlancoInline(blanco(o, o.indexOf('en ') + 3)), null);
});

// ── Marcadores literales del organismo ───────────────────────────────────────────────────────
test('marcador: el texto dentro del marcador manda sobre el contexto inferido', () => {
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: '[Nombre Completo del Representante Legal]' })), 'representante_nombre');
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: '[Número de RUN]' })), 'representante_rut');
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: '<<NOMBRE PERSONA NATURAL O PERSONA JURIDICA>>' })), 'razon_social');
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: '[Insertar ID de Mercado Público]' })), 'licitacion_codigo');
});

// BUG REAL (medido en el barrido de 300 documentos reales, 2-sep-2026: "Nombre y firma" sin
// resolver en 4 licitaciones distintas pese a que esa MISMA frase, como etiqueta de CELDA, ya la
// resuelve el diccionario cerrado hace tiempo). REGLAS_MARCADOR es chica y no traía esta entrada;
// el diccionario grande (campoDeEtiquetaInequivoca) sí, pero nunca se consultaba para marcadores.
test('marcador: cuando REGLAS_MARCADOR no lo cubre, se prueba contra el diccionario cerrado grande', () => {
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: 'Nombre y firma' })), 'representante_nombre');
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: 'Razón Social' })), 'razon_social');
  // Control: un marcador que de verdad no nombra ningún dato conocido sigue sin resolver.
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: 'observaciones adicionales' })), null);
});

test('marcador que es una INSTRUCCIÓN al oferente nunca se autocompleta', () => {
  const m = '[indicar en esta casilla el número del documento que respalda]';
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: m })), null);
});

// REGRESIÓN 2928-17-LE26 (ANEXO N°2B): "indique" es la forma burocrática chilena de "escriba
// aquí" — antes bloqueaba el marcador ANTES de mirar si nombraba un dato conocido, así que
// "indique dirección" quedaba tan pendiente como una instrucción genuinamente libre. Ahora se
// prueba primero contra los campos conocidos; el bloqueo por instrucción queda de red de
// seguridad solo para lo que de verdad no calza con nada (el test de arriba lo sigue protegiendo).
test('REGRESIÓN 2928-17-LE26: "indique" + un dato conocido SÍ se autocompleta — el verbo no es la señal, es no calzar con nada', () => {
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: 'indique dirección, comuna y región' })), 'direccion');
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: 'indique ID de licitación' })), 'licitacion_codigo');
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: 'RUN representante legal' })), 'representante_rut');
});

// REGRESIÓN 2928-17-LE26: "dirección, comuna y región" en un solo blanco — sin esta regla
// compuesta, "comuna" (que aparece más abajo en la lista) ganaba por orden y la casilla quedaba con
// SOLO la comuna ("Concepción") en vez de la dirección completa, sin ningún aviso de que faltaba
// el resto. `direccion` ya trae la comuna al final, así que un solo valor responde las tres partes.
test('REGRESIÓN 2928-17-LE26: "dirección, comuna y región" junto resuelve a la dirección completa, no solo a la comuna', () => {
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: 'dirección, comuna y región' })), 'direccion');
  // Sin la palabra "dirección"/"domicilio" al lado, "comuna" sola sigue siendo solo la comuna.
  assert.equal(campoDeBlancoInline(blanco('texto', 0, { textoMarcador: 'comuna' })), 'comuna');
});

// ── Motor completo + guardarraíl anti-invención ──────────────────────────────────────────────
test('resolverDeterminista: resuelve la tabla de identificación entera sin llamar a nadie', () => {
  const parrafos = [parrafo(0, 'ANEXO N°1 — IDENTIFICACIÓN DEL OFERENTE'), parrafo(1, ''), parrafo(2, ''), parrafo(3, '')];
  const r = resolverDeterminista({
    candidatos: [celda(1, 'Razón Social'), celda(2, 'R.U.T.'), celda(3, 'Nombre del Representante Legal')],
    blancosInline: [], parrafos, empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 1), 'Comercial Los Robles SpA');
  assert.equal(valorAuto(r.celda, 2), '76.902.659-2');
  assert.equal(valorAuto(r.celda, 3), 'Lidia Valenzuela Soto');
  assert.equal(r.celdaSinResolver.length, 0);
});

test('REGRESIÓN 2928-17-LE26: "contraparte técnica del oferente" no contamina el resto del bloque', () => {
  // Misma tabla de identificación densa del caso real: "Razón Social" y "RUT" del oferente
  // conviven, a menos de GAP=4 párrafos, con la sección "ANTECEDENTES CONTRAPARTE TÉCNICA DEL
  // OFERENTE" — el enlace técnico que el propio oferente designa, no un tercero. Antes del fix,
  // "contraparte" a secas en RE_BLOQUE_TERCERO se probaba contra las etiquetas de TODO el bloque
  // (construirBloques las agrupa por cercanía), así que una sola mención de "contraparte" apagaba
  // la resolución de las 14 casillas de la tabla entera, no solo la de esa sección.
  // "RUT de la Empresa" (no el "RUT" pelado) para no acoplar este test a la regla de coherencia
  // de titular del RUT pelado (1b, otro mecanismo, ya cubierto en sus propios tests). El párrafo 3
  // es el encabezado REAL de la sección (como en el documento real): es lo que
  // `esBloqueDesignadoPorNosotros`/`encabezadoDeSeccionMasCercano` usa para dejarla pendiente —
  // sin él, "Nombre completo" pelado se resolvería igual por la capa de contexto de persona, y el
  // test no distinguiría si el guardarraíl correcto sigue funcionando.
  const parrafos = [
    parrafo(0, 'ANEXO N°1A — IDENTIFICACIÓN PERSONA JURÍDICA'),
    parrafo(1, ''), parrafo(2, ''),
    parrafo(3, 'ANTECEDENTES CONTRAPARTE TÉCNICA DEL OFERENTE'),
  ];
  const r = resolverDeterminista({
    candidatos: [
      celda(1, 'Nombre o Razón Social'), celda(2, 'RUT de la Empresa'),
      celda(4, 'ANTECEDENTES CONTRAPARTE TÉCNICA DEL OFERENTE — Nombre completo'),
      celda(6, 'ANTECEDENTES CONTRAPARTE TÉCNICA DEL OFERENTE — Teléfono de contacto'),
    ],
    blancosInline: [], parrafos, empresa: EMPRESA,
  });
  // Las casillas del OFERENTE, ajenas a la sección de la contraparte, se resuelven igual que siempre.
  // ESTO es lo que el test protege desde el 28-ago-2026 y sigue igual de vigente: una mención de
  // "contraparte" NO puede apagar las casillas del resto de la tabla.
  assert.equal(valorAuto(r.celda, 1), 'Comercial Los Robles SpA');
  assert.equal(valorAuto(r.celda, 2), '76.902.659-2');
  // CAMBIO DE CRITERIO DEL USUARIO (31-ago-2026, sobre este mismo documento): "donde dice
  // contraparte DEL OFERENTE va lo del oferente". Antes estas dos quedaban pendientes porque la
  // regla previa ("en el coordinador técnico no se pone nada, eso lo llena el asistente") se
  // aplicaba a cualquier contraparte. Extendido después el mismo día: "coordinador"/"contraparte
  // técnica" a secas también se llenan (ver test de esBloqueDesignadoPorNosotros más abajo). El
  // nombre es el de la PERSONA, no la razón social.
  assert.equal(valorAuto(r.celda, 4), 'Lidia Valenzuela Soto');
  assert.equal(valorAuto(r.celda, 6), '+56 45 2 123456');
  assert.equal(r.celdaSinResolver.length, 0);
});

test('resolverDeterminista: la categoría acompaña al campo (la UI agrupa por ella)', () => {
  const r = resolverDeterminista({
    candidatos: [celda(1, 'Nombre del Representante Legal'), celda(5, 'ID Licitación Pública')],
    blancosInline: [], parrafos: [parrafo(0, 'x')], empresa: EMPRESA,
  });
  assert.equal(r.celda.get(1)?.categoria, 'perfil_representante_legal');
  assert.equal(r.celda.get(5)?.categoria, 'datos_licitacion');
});

test('guardarraíl: campo reconocido pero SIN valor en la ficha queda pendiente, nunca inventado', () => {
  const r = resolverDeterminista({
    candidatos: [celda(1, 'Notaría'), celda(2, 'N° de cuenta')],
    blancosInline: [], parrafos: [parrafo(0, 'x')], empresa: EMPRESA,
  });
  // Lo que este test protege es que NO se invente nada: ninguna de las dos casillas se autocompleta.
  assert.equal([...r.celda.values()].filter(v => v.tipo === 'auto').length, 0);
  // Desde el 28-ago-2026 quedan como pendiente EXPLÍCITO (con el motivo "falta X en la ficha") en
  // vez de caer al cajón de "no reconocí la etiqueta" — ver los tests de "falta en ficha" abajo.
  // El motor sabe qué dato pide cada una, así que no tiene sentido mandarlas a adivinar más abajo.
  assert.equal(r.celda.size, 2);
  assert.equal(r.celdaSinResolver.length, 0);
  assert.deepEqual(r.faltantesFicha.map(f => f.campo).sort(), ['banco_numero', 'notaria']);
});

test('campoFijo (estructura del documento) manda sobre cualquier otra capa', () => {
  const r = resolverDeterminista({
    candidatos: [celda(1, 'RUT:', { campoFijo: 'representante_rut' })],
    blancosInline: [], parrafos: [parrafo(0, 'FIRMA REPRESENTANTE LEGAL:')], empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 1), '6.736.698-0');
});

test('resolverDeterminista es idempotente: dos corridas dan exactamente lo mismo', () => {
  const entrada = {
    candidatos: [celda(1, 'Nombre'), celda(2, 'RUT'), celda(3, 'Nombre de la Empresa')],
    blancosInline: [], parrafos: [parrafo(0, 'ANEXO N°5')], empresa: EMPRESA,
  };
  const a = resolverDeterminista(entrada), b = resolverDeterminista(entrada);
  assert.deepEqual([...a.celda], [...b.celda]);
  // Y el resultado es el correcto del caso real, no solo estable.
  assert.equal(valorAuto(a.celda, 1), 'Lidia Valenzuela Soto');
  assert.equal(valorAuto(a.celda, 3), 'Comercial Los Robles SpA');
});

// ── Política fija — DESACTIVADA a pedido explícito del usuario (8-sep-2026) ────────────────────
// El auto-"SÍ" seguía saliendo contradictorio (SÍ y SÍ) en formatos nuevos pese a los guardarraíles
// de RE_CASILLA_MARCAR/RE_ALTERNATIVA_CUENTA_CON, y el usuario pidió dejarlo siempre en manual:
// "mejor dejamelo manual cuando tenga que poner programa de integridad". Ahora la pregunta, en
// cualquier formato, NUNCA se autocompleta — queda pendiente para que el oferente decida.
test('programa de integridad: la pregunta SÍ/NO NUNCA se autocompleta; "describa" sigue quedando al humano', () => {
  const parrafos = [parrafo(0, '¿La empresa cuenta con un Programa de Integridad?')];
  const conRespuesta = { ...EMPRESA, programa_integridad_respuesta: 'SÍ' } as EmpresaCampos;
  const r = resolverDeterminista({
    candidatos: [celda(1, '¿Cuenta con Programa de Integridad?')],
    blancosInline: [], parrafos, empresa: conRespuesta,
  });
  assert.equal(valorAuto(r.celda, 1), null);
  assert.ok(r.celdaSinResolver.some(c => c.indice === 1), 'queda pendiente para que el oferente decida');

  const r2 = resolverDeterminista({
    candidatos: [celda(1, 'Describa en qué consiste su Programa de Integridad')],
    blancosInline: [], parrafos, empresa: conRespuesta,
  });
  assert.equal(r2.celda.size, 0);
});

// BUG REAL (ANEXO N°2 de 2724-35-LP26, encontrado por el repaso de IA el 19-ago-2026): el anexo
// completo se titula "PROGRAMA DE INTEGRIDAD", así que el CONTEXTO del bloque activaba la política
// para cualquier casilla no resuelta del documento — el pie de firma "<Ciudad>, <día/mes/año>"
// quedó con "SÍ" escrito adentro. Ya no hay política que activar, pero el test se conserva: ninguna
// casilla de OTRO dato debe recibir jamás la respuesta de integridad.
test('programa de integridad: una casilla que pide OTRO dato no recibe el "SÍ" por el contexto', () => {
  const parrafos = [parrafo(0, 'DECLARACIÓN JURADA — PROGRAMA DE INTEGRIDAD')];
  const conRespuesta = { ...EMPRESA, programa_integridad_respuesta: 'SÍ' } as EmpresaCampos;
  for (const etiqueta of ['<Ciudad>, <día/mes/año>', 'Fecha', 'Comuna', 'RUT del oferente', 'Firma']) {
    const r = resolverDeterminista({
      candidatos: [celda(1, etiqueta)], blancosInline: [], parrafos, empresa: conRespuesta,
    });
    assert.notEqual(valorAuto(r.celda, 1), 'SÍ', `"${etiqueta}" no puede recibir la respuesta de integridad`);
  }

  // Y la casilla que ANTES era "la pregunta" también queda pendiente ahora — sin política que aplicar.
  const ok = resolverDeterminista({
    candidatos: [celda(1, '¿Cuenta con uno?')], blancosInline: [], parrafos, empresa: conRespuesta,
  });
  assert.equal(valorAuto(ok.celda, 1), null);
});

// BUG REAL (2-sep-2026, FORMULARIO D "DECLARACIÓN JURADA PROGRAMA DE INTEGRIDAD", 2704-67-LE26,
// reportado con captura por el usuario: "me debe dejar a mí decidir si pongo sí o no... aquí no va
// nada"): la pregunta venía como una fila de checkbox — "SI" | ☐ | "NO" | ☐ — DOS candidatos
// separados, cada uno con la etiqueta pelada de su propia opción. Como los dos comparten el mismo
// contexto de bloque (la pregunta de integridad), la política fija los marcaba a los DOS con "Sí" a
// la vez — dato inventado y, encima, contradictorio en el propio documento. Una opción de MARCAR
// ("SI"/"NO" a secas) nunca es la política fija: es una decisión excluyente del oferente, igual que
// cualquier "Cumple/No cumple" — debe quedar pendiente.
test('programa de integridad: una fila de checkbox SI/NO (dos casillas de marcar) NUNCA se autocompleta', () => {
  const parrafos = [parrafo(0, '¿Cuenta con algún programa de integridad? Si su respuesta es SI complete la siguiente declaración jurada')];
  const conRespuesta = { ...EMPRESA, programa_integridad_respuesta: 'SÍ' } as EmpresaCampos;
  const r = resolverDeterminista({
    candidatos: [celda(1, 'SI'), celda(2, 'NO')], blancosInline: [], parrafos, empresa: conRespuesta,
  });
  assert.equal(valorAuto(r.celda, 1), null, 'la opción "SI" no debe marcarse sola');
  assert.equal(valorAuto(r.celda, 2), null, 'la opción "NO" no debe marcarse sola');
  assert.ok(r.celdaSinResolver.some(c => c.indice === 1), 'la opción "SI" queda pendiente (decisión del oferente)');
  assert.ok(r.celdaSinResolver.some(c => c.indice === 2), 'la opción "NO" queda pendiente (decisión del oferente)');
});

// BUG REAL (7-sep-2026, tabla "PROGRAMA(S) DE INTEGRIDAD Y COMPLIANCE", reportado por el usuario
// con captura: "me pone sí y sí, solo me tiene que poner que sí contamos o no en la otra"): mismo
// patrón que el checkbox SI/NO de arriba, pero la opción viene como una FILA ENTERA en prosa
// ("Cuenta con…" / "No cuenta con…"), cada una con su propia celda "Marcar alternativa" al lado.
// Las dos etiquetas nombran "integridad" y comparten el mismo contexto de bloque, así que la
// política fija las marcaba a las DOS con "SÍ" — el documento salía contradictorio consigo mismo.
test('programa de integridad: una fila "Cuenta con…" / "No cuenta con…" (alternativa en prosa) NUNCA se autocompleta', () => {
  const parrafos = [parrafo(0, 'PROGRAMA(S) DE INTEGRIDAD Y COMPLIANCE')];
  const conRespuesta = { ...EMPRESA, programa_integridad_respuesta: 'SÍ' } as EmpresaCampos;
  const r = resolverDeterminista({
    candidatos: [
      celda(1, 'Cuenta con programa (s) de integridad y compliance que sean conocidos por el personal'),
      celda(2, 'No cuenta con programa (s) de integridad y compliance que sean conocidos por el personal'),
    ],
    blancosInline: [], parrafos, empresa: conRespuesta,
  });
  assert.equal(valorAuto(r.celda, 1), null, 'la fila "Cuenta con…" no debe marcarse sola');
  assert.equal(valorAuto(r.celda, 2), null, 'la fila "No cuenta con…" no debe marcarse sola');
  assert.ok(r.celdaSinResolver.some(c => c.indice === 1), 'la fila "Cuenta con…" queda pendiente (decisión del oferente)');
  assert.ok(r.celdaSinResolver.some(c => c.indice === 2), 'la fila "No cuenta con…" queda pendiente (decisión del oferente)');
  assert.equal(clasificarPendiente('Cuenta con programa (s) de integridad y compliance').categoria, 'decision_del_usuario');
  assert.equal(clasificarPendiente('No cuenta con programa (s) de integridad y compliance').categoria, 'decision_del_usuario');
});

// ── Clasificación del pendiente ──────────────────────────────────────────────────────────────
test('clasificarPendiente: distingue precio, decisión, tercero y título', () => {
  assert.equal(clasificarPendiente('Valor unitario neto').categoria, 'especifico_licitacion');
  assert.equal(clasificarPendiente('Plazo de entrega en días').categoria, 'especifico_licitacion');
  assert.equal(clasificarPendiente('Marque con una X').categoria, 'decision_del_usuario');
  assert.equal(clasificarPendiente('Nombre del cliente que certifica').categoria, 'declaracion_tercero');
  assert.equal(clasificarPendiente('ANTECEDENTES GENERALES').categoria, 'no_aplica_al_oferente');
  assert.equal(clasificarPendiente('').categoria, 'especifico_licitacion');
});

test('clasificarPendiente: siempre trae un motivo legible para mostrar bajo la casilla', () => {
  for (const e of ['Valor unitario', 'Marque con una X', '', 'Individualización del compareciente']) {
    assert.ok(clasificarPendiente(e).motivo.length > 20, e);
  }
});

// ── Casos reales que el banco encontró (17-ago-2026) ─────────────────────────────────────────
test('REGRESIÓN 1738-18-LE26: la tabla numerada "1.- NOMBRE…" se resuelve entera', () => {
  const etiquetas: [string, string][] = [
    ['1.- NOMBRE COMPLETO DEL PROPONENTE O RAZON SOCIAL:', 'razon_social'],
    ['2.- RUT:', 'rut'],
    ['3.- NOMBRE DEL REPRESENTANTE LEGAL:', 'representante_nombre'],
    ['4.- RUT DEL REPRESENTANTE LEGAL:', 'representante_rut'],
    ['5.- DIRECCION (Calle, N°, Comuna):', 'direccion'],
    ['6.- N° DE TELEFONO:', 'telefono1'],
    ['7.- CORREO ELECTRÓNICO:', 'email1'],
  ];
  for (const [e, campo] of etiquetas) assert.equal(campoDeEtiquetaInequivoca(e), campo, e);
});

test('1058086-43-LP26: "R.U.T. N°:" es la etiqueta más común del país escrita con puntos', () => {
  assert.equal(campoDeEtiquetaInequivoca('R.U.T. N°:'), 'rut');
});

test('inline tras "Etiqueta:" usa el MISMO diccionario que las celdas, sin duplicar reglas', () => {
  const caso = (texto: string) => campoDeBlancoInline(blanco(texto, texto.length));
  assert.equal(caso('Nombre o Razón Social: '), 'razon_social');
  assert.equal(caso('ID LICITACIÓN: '), 'licitacion_codigo');
  assert.equal(caso('Cargo: '), 'representante_cargo');
  assert.equal(caso('FECHA                                 : '), 'fecha_hoy');
  // Una etiqueta que el diccionario no reconoce sigue quedando pendiente, no se fuerza.
  assert.equal(caso('Institución: '), null);
});

// ── Guardarraíl: bloque de un TERCERO no se llena con datos de la empresa ────────────────────
test('REGRESIÓN 1058086-43-LP26: "Nombre/Cargo/Institución" es la firma de un TERCERO, no la nuestra', () => {
  // "Cargo" solo es inequívoco (capa 1) y "Nombre" lo resuelve la capa 2 por bloque — pero acá
  // el bloque certifica algo DEL OFERENTE y lo firma alguien de OTRA institución: ninguno de los
  // dos debe llenarse con la ficha de la empresa.
  const p = 'Nombre: __________________________________________Cargo: ___________________________________________Institución: ______________________________________';
  assert.equal(campoDeBlancoInline(blanco(p, 8, { largo: 42, contexto: 'Nombre:' })), null);
  assert.equal(campoDeBlancoInline(blanco(p, 57, { largo: 43, contexto: 'Cargo:' })), null);

  const parrafos = [parrafo(0, 'CERTIFICADO DE EXPERIENCIA')];
  // Con "Institución" como hermana del mismo bloque, "Cargo" pelado queda pendiente.
  const rBloque = resolverDeterminista({
    candidatos: [celda(1, 'Institución'), celda(2, 'Cargo')],
    blancosInline: [], parrafos, empresa: EMPRESA,
  });
  assert.equal(rBloque.celda.has(2), false);
  assert.equal(rBloque.celdaSinResolver.some(c => c.indice === 2), true);
});

test('el guardarraíl de tercero no bloquea un "Cargo:" normal, sin institución cerca', () => {
  const r = resolverDeterminista({
    candidatos: [celda(1, 'Cargo')],
    blancosInline: [], parrafos: [parrafo(0, 'firma del representante legal')], empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 1), 'Gerente General');
});

// ── Casos reales del certificado de experiencia (1786987035022_ANEXO_N2.docx, 17-ago-2026) ──
test('REGRESIÓN certificado de experiencia: "Correo del que EXTIENDE el certificado" es del TERCERO, no nuestro', () => {
  // Encabezado real: "DATOS DE LA PERSONA QUE EXTIENDE EL CERTIFICADO." — no dice "institución" ni
  // "mandante" ni ninguna de las frases que ya cazaba el guardarraíl; había que ampliarlo.
  const parrafos = [parrafo(0, 'DATOS DE LA PERSONA QUE EXTIENDE EL CERTIFICADO.')];
  const empresaConCorreo = { ...EMPRESA, email1: 'contacto@nuestraempresa.cl' } as EmpresaCampos;
  const r = resolverDeterminista({
    candidatos: [celda(1, 'Nombre'), celda(2, 'Correo electrónico')],
    blancosInline: [], parrafos, empresa: empresaConCorreo,
  });
  assert.equal(r.celda.has(1), false);
  assert.equal(r.celda.has(2), false, 'el correo de la empresa no debe escribirse en la casilla del tercero');
});

test('"Nombre del proveedor postulante a la licitación" SÍ somos nosotros — se resuelve', () => {
  assert.equal(campoDeEtiquetaInequivoca('Nombre del proveedor postulante a la licitación'), 'razon_social');
});

// REGRESIÓN 2296-48-LE26 (Municipalidad de Conchalí, 18-ago-2026). Los datos de empresa/oferente
// de este pliego quedaban TODOS pendientes y clasificados "no_aplica_al_oferente" — el peor
// resultado posible: el anexo se veía completo pero salía sin la identificación del oferente.
// Cuatro brechas distintas, una por línea de este test.
test('REGRESIÓN 2296-48-LE26: los datos del oferente de ese pliego SÍ se reconocen', () => {
  // 1. La palabra sola, sin "nombre" ni "razón social" delante.
  assert.equal(campoDeEtiquetaInequivoca('PROPONENTE:'), 'razon_social');
  // 2. "oferente" intercalado entre "nombre" y "o razón social".
  assert.equal(campoDeEtiquetaInequivoca('NOMBRE OFERENTE O RAZÓN SOCIAL:'), 'razon_social');
  // 3. La casilla que ofrece las dos formas (empresa o persona natural) es el RUT de la empresa.
  assert.equal(campoDeEtiquetaInequivoca('RUT o C.I:'), 'rut');
  // 4. El organismo aclara de dónde sale el giro; sigue siendo el mismo dato de la ficha.
  assert.equal(campoDeEtiquetaInequivoca('GIRO SII:'), 'giro');
  assert.equal(campoDeEtiquetaInequivoca('GIRO SERVICIOS DE IMPUESTOS INTERNOS:'), 'giro');
});

// La viñeta de LETRA con puntuación compuesta ("A.-", "B.-") no se estaba quitando, así que la
// etiqueta quedaba como "a - razon social del proponente" y no matcheaba nada.
test('REGRESIÓN 2296-48-LE26: la viñeta "A.-" se quita como cualquier otra numeración de lista', () => {
  assert.equal(campoDeEtiquetaInequivoca('A.- RAZÓN SOCIAL DEL PROPONENTE:'), 'razon_social');
  assert.equal(campoDeEtiquetaInequivoca('B.- NOMBRE DEL REPRESENTANTE LEGAL'), 'representante_nombre');
  // Guardarraíl que no se puede perder: "R.U.T." NO es la viñeta "r." — no hay espacio entre el
  // punto y la letra siguiente, que es justo lo que distingue una viñeta real de una sigla.
  assert.equal(campoDeEtiquetaInequivoca('R.U.T.'), 'rut');
});

// Evidencia de ANEXOS REALES YA PRESENTADOS (banco de plantillas del usuario, 18-ago-2026): se
// extrajeron los pares "etiqueta → lo que escribió el humano" de 20 anexos presentados y se
// contrastaron contra el diccionario. Estas son las etiquetas que un humano respondió con un dato
// de la ficha de empresa y que nosotros dejábamos pendientes — brechas medidas, no supuestas.
test('etiquetas de anexos REALES ya presentados que quedaban pendientes', () => {
  assert.equal(campoDeEtiquetaInequivoca('PROFESIÓN, OFICIO O GIRO'), 'giro');
  assert.equal(campoDeEtiquetaInequivoca('NOMBRE EMPRESA'), 'razon_social');
  assert.equal(campoDeEtiquetaInequivoca('DOMICILIO Y COMUNA'), 'direccion');
  assert.equal(campoDeEtiquetaInequivoca('Domicilio comercial que acredita'), 'direccion');
  assert.equal(campoDeEtiquetaInequivoca('TELÉFONO FIJO Y CELULAR'), 'telefono1');
  assert.equal(campoDeEtiquetaInequivoca('N° DE CÉDULA NACIONAL DE IDENTIDAD'), 'representante_rut');
  // Guardarraíl: "CÉDULA DE IDENTIDAD" a secas seguía siendo del representante, no de la empresa.
  assert.equal(campoDeEtiquetaInequivoca('CÉDULA DE IDENTIDAD'), 'representante_rut');
});

// BUG REAL (18-ago-2026, "Formatos Esmaltes" de La Serena — documento GENERADO por el sistema al
// que el usuario reportó datos faltantes): el paréntesis se usa de las DOS formas opuestas.
// Como ACOTACIÓN de una etiqueta que ya existe ("Nombre (si correspondiere)") hay que borrarlo.
// Pero cuando el organismo no escribe etiqueta y deja SOLO el paréntesis como marcador de qué va
// ahí, borrarlo dejaba la etiqueta VACÍA — el documento decía literalmente el nombre del campo y
// la casilla igual quedaba en blanco. Se distingue por la forma: si envuelve TODO, es la etiqueta.
test('REGRESIÓN Formatos Esmaltes: un paréntesis que envuelve TODA la etiqueta ES la etiqueta', () => {
  assert.equal(campoDeEtiquetaInequivoca('(Razón social empresa)'), 'razon_social');
  assert.equal(campoDeEtiquetaInequivoca('(Rut de Empresa)'), 'rut');
  assert.equal(campoDeEtiquetaInequivoca('(Rut representante legal)'), 'representante_rut');
  // El typo "representate" (sin la "n") es real y frecuente en los pliegos.
  assert.equal(campoDeEtiquetaInequivoca('(representate legal)'), 'representante_nombre');
  // Guardarraíl: con texto AFUERA del paréntesis sigue siendo una acotación que se descarta —
  // "Nombre" pelado es ambiguo por diseño y lo resuelve la capa 2 mirando el bloque.
  assert.equal(campoDeEtiquetaInequivoca('Nombre (si correspondiere)'), null);
  // Guardarraíl: un paréntesis que no nombra ningún campo no inventa uno.
  assert.equal(campoDeEtiquetaInequivoca('(SOLO SI CORRESPONDE)'), null);
});

// Misma raíz que el test del paréntesis de arriba, pero por la ruta INLINE (blanco en medio del
// texto). El match de etiqueta exigía que el texto terminara en ":", así que un rótulo entre
// paréntesis nunca llegaba al diccionario y la casilla quedaba en blanco aunque el documento
// dijera qué campo va ahí. Caso real "Formatos Esmaltes" (La Serena).
test('REGRESIÓN Formatos Esmaltes: rótulo entre paréntesis junto al blanco inline', () => {
  // El rótulo va DESPUÉS de la raya, que es como lo imprime este organismo.
  const linea = '______________________ (Razón social empresa)';
  assert.equal(campoDeBlancoInline(blanco(linea, 0)), null, 'sin texto antes no se resuelve');

  // `largo` es el ancho real de la raya: sin eso, el texto "después del blanco" arrastraría los
  // guiones bajos y el rótulo no quedaría pegado al paréntesis.
  const raya = '______________________';
  const conAntes = `Firma: ${raya} (Rut de Empresa)`;
  assert.equal(campoDeBlancoInline(blanco(conAntes, 'Firma: '.length, { largo: raya.length })), 'rut');

  // Y también cuando el rótulo va ANTES del blanco.
  const antes = 'Nombre (Razón social empresa) ______________________';
  assert.equal(campoDeBlancoInline(blanco(antes, antes.indexOf('_'))), 'razon_social');

  // Guardarraíl: un paréntesis que no nombra ningún campo sigue sin resolverse.
  const neutro = `Declaro (bajo juramento) ${raya}`;
  assert.equal(campoDeBlancoInline(blanco(neutro, neutro.indexOf('_'), { largo: raya.length })), null);
});

// REGRESIÓN 1247197-54-LE26 ("DECLARACIÓN JURADA PARA CONTRATAR", 18-ago-2026). Ese organismo
// rotula con UN par de ángulos y repite "o persona natural según corresponda" en TODOS los
// marcadores, para cubrir los dos tipos de oferente. Dos bugs distintos:
//   1. `<…>` simple no era un marcador reconocido (solo `<<…>>`) → el anexo se veía "sin nada que
//      llenar" cuando pedía los seis datos más básicos. Arreglado en anexos-docx.ts.
//   2. "RUT representante legal o persona natural…" caía en la regla de "representante legal" y se
//      completaba con el NOMBRE donde iba el RUT: un dato equivocado en una declaración jurada.
test('REGRESIÓN 1247197-54-LE26: el DATO manda sobre el TITULAR en los marcadores de RUT', () => {
  const marcador = (textoMarcador: string) => campoDeBlancoInline(blanco('texto', 0, { textoMarcador }));
  // Los dos marcadores del caso real. "o persona natural según corresponda" está en AMBOS, así que
  // no puede ser la señal que desambigua — lo que decide es la palabra pegada al dato.
  assert.equal(marcador('<RUT representante legal o persona natural según corresponda >'), 'representante_rut');
  assert.equal(marcador('<RUT empresa o persona natural según corresponda >'), 'rut');
  assert.equal(marcador('<nombre de representante legal o persona natural según corresponda >'), 'representante_nombre');
  assert.equal(marcador('<razón social empresa o persona natural según corresponda >'), 'razon_social');
  assert.equal(marcador('<domicilio>'), 'direccion');
  // "Cédula de identidad" sola sigue siendo del representante, como siempre.
  assert.equal(marcador('[Cédula de identidad]'), 'representante_rut');
});

// "E-mail" (con guion) es una de las etiquetas más frecuentes que existe, y quedaba sin reconocer:
// normalizarEtiqueta conserva el guion a propósito (lo necesita el sufijo "N°1-A"), así que
// "e-mail" llegaba con el guion y el patrón, que solo aceptaba espacio o nada, no calzaba.
test('el correo se reconoce con guion, con espacio y junto', () => {
  for (const e of ['E-mail', 'E-MAIL:', 'e mail', 'email', 'Correo electrónico', 'Correo Electrónico del Oferente']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'email1', e);
  }
});

// BUG REAL (18-ago-2026, ANEXO N°4 de 1247197-54-LE26 — el usuario lo vio en el .docx generado):
// "con domicilio en <domicilio>, <comuna>, <ciudad> en representación de…" salió como
// "Camino El Oliveto N° 575 N° 6, Talagante, CONCHALÍ, CONCHALÍ": la comuna de la Municipalidad de
// Conchalí (el organismo comprador) metida dentro del domicilio de una empresa de Talagante.
test('REGRESIÓN ANEXO N°4: "<comuna>"/"<ciudad>" son del OFERENTE, no del organismo', () => {
  const marcador = (textoMarcador: string) => campoDeBlancoInline(blanco('texto', 0, { textoMarcador }));
  // `textoMarcador` llega SIN los delimitadores (ver BlancoInline en anexos-docx.ts); se prueban
  // las dos formas igual, para que la regla no dependa de ese detalle.
  assert.equal(marcador('comuna'), 'comuna');
  assert.equal(marcador('ciudad'), 'ciudad');
  assert.equal(marcador('<comuna>'), 'comuna');
  assert.equal(marcador('<ciudad>'), 'ciudad');
  // La localidad de FIRMA sí es la del organismo, y la resuelve RE_LOCALIDAD_FIRMA por el contexto
  // de la frase (no por el marcador) — ese camino no se toca.
  const firma = 'En ____________ a 12 de agosto de 2026';
  assert.equal(campoDeBlancoInline(blanco(firma, firma.indexOf('_'), { largo: 14 })), 'licitacion_comuna');
});

// BUG REAL (1042-9-LE26, Anexo Impacto Ambiental): "En ____, ____, de____de 2026" — sin la "a"
// antes del día y con COMA en vez de espacio entre las piezas. RE_SIGUE_FECHA solo reconocía "a" /
// "con fecha" / "el día" o un NÚMERO ya escrito antes de "de" — acá el día todavía es una raya, no
// un número, así que la localidad quedaba sin resolver pese a que la frase completa SÍ es la
// fórmula de firma.
test('localidad de firma: "En <ciudad>, <día>, de <mes> de <año>" (comuna separada por coma, sin "a")', () => {
  const firma = 'En __________, ______, de________________de 2026, don (doña) ________, declaro:';
  assert.equal(campoDeBlancoInline(blanco(firma, firma.indexOf('_'), { largo: 10 })), 'licitacion_comuna');
});

// El campo `direccion` de la ficha YA trae la comuna adentro ("Camino El Oliveto N° 575 N° 6,
// Talagante"), así que "con domicilio en <domicilio>, <comuna>, <ciudad>" salía como
// "…N° 6, Talagante, Talagante, Talagante" (reportado por el usuario en el ANEXO N°4 de
// 1247197-54-LE26). Cuando el párrafo pide la comuna aparte, la dirección va sin ella.
test('direccionSinComuna: recorta la comuna del final conservando el formato de la ficha', () => {
  assert.equal(
    direccionSinComuna({ direccion: 'Camino El Oliveto N° 575 N° 6, Talagante', comuna: 'Talagante' } as any),
    'Camino El Oliveto N° 575 N° 6',
  );
  // Sin tildes/mayúsculas exactas también recorta.
  assert.equal(
    direccionSinComuna({ direccion: 'Barros Arana N°492 Of.78, CONCEPCIÓN', comuna: 'Concepción' } as any),
    'Barros Arana N°492 Of.78',
  );
  // Si la comuna NO está en la dirección, no se toca nada.
  assert.equal(
    direccionSinComuna({ direccion: 'Barros Arana N°492 Of.78', comuna: 'Concepción' } as any),
    'Barros Arana N°492 Of.78',
  );
  // Si al recortar no queda nada, mejor repetir el dato que dejar la casilla vacía.
  assert.equal(direccionSinComuna({ direccion: 'Talagante', comuna: 'Talagante' } as any), 'Talagante');
  assert.equal(direccionSinComuna({ direccion: '', comuna: 'Talagante' } as any), null);
});

// REGLA DEL USUARIO (18-ago-2026, vista en el ANEXO N°2 de 1247197-54-LE26, "CARTA IDENTIFICACIÓN
// UTP"): la empresa usa el MISMO teléfono y el MISMO correo para todo — principal y alternativo son
// el mismo dato, y el del representante es el de la empresa. Esas dos casillas quedaban vacías.
test('teléfono y correo: "principal y alternativo" y el del representante son el MISMO dato', () => {
  for (const e of ['Teléfono principal y alternativo', 'Teléfono principal', 'Teléfono alternativo',
                   'Teléfono del representante legal', 'Fono principal y alternativo']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'telefono1', e);
  }
  for (const e of ['Correo electrónico principal y alternativo', 'Correo electrónico alternativo',
                   'Correo electrónico del representante legal', 'E-mail principal']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'email1', e);
  }
  // GUARDARRAÍL: esto vale SOLO para contacto. El nombre y el RUT del representante son de una
  // persona distinta de la empresa — confundirlos es el error que este archivo existe para evitar.
  assert.equal(campoDeEtiquetaInequivoca('Nombre del representante legal'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('RUT del representante legal'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('Razón social del oferente'), 'razon_social');
});

// REGRESIÓN FORMULARIO N°1 de 1063538-204-LE26 (18-ago-2026, reportado por el usuario sobre el
// documento generado). Tres cosas del mismo formulario:
test('REGRESIÓN FORMULARIO N°1: "RUT o Cédula de Identidad" es el RUT de la EMPRESA', () => {
  // El organismo ofrece las dos formas porque el oferente puede ser persona natural. Para nosotros
  // (persona jurídica) es el RUT de la empresa — el del representante tiene su propia casilla.
  for (const e of ['RUT o Cédula de Identidad', 'Cédula de Identidad o RUT', 'RUT/Cédula de Identidad', 'RUT o C.I']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'rut', e);
  }
});

// La PROFESIÓN u OFICIO no es el CARGO: un anexo puede pedir las dos en el mismo bloque
// ("Cargo: Gerente" / "Profesión u oficio: Empresaria"). Columna creada en migration-69.
test('profesión u oficio es un campo distinto del cargo', () => {
  for (const e of ['Profesión', 'Oficio', 'Profesión u oficio', 'Profesión o oficio', 'Título profesional',
                   'Profesión u oficio del representante legal']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'representante_profesion', e);
  }
  assert.equal(campoDeEtiquetaInequivoca('Cargo'), 'representante_cargo');
  assert.equal(campoDeEtiquetaInequivoca('Cargo del representante legal'), 'representante_cargo');
});

// "Coordinador Técnico" como ETIQUETA (no como bloque, ver esBloqueDesignadoPorNosotros) es un
// nombre de ROL, no de un campo de la ficha: no dice si pide nombre, teléfono o correo, así que no
// tiene un campo único al que mapear (regla del usuario, 18-ago-2026).
test('"coordinador técnico" a secas no mapea a un campo único de la ficha', () => {
  for (const e of ['Coordinador Técnico', 'Nombre del Coordinador Técnico', 'Coordinador del contrato']) {
    assert.equal(campoDeEtiquetaInequivoca(e), null, e);
  }
});

// REGRESIÓN FORMULARIO N°1 de 1063538-204-LE26 (18-ago-2026, extendida 31-ago-2026). El bloque
// "COORDINADOR TÉCNICO" traía las MISMAS etiquetas peladas que el del representante legal ("Nombre
// completo", "Cargo o función", "Correo electrónico"); hasta el 31-ago-2026 se dejaba en blanco por
// regla del usuario. Ese mismo día decidió lo contrario para "coordinador"/"contraparte técnica" a
// secas: se llenan con los datos del oferente. El bloqueo real que queda es para roles que el
// ORGANISMO designa para ejecutar el contrato (jefe de proyecto, supervisor/administrador del
// contrato) — esos siguen sin dato en la ficha.
test('REGRESIÓN FORMULARIO N°1: coordinador/contraparte técnica se llenan, jefe de proyecto no', () => {
  assert.equal(esBloqueDesignadoPorNosotros('COORDINADOR TECNICO*:'), false);
  assert.equal(esBloqueDesignadoPorNosotros('Coordinador del contrato'), false);
  assert.equal(esBloqueDesignadoPorNosotros('CONTRAPARTE TÉCNICA'), false);
  assert.equal(esBloqueDesignadoPorNosotros('CONTACTO DEL PROPONENTE:'), false);
  assert.equal(esBloqueDesignadoPorNosotros('REPRESENTANTE LEGAL:'), false);
  assert.equal(esBloqueDesignadoPorNosotros('DATOS DEL OFERENTE'), false);
  // Roles que sí designa el organismo: no hay dato en la ficha para esa persona puntual.
  assert.equal(esBloqueDesignadoPorNosotros('JEFE DE PROYECTO'), true);
  assert.equal(esBloqueDesignadoPorNosotros('Supervisor del Contrato'), true);
  assert.equal(esBloqueDesignadoPorNosotros('Administrador del contrato'), true);
});

// El encabezado de sección se distingue de una etiqueta de campo por estar en MAYÚSCULAS. Sin esto,
// "Nombre completo" (la etiqueta) se tomaría por encabezado y el bloqueo nunca encontraría el real.
test('encabezadoDeSeccionMasCercano: encuentra el encabezado real, no la etiqueta de campo', () => {
  const p = (texto: string, indice: number): any => ({ texto, indice, vacio: !texto });
  const parrafos = [
    p('REPRESENTANTE LEGAL:', 0), p('Nombre completo', 1), p('Lidia Valenzuela', 2),
    p('COORDINADOR TECNICO*:', 3), p('Nombre completo', 4), p('', 5),
    p('CONTACTO DEL PROPONENTE:', 6), p('Nombre completo', 7), p('', 8),
  ];
  assert.equal(encabezadoDeSeccionMasCercano(parrafos, 2), 'REPRESENTANTE LEGAL:');
  assert.equal(encabezadoDeSeccionMasCercano(parrafos, 5), 'COORDINADOR TECNICO*:');
  assert.equal(encabezadoDeSeccionMasCercano(parrafos, 8), 'CONTACTO DEL PROPONENTE:');
  assert.equal(encabezadoDeSeccionMasCercano(parrafos, 0), '');
});

// Las tres etiquetas de ese mismo formulario que quedaban en blanco.
test('REGRESIÓN FORMULARIO N°1: cédula/RUT con "N°" delante, y "Teléfono / Fax"', () => {
  assert.equal(campoDeEtiquetaInequivoca('N° Cédula de Identidad o RUT'), 'rut');
  assert.equal(campoDeEtiquetaInequivoca('Nº Cédula de Identidad'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('Teléfono (Anexo) / Fax'), 'telefono1');
  // Una casilla de FAX SOLA sigue pendiente: no tenemos fax y no se inventa.
  assert.equal(campoDeEtiquetaInequivoca('Fax'), null);
});

// REGRESIÓN FORMULARIO N°5 de 1063538-204-LE26 (18-ago-2026): "Mediante el presente Formulario, la
// empresa ______ certifica que el plazo para entrega…". El blanco pegado a "la empresa" es la razón
// social del oferente, sea cual sea la empresa asignada al negocio.
test('REGRESIÓN FORMULARIO N°5: el blanco tras "la empresa" es la razón social', () => {
  const frase = 'Mediante el presente Formulario, la empresa ';
  const linea = `${frase}____________________ certifica que el plazo para entrega es de 15 días.`;
  assert.equal(campoDeBlancoInline(blanco(linea, frase.length, { largo: 20 })), 'razon_social');

  // GUARDARRAÍL — la razón por la que esta regla va AL FINAL de REGLAS_PREVIAS: cualquier frase más
  // específica que también termine en "empresa" tiene que seguir ganando. Si alguna de estas
  // empieza a devolver 'razon_social', la regla nueva se comió a una anterior.
  // "<dato> DE la empresa ___" pide ese dato, NO la razón social. La regla exige una coma antes de
  // "la empresa" justo para no comerse estos casos (la primera versión sí los rompía).
  // Ojo: "el representante legal DE la empresa ___" NO va acá — ese blanco sí es la razón social
  // (se pide a quién representa). Tiene su propio test más abajo.
  for (const prefijo of ['el domicilio de la empresa ', 'el RUT de la empresa ', 'el giro de la empresa ']) {
    const l = `${prefijo}____________________ y más texto`;
    const campo = campoDeBlancoInline(blanco(l, prefijo.length, { largo: 20 }));
    assert.notEqual(campo, 'razon_social', `"${prefijo}" no puede resolver a la razón social`);
  }
});

// Detectado por la AUDITORÍA automática del 18-ago-2026 (scripts/doctor-anexos.mts) sobre
// 1057480-41-LP26: "Yo, …, representante legal de ______" dejaba el blanco vacío. A quien se
// representa es la EMPRESA, no otra persona.
test('AUDITORÍA 1057480-41-LP26: "representante legal de ___" es la razón social', () => {
  const f = 'Yo, Lidia Valenzuela, representante legal de ';
  assert.equal(campoDeBlancoInline(blanco(f + '______________', f.length, { largo: 14 })), 'razon_social');
  const g = 'representante legal de la empresa ';
  assert.equal(campoDeBlancoInline(blanco(g + '______________', g.length, { largo: 14 })), 'razon_social');

  // GUARDARRAÍL: sin el "de" final sigue siendo el NOMBRE de la persona, que es otro dato.
  const h = 'Nombre del representante legal ';
  assert.equal(campoDeBlancoInline(blanco(h + '______________', h.length, { largo: 14 })), 'representante_nombre');
});

// Detectado por la AUDITORÍA del 18-ago-2026 sobre 5251-65-LE26 y 1057480-41-LP26.
test('AUDITORÍA: instrucción que nombra el dato antes del blanco, y "Cédula de Identidad Nacional"', () => {
  // El organismo escribe la instrucción de qué va, y después el blanco.
  const f = 'Llenar con el Nombre o razón social de la empresa participante ';
  assert.equal(campoDeBlancoInline(blanco(f + '______________', f.length, { largo: 14 })), 'razon_social');
  // "Nacional" al FINAL, no en medio ("Cédula de Identidad Nacional" vs "Cédula Nacional de Identidad").
  assert.equal(campoDeEtiquetaInequivoca('Cédula de Identidad Nacional:'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('Cédula Nacional de Identidad'), 'representante_rut');
  // GUARDARRAÍL: "Llenar con ___" a secas no dice qué dato es — sigue pendiente, no se adivina.
  const g = 'Llenar con ';
  assert.equal(campoDeBlancoInline(blanco(g + '______________', g.length, { largo: 14 })), null);
});

// ── Regresión 2724-35-LP26 (19-ago-2026) ─────────────────────────────────────────────────────
// El organismo aclara al final de la etiqueta para QUÉ TIPO de oferente sirve la casilla, porque
// la misma casilla sirve para los dos ("Razón social o nombre persona natural", ANEXO N°1). Eso no
// cambia QUÉ dato se pide, así que la aclaración se saca antes de comparar contra el diccionario:
// sin esto, la etiqueta más básica que existe —la primera fila de toda tabla de identificación—
// no matcheaba ninguna entrada de razon_social y quedaba pendiente.
test('la aclaración de tipo de persona al final de la etiqueta no cambia QUÉ dato se pide', () => {
  assert.equal(normalizarEtiqueta('Razón social o nombre persona natural'), 'razon social o nombre');
  assert.equal(normalizarEtiqueta('RUT persona natural o jurídica'), 'rut');
  assert.equal(normalizarEtiqueta('Nombre representante legal o persona natural según corresponda'), 'nombre representante legal');
  assert.equal(normalizarEtiqueta('Razón social empresa o persona natural según corresponda'), 'razon social empresa');

  // …pero la frase PELADA no es una casilla con aclaración: es el título de un bloque, y sacarle
  // el "persona natural" la dejaría vacía. Se conserva tal cual (lo maneja detectarSecciones).
  assert.equal(normalizarEtiqueta('PERSONA NATURAL'), 'persona natural');
  assert.equal(normalizarEtiqueta('Persona Jurídica'), 'persona juridica');
});

// El marcador escribe el FORMATO de la fecha en vez de la palabra "fecha". Caso real: los siete
// anexos de 2724-35-LP26 cierran con "<Ciudad>, <día/mes/año>" — la ciudad se llenaba y la fecha
// quedaba con el marcador literal a la vista en el documento que se sube al portal.
test('un marcador con el formato de la fecha ("<día/mes/año>") es la fecha de hoy', () => {
  const conMarcador = (texto: string) => campoDeBlancoInline({
    indiceParrafo: 0, indiceRun: 0, posEnTexto: 0, largo: 1,
    contexto: texto, textoMarcador: texto,
  } as CandidatoInline);
  for (const m of ['día/mes/año', 'dia/mes/ano']) {
    assert.equal(conMarcador(m), 'fecha_hoy', `"${m}" debe resolverse como la fecha de hoy`);
  }
  // Si el formato dice cuántos dígitos tiene el año, la fecha va numérica y del MISMO largo
  // (2013-22-LE26: «(Ciudad) DD/MM/AA» dejaba el formato a la vista).
  for (const m of ['dd/mm/aaaa', 'DD-MM-AAAA']) assert.equal(conMarcador(m), 'fecha_hoy_numerica', m);
  for (const m of ['DD/MM/AA', 'dd/mm/aa']) assert.equal(conMarcador(m), 'fecha_hoy_numerica_corta', m);
});

// BUG REAL (2724-35-LP26, ANEXO N°1, bloque "B) DATOS DEL CONTACTO DEL OFERENTE"): el bloque pide
// "Nombre completo / Rut / Cargo" de la persona de contacto. El nombre y el cargo salían de la
// persona, pero el "Rut" pelado salía con el de la EMPRESA — el RUT de un titular distinto al del
// nombre de al lado. El RUT pelado calza con el diccionario de la capa 1 y nunca llegaba a la capa
// que mira el bloque.
test('el RUT pelado sigue al titular del NOMBRE pelado de su mismo bloque (regresión 2724-35-LP26)', () => {
  const candidatos: CandidatoCelda[] = [
    { etiqueta: 'Nombre completo', paraId: 'a', indice: 30 },
    { etiqueta: 'Rut', paraId: 'b', indice: 32 },
    { etiqueta: 'Cargo', paraId: 'c', indice: 34 },
  ];
  const parrafos = [
    ...Array.from({ length: 29 }, (_, i) => ({ indice: i, texto: '', paraId: `p${i}`, vacio: true })),
    { indice: 29, texto: 'B) DATOS DEL CONTACTO DEL OFERENTE PARA EFECTOS DE LA LICITACIÓN', paraId: 'h', vacio: false },
  ] as unknown as Parrafo[];
  const r = resolverDeterminista({ candidatos, blancosInline: [], parrafos, empresa: EMPRESA });

  assert.equal(valorAuto(r.celda, 30), EMPRESA.representante_nombre);
  assert.equal(valorAuto(r.celda, 32), EMPRESA.representante_rut,
    'el RUT del contacto es el de la persona nombrada al lado, no el de la empresa');
});

// La contraparte: en la tabla de identificación más común del país la hermana NO es una etiqueta
// pelada ("Nombre o Razón Social" dice explícitamente que es la empresa), y ahí el RUT sigue
// siendo el de la empresa. Si esto se rompe, se rompe el patrón más frecuente que existe.
test('el RUT de una tabla de identificación con "Nombre o Razón Social" sigue siendo el de la empresa', () => {
  const candidatos: CandidatoCelda[] = [
    { etiqueta: 'Nombre o Razón Social', paraId: 'a', indice: 5 },
    { etiqueta: 'RUT', paraId: 'b', indice: 7 },
  ];
  const parrafos = [
    ...Array.from({ length: 4 }, (_, i) => ({ indice: i, texto: '', paraId: `p${i}`, vacio: true })),
    { indice: 4, texto: 'IDENTIFICACIÓN DEL OFERENTE', paraId: 'h', vacio: false },
  ] as unknown as Parrafo[];
  const r = resolverDeterminista({ candidatos, blancosInline: [], parrafos, empresa: EMPRESA });
  assert.equal(valorAuto(r.celda, 7), EMPRESA.rut);
});

// BUG REAL (611669-17-LE26, ANEXO N°1-A, 27-ago-2026): "N° DE RUT O CÉDULA DE IDENTIDAD" quedaba
// pendiente pese a tener el RUT de la empresa en la ficha — el "N°" del organismo va con un "DE"
// en medio ("N° DE RUT", no "N° RUT") que el patrón del diccionario no aceptaba.
test('diccionario: "N° DE RUT O CÉDULA DE IDENTIDAD" resuelve a RUT (regresión 611669-17-LE26)', () => {
  assert.equal(campoDeEtiquetaInequivoca('N° DE RUT O CÉDULA DE IDENTIDAD'), 'rut');
  assert.equal(campoDeEtiquetaInequivoca('N° de Cédula de Identidad o RUT'), 'rut');
  // Sin el "de" también debe seguir andando — no se rompió el caso que ya funcionaba.
  assert.equal(campoDeEtiquetaInequivoca('N° RUT O CÉDULA DE IDENTIDAD'), 'rut');
});

// BUG REAL (611669-17-LE26, ANEXO N°1-B, 27-ago-2026): fórmula notarial estándar de toda
// declaración jurada chilena — "comparece ___" es el nombre de quien declara, y no tenía regla
// propia en REGLAS_PREVIAS pese a que las casillas hermanas de la misma oración (C.I., domicilio)
// ya resolvían bien.
test('declaración jurada: "comparece ___" es el nombre de quien declara (regresión 611669-17-LE26)', () => {
  const o = 'En Santiago, a 27 días del mes de agosto de 2026, comparece ';
  assert.equal(campoDeBlancoInline(blanco(o + '____________________, de nacionalidad chilena', o.length, { largo: 20 })), 'representante_nombre');
  // Las casillas hermanas de la misma oración, para que el fixture no mienta sobre el caso real.
  const ci = o + 'Lidia Valenzuela Soto, de nacionalidad chilena, C.I. N° ';
  assert.equal(campoDeBlancoInline(blanco(ci + '____________________, con domicilio en ', ci.length, { largo: 10 })), 'representante_rut');
});

// ── Correcciones aprendidas del experto (lápiz de la pantalla) ────────────────────────────────
// HALLAZGO DE LA AUDITORÍA (28-ago-2026): estas correcciones existían solo como texto dentro del
// prompt del respaldo IA, que está APAGADO por defecto — así que ninguna de las 10 correcciones
// guardadas cambió jamás un anexo, mientras la pantalla prometía lo contrario. Ahora llegan al
// motor determinista como pares (etiqueta → campo). Estos tests fijan las tres reglas del
// override: que se aplique, dónde manda, y dónde NO puede tocar.
test('override aprendido: una etiqueta que el diccionario no conoce se llena con el campo corregido', () => {
  const parrafos = [parrafo(0, 'INDIVIDUALIZACIÓN DEL PROVEEDOR'), parrafo(1, 'Denominación mercantil'), parrafo(2, '')];
  const sin = resolverDeterminista({ candidatos: [celda(1, 'Denominación mercantil')], blancosInline: [], parrafos, empresa: EMPRESA });
  assert.equal(valorAuto(sin.celda, 1), null, 'sin la corrección, el diccionario no la conoce');

  const con = resolverDeterminista({
    candidatos: [celda(1, 'Denominación mercantil')], blancosInline: [], parrafos, empresa: EMPRESA,
    overridesAprendidos: [{ etiqueta: 'Denominación mercantil', campo: 'razon_social' }],
  });
  assert.equal(valorAuto(con.celda, 1), 'Comercial Los Robles SpA');
  assert.equal(con.celdaSinResolver.length, 0);
});

test('override aprendido: manda sobre el diccionario, que es justo lo que el experto corrigió', () => {
  const parrafos = [parrafo(0, 'DATOS DEL CONTACTO'), parrafo(1, 'Nombre o Razón Social'), parrafo(2, '')];
  const c = [celda(1, 'Nombre o Razón Social')];
  const normal = resolverDeterminista({ candidatos: c, blancosInline: [], parrafos, empresa: EMPRESA });
  assert.equal(valorAuto(normal.celda, 1), 'Comercial Los Robles SpA', 'el diccionario dice razón social');

  const corregido = resolverDeterminista({
    candidatos: c, blancosInline: [], parrafos, empresa: EMPRESA,
    overridesAprendidos: [{ etiqueta: 'nombre o razon social', campo: 'representante_nombre' }],
  });
  assert.equal(valorAuto(corregido.celda, 1), 'Lidia Valenzuela Soto', 'la corrección del experto pesa más');
});

test('override aprendido: NUNCA rellena dentro del bloque de un tercero', () => {
  // El bloque de quien CERTIFICA no se llena con datos nuestros bajo ninguna capa — que la
  // corrección se haya aprendido por el TEXTO de la etiqueta no le da permiso de entrar acá.
  const parrafos = [
    parrafo(0, 'CERTIFICA LA INSTITUCIÓN CONTRATANTE'),
    parrafo(1, 'Nombre'), parrafo(2, ''), parrafo(3, 'Cargo'), parrafo(4, ''), parrafo(5, 'Institución'), parrafo(6, ''),
  ];
  const r = resolverDeterminista({
    candidatos: [celda(1, 'Nombre'), celda(3, 'Cargo'), celda(5, 'Institución')],
    blancosInline: [], parrafos, empresa: EMPRESA,
    overridesAprendidos: [{ etiqueta: 'Nombre', campo: 'representante_nombre' }],
  });
  assert.equal(valorAuto(r.celda, 1), null);
});

test('override aprendido: un campo que ya no existe en la ficha se ignora, no revienta', () => {
  const parrafos = [parrafo(0, 'Campo raro'), parrafo(1, '')];
  const r = resolverDeterminista({
    candidatos: [celda(0, 'Campo raro')], blancosInline: [], parrafos, empresa: EMPRESA,
    overridesAprendidos: [{ etiqueta: 'Campo raro', campo: 'columna_que_ya_no_existe' }],
  });
  assert.equal(valorAuto(r.celda, 0), null);
  assert.equal(r.celdaSinResolver.length, 1);
});

test('override aprendido: también aplica a un marcador inline', () => {
  const o = 'Yo, ';
  const b = blanco(o + '<<DENOMINACIÓN MERCANTIL>>, declaro', o.length, { largo: 26, textoMarcador: 'DENOMINACIÓN MERCANTIL' });
  const r = resolverDeterminista({
    candidatos: [], blancosInline: [b], parrafos: [parrafo(1, b.parrafoCompleto!)], empresa: EMPRESA,
    overridesAprendidos: [{ etiqueta: 'DENOMINACIÓN MERCANTIL', campo: 'razon_social' }],
  });
  assert.equal(valorAuto(r.inline, '1:4'), 'Comercial Los Robles SpA');
});

// ── Hallazgos medidos por el auditor sobre 700 documentos reales (28-ago-2026) ────────────────
// BUG REAL, 11 licitaciones: la regla que limpia el remate "persona natural/jurídica" de una
// etiqueta ("Razón social o nombre persona natural" → "razon social") se comía la etiqueta ENTERA
// cuando esa clasificación ES el dato pedido. "TIPO DE PERSONA JURÍDICA" quedaba en "tipo", que no
// calza con nada — y la entrada del diccionario para `tipo_persona_juridica` era código muerto:
// no existía ninguna etiqueta capaz de llegar hasta ella.
test('normalizarEtiqueta: no se come la etiqueta cuando el "tipo de persona" ES el dato pedido', () => {
  assert.equal(normalizarEtiqueta('TIPO DE PERSONA JURÍDICA'), 'tipo de persona juridica');
  assert.equal(campoDeEtiquetaInequivoca('TIPO DE PERSONA JURÍDICA'), 'tipo_persona_juridica');
  assert.equal(campoDeEtiquetaInequivoca('Naturaleza jurídica'), 'tipo_persona_juridica');
  // Y el caso que motivó la limpieza sigue funcionando igual: ahí el remate SÍ es una aclaración.
  assert.equal(normalizarEtiqueta('Razón social o nombre persona natural'), 'razon social o nombre');
  assert.equal(campoDeEtiquetaInequivoca('RUT persona natural o jurídica'), 'rut');
});

// Medido en 20 licitaciones de organismos distintos: la fórmula con la que el representante legal
// nombra a su empresa en una declaración jurada, siempre en blanco.
test('diccionario: "Mi representada" es la razón social, nunca una persona', () => {
  assert.equal(campoDeEtiquetaInequivoca('Mi representada'), 'razon_social');
  assert.equal(campoDeEtiquetaInequivoca('La empresa que represento'), 'razon_social');
  // Lo que importa es que NO se confunda con la persona: en una declaración jurada, poner ahí el
  // nombre del representante en vez de la razón social cambia quién declara.
  assert.notEqual(campoDeEtiquetaInequivoca('Mi representada'), 'representante_nombre');
});

test('inline: "Mi representada ___" es la razón social (medido en 20 licitaciones)', () => {
  const o = 'Mi representada ';
  assert.equal(campoDeBlancoInline(blanco(o + '_______________, declara bajo juramento', o.length, { largo: 15 })), 'razon_social');
  const o2 = 'Declaro que mi representada, ';
  assert.equal(campoDeBlancoInline(blanco(o2 + '_______________, no ha sido condenada', o2.length, { largo: 15 })), 'razon_social');
});

// ── Nacionalidad: política fija de la empresa (28-ago-2026) ───────────────────────────────────
// Medida por el auditor en 21 licitaciones (celda) + 10 (inline): es de las casillas más
// repetidas de las declaraciones juradas chilenas y no había ningún campo que la respondiera.
test('nacionalidad: la casilla se llena sola, en celda y en la fórmula notarial inline', () => {
  const empresa = { ...EMPRESA, nacionalidad: 'Chilena' } as EmpresaCampos;
  assert.equal(campoDeEtiquetaInequivoca('NACIONALIDAD'), 'nacionalidad');
  assert.equal(campoDeEtiquetaInequivoca('Nacionalidad del representante legal'), 'nacionalidad');

  const parrafos = [parrafo(0, 'ANTECEDENTES DEL OFERENTE'), parrafo(1, 'NACIONALIDAD'), parrafo(2, '')];
  const r = resolverDeterminista({ candidatos: [celda(1, 'NACIONALIDAD')], blancosInline: [], parrafos, empresa });
  assert.equal(valorAuto(r.celda, 1), 'Chilena');

  const o = 'comparece Lidia Valenzuela Soto, de nacionalidad ';
  assert.equal(campoDeBlancoInline(blanco(o + '__________, cédula de identidad N°', o.length, { largo: 10 })), 'nacionalidad');
});

test('nacionalidad: sin dato en la ficha, la casilla queda pendiente — no se inventa', () => {
  // El valor lo pone conCamposDerivados (política fija). Este motor nunca inventa: si por lo que
  // sea llega una ficha sin el campo, la casilla se muestra vacía para llenarla a mano.
  const parrafos = [parrafo(0, 'NACIONALIDAD'), parrafo(1, '')];
  const r = resolverDeterminista({ candidatos: [celda(0, 'NACIONALIDAD')], blancosInline: [], parrafos, empresa: EMPRESA });
  assert.equal(valorAuto(r.celda, 0), null);
});

// ── "Falta el dato en la ficha" ≠ "no reconozco la etiqueta" (28-ago-2026) ────────────────────
// CAUSA RAÍZ de "no me llena los campos": `anotar` devolvía el MISMO `false` en los dos casos, así
// que una casilla cuyo campo el motor conocía perfectamente terminaba rotulada "la etiqueta no
// corresponde a ningún dato de la ficha" — lo contrario de lo que pasaba. El hueco se descubría al
// abrir el .docx ya generado y había que rehacer el anexo.
test('falta en ficha: la casilla queda pendiente con el motivo ACCIONABLE, no como etiqueta desconocida', () => {
  const sinNotaria = { ...EMPRESA, notaria: null } as EmpresaCampos;
  const parrafos = [parrafo(0, 'ANTECEDENTES LEGALES'), parrafo(1, 'Notaría'), parrafo(2, '')];
  const r = resolverDeterminista({ candidatos: [celda(1, 'Notaría')], blancosInline: [], parrafos, empresa: sinNotaria });

  const res = r.celda.get(1);
  assert.equal(res?.tipo, 'pendiente');
  assert.match(res?.tipo === 'pendiente' ? res.motivo : '', /Falta "Notaría" en la ficha de la empresa/);
  // Y NO cae al cajón de "no la entendí": el motor sabe exactamente qué dato pide.
  assert.equal(r.celdaSinResolver.length, 0);
});

test('falta en ficha: se listan los campos a completar, sin repetir, con nombre legible', () => {
  const pelada = { ...EMPRESA, notaria: null, banco_nombre: null } as EmpresaCampos;
  const parrafos = [
    parrafo(0, 'Notaría'), parrafo(1, ''), parrafo(2, 'Banco'), parrafo(3, ''),
    parrafo(4, 'Notaria en que se otorgó'), parrafo(5, ''),
  ];
  const r = resolverDeterminista({
    candidatos: [celda(0, 'Notaría'), celda(2, 'Banco'), celda(4, 'Notaría')],
    blancosInline: [], parrafos, empresa: pelada,
  });
  const nombres = r.faltantesFicha.map(f => f.nombre).sort();
  assert.deepEqual(nombres, ['Banco', 'Notaría'], 'un campo aparece UNA vez aunque lo pidan dos casillas');
});

test('falta en ficha: con la ficha completa no se avisa nada', () => {
  const parrafos = [parrafo(0, 'Razón social'), parrafo(1, '')];
  const r = resolverDeterminista({ candidatos: [celda(0, 'Razón social')], blancosInline: [], parrafos, empresa: EMPRESA });
  assert.equal(r.faltantesFicha.length, 0);
  assert.equal(valorAuto(r.celda, 0), 'Comercial Los Robles SpA');
});

test('falta en ficha: un dato de la LICITACIÓN no manda a llenar la ficha (viene de Mercado Público)', () => {
  // Los `licitacion_*` no existen en la pantalla de Empresas: los trae la API de MP en cada
  // análisis. Si faltan, la causa es que MP no respondió y lo que corresponde es reintentar —
  // decir "complétalo en Empresas" mandaría a buscar un campo que no está en ningún formulario.
  const sinLicitacion = { ...EMPRESA, licitacion_codigo: null } as EmpresaCampos;
  const parrafos = [parrafo(0, 'ID Licitación Pública'), parrafo(1, '')];
  const r = resolverDeterminista({ candidatos: [celda(0, 'ID Licitación Pública')], blancosInline: [], parrafos, empresa: sinLicitacion });

  const res = r.celda.get(0);
  assert.match(res?.tipo === 'pendiente' ? res.motivo : '', /Mercado Público/);
  assert.equal(r.faltantesFicha[0]?.origen, 'licitacion');
});

// ════ Brechas del diccionario medidas por el auditor de generalización (31-ago-2026) ════
// Sobre 502 formularios reales de 82 licitaciones. Cada una se repetía en 3+ licitaciones de
// organismos DISTINTOS: son formas de rotular, no rarezas de un pliego.

test('diccionario: "N° teléfono" (el N° pegado, sin "de") es el teléfono', () => {
  // Misma construcción que "N° DE RUT" vs "N° RUT": el organismo antepone el N° al nombre del dato.
  assert.equal(campoDeEtiquetaInequivoca('N° teléfono'), 'telefono1');
  assert.equal(campoDeEtiquetaInequivoca('Nº Teléfono'), 'telefono1');
});

test('diccionario: "Fecha de constitución" es la fecha de escritura, no el párrafo de la sociedad', () => {
  // `fecha_sociedad` en la ficha es el texto descriptivo completo (fecha + tipo + notaría) y
  // desbordaría una casilla de fecha; `fecha_escritura` es la fecha sola.
  assert.equal(campoDeEtiquetaInequivoca('Fecha de constitución'), 'fecha_escritura');
  assert.equal(campoDeEtiquetaInequivoca('Fecha de constitución de la sociedad'), 'fecha_escritura');
});

test('diccionario: "Nombre Contacto" es el representante legal, pero "Contacto" a secas NO', () => {
  // Regla documentada del usuario: oferente, representante legal y contacto son la misma persona.
  // "Contacto" pelado queda fuera a propósito: no dice si pide nombre, teléfono o correo.
  assert.equal(campoDeEtiquetaInequivoca('Nombre Contacto'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Persona de contacto'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Contacto'), null);
});

test('diccionario: "DPTO./OF" es la oficina del domicilio', () => {
  assert.equal(campoDeEtiquetaInequivoca('DPTO./OF:'), 'direccion_oficina');
  assert.equal(campoDeEtiquetaInequivoca('Oficina'), 'direccion_oficina');
});

test('diccionario: "RUT Socio" es el RUT del representante legal (socio único)', () => {
  // No se inventa un campo `socio_rut`: por política de la empresa el socio único ES el
  // representante legal, así que es literalmente el mismo dato (igual que socio_nombre).
  assert.equal(campoDeEtiquetaInequivoca('Rut Socio'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('RUT del Socio'), 'representante_rut');
});

test('diccionario: "% de Participación en la Sociedad" es la participación del socio', () => {
  assert.equal(campoDeEtiquetaInequivoca('% de Participación en la Sociedad'), 'socio_participacion');
  assert.equal(campoDeEtiquetaInequivoca('Porcentaje de participación en la sociedad'), 'socio_participacion');
});

// ── Grilla NUMERADA de socios: SOLO la fila 1 ──────────────────────────────────────────────────
// El riesgo real que ataja esta regla: sin ella, agregar "Rut Socio" al diccionario escribía el
// MISMO RUT del representante en las 12 filas de la grilla — un registro societario inventado
// dentro de una declaración jurada. El guardarraíl `soloManual` de anexos-detectar.ts no cubre este
// caso porque solo aplica a filas SIN texto propio, y acá la fila trae su número.
test('grilla de socios: la fila 1 no se bloquea y las demás sí', () => {
  for (const fila of ['1 — Rut Socio', '1 — Nombre Socio', '1 — % de Participación en la Sociedad']) {
    assert.equal(esFilaDeSocioPosterior(fila), false, `${fila} es el socio único: sí se llena`);
  }
  for (const fila of ['2 — Rut Socio', '3 — Nombre Socio', '12 — % de Participación en la Sociedad']) {
    assert.equal(esFilaDeSocioPosterior(fila), true, `${fila} debe quedar pendiente: no hay más socios que declarar`);
  }
});

test('grilla numerada: el bloqueo es SOLO de columnas de socio, no de cualquier grilla', () => {
  // Una grilla de integrantes de UTP, de productos o de asistentes ya la cubren otros guardarraíles
  // (soloManual, bloque de tercero): este bloqueo acotado no debe pisarlos ni ampliarse solo.
  assert.equal(esFilaDeSocioPosterior('2 — RUT Integrante UTP'), false);
  assert.equal(esFilaDeSocioPosterior('2 — Cédula de identidad'), false);
  assert.equal(esFilaDeSocioPosterior('2 — Producto'), false);
  assert.equal(esFilaDeSocioPosterior('Rut Socio'), false, 'sin número de fila no es una grilla');
});

test('grilla de socios: end-to-end, 3 filas y solo la primera sale con dato', () => {
  const parrafos = [parrafo(0, '1'), parrafo(1, ''), parrafo(2, '2'), parrafo(3, ''), parrafo(4, '3'), parrafo(5, '')];
  const r = resolverDeterminista({
    candidatos: [celda(1, '1 — Rut Socio'), celda(3, '2 — Rut Socio'), celda(5, '3 — Rut Socio')],
    blancosInline: [], parrafos, empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 1), '6.736.698-0');
  assert.equal(valorAuto(r.celda, 3), null);
  assert.equal(valorAuto(r.celda, 5), null);
});

// ════ La FECHA DE FIRMA en todas sus formas (muestreo de 1.500 documentos, 31-ago-2026) ════
// Pedido explícito del usuario: "la fecha está en distintas formas siempre". Medido: las cuatro
// formas de abajo suman más de 60 licitaciones de organismos distintos y NINGUNA se resolvía.
// El blanco se marca con "|" y se parte el párrafo ahí — igual que hace campoDeBlancoInline.
const enFormula = (plantilla: string) => {
  const pos = plantilla.indexOf('|');
  return campoDeFechaEnFormula(plantilla.slice(0, pos), plantilla.slice(pos + 1));
};

test('fecha de firma: "En <Ciudad>, a ___ de ___ de ___" — las tres piezas', () => {
  assert.equal(enFormula('En Concepción, a | de agosto de 2026'), 'fecha_hoy_dia');
  assert.equal(enFormula('En Concepción, a 12 de | de 2026'), 'fecha_hoy_mes_palabra');
  assert.equal(enFormula('En Concepción, a 12 de agosto de |'), 'fecha_hoy_anio');
});

test('fecha de firma: la ciudad viene IMPRESA por el organismo ("Santiago, ___ de ___ de ___")', () => {
  assert.equal(enFormula('Santiago, | de agosto de 2026'), 'fecha_hoy_dia');
  assert.equal(enFormula('Santiago, 12 de | de 2026'), 'fecha_hoy_mes_palabra');
  assert.equal(enFormula('Santiago, 12 de agosto de |'), 'fecha_hoy_anio');
});

test('fecha de firma: "del 20___" dentro de una oración larga — el año ya trae el "20" impreso', () => {
  // BUG REAL (1042-9-LE26, F4 "Declaración Jurada Simple"): "Yo... a 01 de septiembre del 20___,
  // don/doña..., viene en declarar...". Como es UNA SOLA oración larga (no una línea de fecha
  // aislada), detectarTripletesFecha la descarta por su tope de longitud — cae acá. Antes de esto,
  // RE_ANTES_ANIO (el "20" le es opcional) igual matcheaba y escribía el año completo DESPUÉS del
  // "20" ya impreso — "del 20 2026" en vez de "del 2026".
  assert.equal(enFormula('En Concepción de Chile, a 01 de septiembre del 20|'), 'fecha_hoy_anio_corto');
  // Sin el "20" impreso, sigue siendo el año completo de siempre.
  assert.equal(enFormula('En Concepción de Chile, a 01 de septiembre del |'), 'fecha_hoy_anio');
});

test('fecha de firma: "En <ciudad>, <día>, de<mes>de <año>" — piezas separadas por COMA, no espacio', () => {
  // BUG REAL (1042-9-LE26, Anexo Impacto Ambiental): "En ____, ____, de____de 2026, don (doña)..."
  // — a diferencia de "a <día> de <mes>" (espacio), acá cada pieza va separada por coma y no hay
  // "a" antes del día. Las tres reglas (día/mes) exigían que el nexo "de" viniera pegado sin coma
  // de por medio, así que las tres casillas quedaban pendientes.
  assert.equal(enFormula('En Concepción, | , de septiembre de 2026'), 'fecha_hoy_dia');
  assert.equal(enFormula('En Concepción, 01 , de | de 2026'), 'fecha_hoy_mes_palabra');
});

test('fecha de firma: variante "a ___ días del mes de ___"', () => {
  assert.equal(enFormula('En Temuco, a | días del mes de agosto de 2026'), 'fecha_hoy_dia');
  assert.equal(enFormula('En Temuco, a 12 días del mes de | de 2026'), 'fecha_hoy_mes_palabra');
});

test('fecha de firma: forma con BARRAS pide el mes en NÚMERO, no en palabra', () => {
  // "Fecha: __ / __ / __" son tres casillas y el mes va como "08", no como "agosto". Antes de esto
  // la primera casilla resolvía por la etiqueta "Fecha:" y recibía la fecha COMPLETA.
  assert.equal(enFormula('Fecha: | / __ / __'), 'fecha_hoy_dia');
  assert.equal(enFormula('Fecha: 12 / | / __'), 'fecha_hoy_mes');
  assert.equal(enFormula('Fecha: 12 / 08 / |'), 'fecha_hoy_anio');
});

test('fecha de firma: el blanco todavía sin llenar tampoco confunde mes con año', () => {
  // En un documento en blanco el día y el mes son rayas, no números — el desambiguador no puede
  // depender de que ya haya cifras escritas.
  assert.equal(enFormula('En Concepción, a ____ de | de 2026'), 'fecha_hoy_mes_palabra');
  assert.equal(enFormula('En Concepción, a ____ de ______ de |'), 'fecha_hoy_anio');
});

// BUG REAL (ejemplo real del usuario, FORMATO Nº1-B): "LA SERENA, _____________________________"
// — al revés que RE_LOCALIDAD_FIRMA (ahí el blanco es la ciudad y la fecha va escrita después): acá
// la ciudad YA viene impresa como texto fijo y la fecha COMPLETA es lo único que falta, en un solo
// blanco, sin ninguna pieza suelta detrás.
test('fecha de firma: "<Ciudad ya impresa>, ___" con nada después es la fecha completa', () => {
  assert.equal(enFormula('LA SERENA, |'), 'fecha_hoy');
  assert.equal(enFormula('Concepción, |'), 'fecha_hoy');
  // Control: una etiqueta corta terminada en coma no es una ciudad — sin la coma+nada-después no
  // se activa esto y sigue devolviendo null (queda para las reglas de más abajo, no a esta).
  assert.equal(enFormula('Nombre del Representante Legal, |'), null);
  // Control: si después del blanco SIGUE habiendo texto (no es el cierre del párrafo), tampoco es
  // este caso — podría ser cualquier otra cosa, no una fecha suelta.
  assert.equal(enFormula('Los Vilos, | comparece don Fulano'), null);
});

test('fecha de firma: NO se activa donde la fecha es de otro (guardarraíl)', () => {
  // "Ordinario N° 123 DE FECHA ___" es la fecha de un oficio del ORGANISMO (8 licitaciones):
  // escribir ahí la fecha de hoy sería un dato falso dentro de una declaración jurada.
  assert.equal(campoDeBlancoInline(blanco('Ordinario N° 123 de fecha ________', 26)), null);
  // "…de la empresa Los Robles, a ___" tiene la misma forma que la fórmula de fecha, pero lo que
  // sigue no es un mes: por eso la regla mira SIEMPRE lo que viene después del blanco.
  assert.equal(enFormula('en representación de la empresa Los Robles, a | firmar'), null);
  assert.equal(enFormula('las bases de la licitación de |'), null);
});

test('inline: "FECHA ______" sin dos puntos (33 licitaciones, la forma más repetida)', () => {
  assert.equal(campoDeBlancoInline(blanco('Fecha ________', 6)), 'fecha_hoy');
});

test('inline: "Don (ña) ______" — el paréntesis de género no debe apagar la regla', () => {
  assert.equal(campoDeBlancoInline(blanco('a don (ña) ________', 11)), 'representante_nombre');
  assert.equal(campoDeBlancoInline(blanco('a don ________', 6)), 'representante_nombre');
});

test('inline: "consta en escritura pública de fecha ___" es la constitución, no hoy', () => {
  assert.equal(campoDeBlancoInline(blanco('consta en escritura pública de fecha ________', 37)), 'fecha_escritura');
});

test('fecha de firma: el guardarraíl del triplete NO debe tirar lo que la fórmula ya verificó', () => {
  // Regresión real de esta misma tanda: las reglas de fecha resolvían bien el campo y `anotar` lo
  // descartaba igual (SOLO_TRIPLETE), así que la mejora medida se quedó en +0,4% hasta abrir la
  // excepción. La fórmula SÍ prueba el contexto completo (antes y después), a diferencia de una
  // celda suelta rotulada "día", que sigue bloqueada.
  const r = resolverDeterminista({
    // El helper `blanco` usa largo 5, así que las rayas miden 5: el texto que sigue al blanco es
    // parte de lo que la regla evalúa, y una raya de otro largo desalinea el `despues`.
    candidatos: [], parrafos: [parrafo(0, 'En Concepción, a ____ de _____ de 2026')],
    blancosInline: [blanco('En Concepción, a ____ de _____ de 2026', 17), blanco('En Concepción, a ____ de _____ de 2026', 25)],
    empresa: EMPRESA,
  });
  // Se mira el CAMPO de la resolución, no el valor: cuando SOLO_TRIPLETE bloqueaba, `anotar`
  // devolvía 'no' y no se guardaba NADA en el mapa. Que la entrada exista con su campo es
  // exactamente la prueba de que ya no se descarta. (El valor sale vacío porque la EMPRESA de este
  // archivo es una fixture literal, sin pasar por conCamposDerivados — eso lo cubren sus tests.)
  const campos = [...r.inline.values()].map(v => (v as { campo?: string }).campo);
  assert.ok(campos.includes('fecha_hoy_dia'), `el día de la fórmula llega a la resolución (campos: ${campos})`);
  assert.ok(campos.includes('fecha_hoy_mes_palabra'), `el mes de la fórmula llega a la resolución (campos: ${campos})`);
});

test('fecha de firma: "del 20___" llega a la resolución con el campo CORTO, no el año completo', () => {
  const texto = 'En Concepción de Chile, a 01 de septiembre del 20_____';
  const r = resolverDeterminista({
    candidatos: [], parrafos: [parrafo(0, texto)],
    blancosInline: [blanco(texto, texto.indexOf('_____'))],
    empresa: EMPRESA,
  });
  const campos = [...r.inline.values()].map(v => (v as { campo?: string }).campo);
  assert.ok(campos.includes('fecha_hoy_anio_corto'), `el año corto de la fórmula llega a la resolución (campos: ${campos})`);
  assert.ok(!campos.includes('fecha_hoy_anio'), `no debe colarse el año completo cuando el "20" ya está impreso (campos: ${campos})`);
});

test('fecha de firma: una CELDA suelta rotulada "día" sigue bloqueada', () => {
  // La excepción es solo para la fórmula en prosa: un número huérfano en una celda sin contexto
  // sigue siendo peor que dejarla pendiente.
  const r = resolverDeterminista({
    candidatos: [celda(1, 'Día')], blancosInline: [],
    parrafos: [parrafo(0, 'Día'), parrafo(1, '')], empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 1), null);
});

// ════ El CÓDIGO de la licitación partido en tres (2495-17-B226, FORMULARIO ADMI-1) ════
const enCodigo = (plantilla: string) => {
  const pos = plantilla.indexOf('|');
  return campoDeCodigoEnPartes(plantilla.slice(0, pos), plantilla.slice(pos + 1));
};

test('código en partes: "ID N°___-___-___" son tres tramos, uno por blanco', () => {
  assert.equal(enCodigo('de la licitación pública ID N°|………….-………..-…………….,'), 'licitacion_codigo_p1');
  assert.equal(enCodigo('de la licitación pública ID N°………….-|………..-…………….,'), 'licitacion_codigo_p2');
  assert.equal(enCodigo('de la licitación pública ID N°………….-………..-|…………….,'), 'licitacion_codigo_p3');
});

test('código en partes: un "ID N° ___" de UNA casilla no se parte', () => {
  // Sin guion impreso alrededor el código entra entero: lo resuelve el diccionario con
  // `licitacion_codigo`, y partirlo dejaría solo "2495" en una casilla que espera todo.
  assert.equal(enCodigo('ID de la licitación: |'), null);
  assert.equal(enCodigo('Código licitación |'), null);
});

test('código en partes: no se activa lejos del rótulo ni con texto en medio', () => {
  // Entre el rótulo "ID" y el blanco solo puede haber huecos, guiones y espacios: cualquier
  // palabra en medio significa que ese guion es de otra cosa.
  assert.equal(enCodigo('el ID del proyecto se llama Plan-Verde |'), null);
  assert.equal(enCodigo('plazo de entrega de 10-15 días |'), null);
});

test('inline: "Representar a: ___" es la empresa que se representa', () => {
  // 2495-17-B226, FORMULARIO ADMI-3: "DECLARO: 1.-Representar a: ______". Misma familia que
  // "en representación de" y "mi representada", que ya estaban.
  assert.equal(campoDeBlancoInline(blanco('1.-Representar a: .....', 18)), 'razon_social');
});

// ════ 2495-17-B226 — bugs encontrados revisando el documento generado con el usuario ════

test('bloque: un ENCABEZADO de sección corta el bloque (el RUT del oferente no es el del representante)', () => {
  // BUG REAL reportado por el usuario: en "1.DATOS DEL PROPONENTE" salía el RUT del representante.
  // Entre la última casilla del oferente y la primera del representante hay 4 párrafos, y el corte
  // por distancia es `> 4`: las dos secciones caían en un mismo bloque, y la capa 1b veía como
  // hermana el "Nombre" pelado del REPRESENTANTE. Lo que separa dos secciones es su encabezado.
  const parrafos = [
    parrafo(0, '1.DATOS DEL PROPONENTE'), parrafo(1, 'Nombre o Razón Social'), parrafo(2, ''),
    parrafo(3, 'RUT'), parrafo(4, ''),
    parrafo(5, '2.REPRESENTANTE LEGAL O APODERADO (EN CASO DE SER EL OFERENTE PERSONA JURÍDICA O UTP).'),
    parrafo(6, 'Nombre'), parrafo(7, ''), parrafo(8, 'RUT'), parrafo(9, ''),
  ];
  const r = resolverDeterminista({
    candidatos: [celda(2, 'Nombre o Razón Social'), celda(4, 'RUT'), celda(7, 'Nombre'), celda(9, 'RUT')],
    blancosInline: [], parrafos, empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 2), 'Comercial Los Robles SpA');
  assert.equal(valorAuto(r.celda, 4), '76.902.659-2', 'el RUT de la SECCIÓN 1 es el de la EMPRESA');
  assert.equal(valorAuto(r.celda, 7), 'Lidia Valenzuela Soto');
  assert.equal(valorAuto(r.celda, 9), '6.736.698-0', 'el RUT de la SECCIÓN 2 es el del REPRESENTANTE');
});

test('bloque: una ETIQUETA en mayúsculas NO corta el bloque (si no, la capa 2 se apaga entera)', () => {
  // Muchos pliegos escriben las etiquetas de campo en mayúsculas. Cortar en cada una dejaría a
  // cada casilla en su propio bloque y la desambiguación por bloque dejaría de existir.
  const parrafos = [
    parrafo(0, 'REPRESENTANTE LEGAL'), parrafo(1, 'NOMBRE'), parrafo(2, ''), parrafo(3, 'RUT'), parrafo(4, ''),
  ];
  const r = resolverDeterminista({
    candidatos: [celda(2, 'NOMBRE'), celda(4, 'RUT')], blancosInline: [], parrafos, empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 2), 'Lidia Valenzuela Soto');
  assert.equal(valorAuto(r.celda, 4), '6.736.698-0', 'el bloque siguió entero y el RUT es de la persona');
});

test('domicilio: "Nº" pelado solo es el número de la calle DENTRO de un bloque de dirección', () => {
  // BUG REAL: la tabla de socios tiene una columna "Nº" que numera las filas, y la casilla salía
  // con "492 Of.78" — el número de la calle de la empresa metido en un registro societario.
  const enSocios = resolverDeterminista({
    candidatos: [celda(2, 'Total % — Nº')], blancosInline: [],
    parrafos: [parrafo(0, 'Declaro que los siguientes son los socios vigentes'), parrafo(1, 'Total %'), parrafo(2, '')],
    empresa: { ...EMPRESA, direccion: 'Av. Alemania N°0671, Temuco', direccion_numero: '0671' } as EmpresaCampos,
  });
  assert.equal(valorAuto(enSocios.celda, 2), null);

  // Y en un bloque que SÍ es una dirección, sigue funcionando como siempre.
  const enDireccion = resolverDeterminista({
    candidatos: [celda(2, 'Calle'), celda(4, 'N°')], blancosInline: [],
    parrafos: [parrafo(0, 'Domicilio'), parrafo(1, 'Calle'), parrafo(2, ''), parrafo(3, 'N°'), parrafo(4, '')],
    // `direccion_numero` se pasa explícito: la EMPRESA de este archivo es una fixture literal y no
    // pasa por conCamposDerivados, que es quien normalmente lo deriva de `direccion`.
    empresa: { ...EMPRESA, direccion: 'Av. Alemania N°0671, Temuco', direccion_numero: '0671' } as EmpresaCampos,
  });
  assert.equal(valorAuto(enDireccion.celda, 4), '0671');
});

test('clasificar: una columna SI/NO es una casilla para MARCAR, no un encabezado invisible', () => {
  // BUG REAL (1954-1-LE26, ANEXO N°5): un checklist de 6 antecedentes con dos casillas SI/NO cada
  // uno daba 12 casillas detectadas y CERO mostradas en pantalla — el anexo se habría subido con el
  // checklist entero en blanco, sin un solo aviso.
  // "Cumple"/"No cumple" NO entran acá: los atrapa antes RE_ESPECIFICO como dato técnico de la
  // oferta, que es una categoría que la pantalla SÍ muestra. Lo que se corrige es solo el SI/NO.
  for (const e of ['Escritura Pública de Constitución — SI', 'RUT de la persona jurídica — NO']) {
    assert.equal(clasificarPendiente(e).categoria, 'decision_del_usuario', e);
  }
  // Anclado a los dos extremos: "SI CORRESPONDE" es una acotación, no una casilla para marcar.
  assert.notEqual(clasificarPendiente('Nombre (si corresponde)').categoria, 'decision_del_usuario');
});

test('contraparte técnica: con o sin "DEL OFERENTE" se llena; administrador del contrato no', () => {
  // Instrucción del usuario (31-ago-2026, sobre 2928-17-LE26 FORMULARIO N°1A) y su extensión el
  // mismo día a la forma a secas: "coordinador"/"contraparte técnica" siempre se llenan con los
  // datos del oferente. Lo que sigue en blanco son los roles que designa el ORGANISMO para
  // ejecutar el contrato (ver RE_BLOQUE_DESIGNADO_POR_NOSOTROS).
  assert.equal(esBloqueDesignadoPorNosotros('ANTECEDENTES CONTRAPARTE TÉCNICA DEL OFERENTE'), false);
  assert.equal(esBloqueDesignadoPorNosotros('Contraparte técnica del proponente'), false);
  assert.equal(esBloqueDesignadoPorNosotros('CONTRAPARTE TÉCNICA'), false);
  assert.equal(esBloqueDesignadoPorNosotros('COORDINADOR TÉCNICO'), false);
  assert.equal(esBloqueDesignadoPorNosotros('Administrador del contrato'), true);
});

test('contraparte técnica DEL OFERENTE: se llena con el representante y los datos de la empresa', () => {
  const parrafos = [
    parrafo(0, 'ANTECEDENTES CONTRAPARTE TÉCNICA DEL OFERENTE'),
    parrafo(1, 'Nombre completo'), parrafo(2, ''),
    parrafo(3, 'Teléfono de contacto'), parrafo(4, ''),
    parrafo(5, 'Correo electrónico'), parrafo(6, ''),
  ];
  const r = resolverDeterminista({
    candidatos: [celda(2, 'Nombre completo'), celda(4, 'Teléfono de contacto'), celda(6, 'Correo electrónico')],
    blancosInline: [], parrafos, empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 2), 'Lidia Valenzuela Soto');
  assert.equal(valorAuto(r.celda, 4), '+56 45 2 123456');
  assert.equal(valorAuto(r.celda, 6), 'contacto@losrobles.cl');
});

// BUG REAL (1-sep-2026, ANEXO 1 de Cholchol, reportado con captura): la fila "NOMBRE REP. LEGAL"
// quedaba vacía mientras la de al lado ("RUN") sí traía el RUT del representante. La abreviatura
// "REP. LEGAL" es de las más comunes del país y no estaba en ningún patrón.
test('campoDeEtiquetaInequivoca: "NOMBRE REP. LEGAL" es el representante legal', () => {
  assert.equal(campoDeEtiquetaInequivoca('NOMBRE REP. LEGAL'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Nombre Rep Legal'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('NOMBRE DEL REP. LEGAL'), 'representante_nombre');
  // Control: "rep" sin "legal" es ambigua (repertorio, representación) — no se adivina.
  assert.equal(campoDeEtiquetaInequivoca('NOMBRE REP.'), null);
});

// PIE DE FIRMA ROTULADO (1-sep-2026, ANEXO N°2 de Cholchol, reportado con captura): la tabla de
// cierre trae dos columnas, cada una con una raya y, DEBAJO, de quien es —"NOMBRE EMPRESA" y
// "FIRMA REPRESENTANTE LEGAL"—. La de firma se detectaba (es una linea de firma); la de la empresa
// quedaba vacia siempre: el blanco no tiene NADA a su izquierda, asi que se descartaba de entrada.
test('inline: la raya con el rotulo DEBAJO ("NOMBRE EMPRESA") se resuelve por el rotulo', () => {
  const base = { indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 20, contexto: '' };
  const raya = '____________________';

  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: raya, posEnParrafo: 0, rotuloDebajo: 'NOMBRE EMPRESA',
  } as CandidatoInline), 'razon_social');

  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: raya, posEnParrafo: 0, rotuloDebajo: 'NOMBRE REPRESENTANTE LEGAL',
  } as CandidatoInline), 'representante_nombre');

  // Control 1: sin rotulo abajo sigue sin resolverse — una raya sola no dice nada.
  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: raya, posEnParrafo: 0,
  } as CandidatoInline), null);

  // Control 2: un rotulo que NO esta en el diccionario cerrado queda pendiente, no se adivina.
  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: raya, posEnParrafo: 0, rotuloDebajo: 'V°B° DEL INSPECTOR TECNICO',
  } as CandidatoInline), null);
});

// ROTULO ARRIBA (1-sep-2026, banco de 300 anexos: "(sin contexto)" era la categoria mas grande de
// casillas sin resolver, 238 de 2.170). Mismo mecanismo que el rotulo DEBAJO de arriba, mirando
// hacia el otro lado: cuando no hay nada a la izquierda del blanco DENTRO de su propio parrafo, se
// prueba primero el rotulo de abajo (ya probado) y RECIEN DESPUES el de arriba — asi el pie de
// firma de dos columnas (que sí tiene rotulo abajo) sigue resolviendo exactamente igual que antes.
test('inline: sin rotulo abajo, se prueba el rotulo ARRIBA — y DEBAJO manda si hay los dos', () => {
  const base = { indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 20, contexto: '' };
  const raya = '____________________';

  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: raya, posEnParrafo: 0, rotuloArriba: 'Correo electrónico de contacto',
  } as CandidatoInline), 'email1');

  // Control: un rotulo de arriba que NO esta en el diccionario cerrado queda pendiente.
  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: raya, posEnParrafo: 0, rotuloArriba: 'Plazo de garantía de los vehículos',
  } as CandidatoInline), null);

  // Prioridad: si por alguna razón vinieran los dos, DEBAJO manda (es el caso ya probado y más
  // específico; ARRIBA es el respaldo nuevo, no debe pisarlo).
  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: raya, posEnParrafo: 0,
    rotuloDebajo: 'NOMBRE EMPRESA', rotuloArriba: 'RUT Representante Legal',
  } as CandidatoInline), 'razon_social');
});

// BUG REAL (1443565-2-LE26, ANEXO N°5, reportado por el usuario con captura): el pie de firma cierra
// con "________________________de 2026." — el AÑO ya viene impreso y el blanco no tiene NADA a su
// izquierda (mismo punto de partida que el pie de firma rotulado de arriba), pero acá lo que sigue
// ("de 2026") ya es una fecha inequívoca por sí sola y no necesita ningún rótulo para resolverse.
// fecha_hoy_dia_mes existía como campo derivado (anexos-derivados.ts, caso 4777-24-LE26) pero nunca
// tenía una regla que lo seleccionara para este blanco: caía en la rama de rótulo, no encontraba
// ninguno, y quedaba pendiente para siempre.
test('inline: raya sin nada a la izquierda seguida de "de <año>" es fecha_hoy_dia_mes, sin rótulo', () => {
  const base = { indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 24, contexto: '' };
  const parrafo = '________________________de 2026.';
  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: parrafo, posEnParrafo: 0,
  } as CandidatoInline), 'fecha_hoy_dia_mes');

  // Control: sin "de <año>" después, sigue siendo el pie de firma rotulado de siempre (no se activa
  // por cualquier raya sin nada a la izquierda).
  assert.equal(campoDeBlancoInline({
    ...base, parrafoCompleto: '____________________', posEnParrafo: 0,
  } as CandidatoInline), null);
});

// BLOQUE "DATOS PARA EFECTUAR EL PAGO" (2-sep-2026, ANEXO FORMULARIO N°1 de Coquimbo, reportado
// con el .docx generado en la mano). Dos cosas fallaban en el mismo cuadro:
//   · "Nº Cuenta:" (sin el "de") no estaba en el diccionario — la ficha tenia el numero cargado y
//     la casilla salia vacia mientras Banco y Tipo de Cuenta de al lado se llenaban solas;
//   · el "E-Mail:" de ese cuadro salia con el correo COMERCIAL, teniendo la ficha un correo de
//     pagos propio. Es el formulario con el que el municipio paga: ahi va el de pagos.
test('bloque de pago: "N Cuenta" se reconoce y el E-Mail es el de PAGOS, no el comercial', () => {
  const parrafos = [
    parrafo(0, 'B ) DATOS PARA EFECTUAR EL PAGO'),
    parrafo(1, 'Razon Social'), parrafo(2, ''),
    parrafo(3, 'Banco'), parrafo(4, ''),
    parrafo(5, 'Tipo de Cuenta'), parrafo(6, ''),
    parrafo(7, 'Nº Cuenta'), parrafo(8, ''),
    parrafo(9, 'E-Mail'), parrafo(10, ''),
  ];
  const empresaConPagos = { ...EMPRESA, banco_nombre: 'Banco Security', banco_tipo_cuenta: 'Cuenta corriente',
    banco_numero: '921197332', banco_email: 'pagos@losrobles.cl' };
  const r = resolverDeterminista({
    candidatos: [celda(4, 'Banco'), celda(6, 'Tipo de Cuenta'), celda(8, 'Nº Cuenta'), celda(10, 'E-Mail')],
    blancosInline: [], parrafos, empresa: empresaConPagos as any,
  });
  assert.equal(valorAuto(r.celda, 4), 'Banco Security');
  assert.equal(valorAuto(r.celda, 6), 'Cuenta corriente');
  assert.equal(valorAuto(r.celda, 8), '921197332', '"N Cuenta" sin el "de" tambien es el numero de cuenta');
  assert.equal(valorAuto(r.celda, 10), 'pagos@losrobles.cl', 'en el cuadro de pago va el correo de pagos');

  // Sin correo de pagos en la ficha, la casilla sigue saliendo con el comercial: una mejora no
  // puede dejar en blanco una casilla que antes se llenaba.
  const sinPagos = resolverDeterminista({
    candidatos: [celda(10, 'E-Mail')], blancosInline: [], parrafos,
    empresa: { ...empresaConPagos, banco_email: null } as any,
  });
  assert.equal(valorAuto(sinPagos.celda, 10), 'contacto@losrobles.cl');
});

// DECLARACIÓN JURADA SIMPLE SOBRE INCOMPATIBILIDADES (1-sep-2026, 2585-87-LE26): dos casillas
// reales quedaban en blanco, cada una tapada por una capa distinta.
test('REGRESIÓN 2585-87-LE26: "FECHA DECLARACIÓN (DÍA/MES/AÑO)" sin el "de" que exige "fecha de declaración"', () => {
  assert.equal(campoDeEtiquetaInequivoca('FECHA DECLARACIÓN (DÍA/MES/AÑO)'), 'fecha_hoy');
});

test('REGRESIÓN 2585-87-LE26: "En Arica, Yo:" — la fórmula "Yo," partida en dos párrafos (etiqueta + blanco), no inline', () => {
  const parrafos = [
    parrafo(0, 'DECLARACIÓN JURADA SIMPLE SOBRE INCOMPATIBILIDADES'),
    parrafo(1, 'En Arica, Yo:'), parrafo(2, ''),
  ];
  const r = resolverDeterminista({
    candidatos: [celda(2, 'En Arica, Yo:')], blancosInline: [], parrafos, empresa: EMPRESA,
  });
  assert.equal(valorAuto(r.celda, 2), 'Lidia Valenzuela Soto');
});

test('DECLARACIÓN DE PLAZO DE ENTREGA (1-sep-2026, 2585-87-LE26): "el oferente, ___" inline es la razón social', () => {
  const oracion = 'Por medio del presente documento el oferente, indico que los bienes requeridos serán entregados en un plazo de días hábiles.';
  const pos = oracion.indexOf('el oferente, ') + 'el oferente, '.length;
  assert.equal(campoDeBlancoInline(blanco(oracion, pos)), 'razon_social');
});

// FORMULARIO N°1 DE IDENTIFICACIÓN DEL OFERENTE (1-sep-2026, 2905-36-LR26, reportado con captura
// del documento generado): cuatro casillas de la MISMA tabla de identificación quedaban en blanco
// pese a que la ficha tenía el dato — cada una por una etiqueta compuesta que ningún patrón del
// diccionario preveía.
test('REGRESIÓN 2905-36-LR26: "NOMBRE O RAZÓN SOCIAL COMPLETO OFERENTE" — "COMPLETO" después de "razón social", no antes', () => {
  assert.equal(campoDeEtiquetaInequivoca('NOMBRE O RAZON SOCIAL COMPLETO OFERENTE'), 'razon_social');
});

test('REGRESIÓN 2905-36-LR26: "DOMICILIO DE OFERENTE /SUCURSAL CALLE/ NUMERO" es la dirección completa', () => {
  assert.equal(campoDeEtiquetaInequivoca('DOMICILIO DE OFERENTE /SUCURSAL CALLE/ NUMERO'), 'direccion');
});

test('REGRESIÓN 2905-36-LR26: "CIUDAD / COMUNA" combinada resuelve a la comuna', () => {
  assert.equal(campoDeEtiquetaInequivoca('CIUDAD / COMUNA'), 'comuna');
  assert.equal(campoDeEtiquetaInequivoca('COMUNA / CIUDAD'), 'comuna');
});

test('REGRESIÓN 2905-36-LR26: "Nombre Contacto de la Licitación" (con "Nombre" delante) sigue siendo el representante', () => {
  assert.equal(campoDeEtiquetaInequivoca('Nombre Contacto de la Licitación'), 'representante_nombre');
});

// Pedido explícito del usuario (1-sep-2026, mismo formulario, cuadro "DATOS BANCARIOS"): "donde
// dice nombre del titular cuando es banco siempre es la empresa". Sin un titular propio cargado en
// la ficha, la cuenta está a nombre de la razón social — no queda pendiente.
test('bloque de pago: sin banco_titular_nombre en la ficha, "NOMBRE TITULAR O RAZÓN SOCIAL" usa la razón social', () => {
  const parrafos = [
    parrafo(0, 'DATOS BANCARIOS'),
    parrafo(1, 'Nombre Titular o Razón Social'), parrafo(2, ''),
    parrafo(3, 'Banco'), parrafo(4, ''),
  ];
  const r = resolverDeterminista({
    candidatos: [celda(2, 'Nombre Titular o Razón Social'), celda(4, 'Banco')],
    blancosInline: [], parrafos, empresa: { ...EMPRESA, banco_nombre: 'Banco Security' } as any,
  });
  assert.equal(valorAuto(r.celda, 2), 'Comercial Los Robles SpA');

  // Con un titular propio cargado, ese manda — no se pisa lo que la ficha ya tiene.
  const conTitular = resolverDeterminista({
    candidatos: [celda(2, 'Nombre Titular o Razón Social')], blancosInline: [], parrafos,
    empresa: { ...EMPRESA, banco_titular_nombre: 'Otro Titular SpA' } as any,
  });
  assert.equal(valorAuto(conTitular.celda, 2), 'Otro Titular SpA');
});

// Pedido explícito del usuario (1-sep-2026, mismo formulario, cuadro "IDENTIFICACIÓN DEL
// OFERENTE"): "en región es solo bío bío" — el campo `region` de la ficha guarda la región CON la
// comuna al final a propósito (para las casillas combinadas), y una "REGIÓN" pelada arrastraba esa
// cola.
test('REGRESIÓN 2905-36-LR26: "REGIÓN" pelada corta la comuna; combinada la conserva', () => {
  const empresaConComuna = { ...EMPRESA, region: 'Región del Bío Bío, Concepción' } as any;
  const parrafos = [parrafo(0, 'Región'), parrafo(1, '')];
  const pelada = resolverDeterminista({
    candidatos: [celda(1, 'Región')], blancosInline: [], parrafos, empresa: empresaConComuna,
  });
  assert.equal(valorAuto(pelada.celda, 1), 'Región del Bío Bío');

  const combinada = resolverDeterminista({
    candidatos: [celda(1, 'Región y comuna')], blancosInline: [],
    parrafos: [parrafo(0, 'Región y comuna'), parrafo(1, '')], empresa: empresaConComuna,
  });
  assert.equal(valorAuto(combinada.celda, 1), 'Región del Bío Bío, Concepción');
});

// TITULAR VIGENTE (2-sep-2026, FORMATO N°1 de Chimbarongo, visto en el documento generado). El
// formulario es texto corrido, no una tabla: "NOMBRE O RAZON SOCIAL DEL PROPONENTE: ___ / RUT: ___
// / DOMICILIO: ___ / … / NOMBRE DEL REPRESENTANTE LEGAL: ___ / RUT: ___". Los dos "RUT:" son
// identicos y los dos salian con el de la EMPRESA — el segundo bloque quedaba con el nombre de una
// persona y el RUT de otra. La capa 1b ya resolvia este par, pero solo con una hermana "Nombre"
// PELADA y sobre celdas de tabla.
test('titular vigente: el "RUT:" que sigue al nombre del representante es el de la PERSONA', () => {
  const parrafos = [
    parrafo(0, 'NOMBRE O RAZON SOCIAL DEL PROPONENTE: ______________________'),
    parrafo(1, 'RUT: ______________'),
    parrafo(2, 'DOMICILIO: ______________________'),
    parrafo(3, 'NOMBRE DEL REPRESENTANTE LEGAL: ______________________'),
    parrafo(4, 'RUT: ______________'),
  ];
  const rutEmpresa = { indiceRun: 1, indiceParrafo: 1, textoRunOriginal: '', posEnTexto: 5, largo: 14,
    contexto: 'RUT:', parrafoCompleto: 'RUT: ______________', posEnParrafo: 5 };
  const rutPersona = { ...rutEmpresa, indiceRun: 4, indiceParrafo: 4 };
  const r = resolverDeterminista({
    candidatos: [], blancosInline: [rutEmpresa as any, rutPersona as any], parrafos, empresa: EMPRESA,
  });
  assert.equal((r.inline.get('1:5') as any)?.valor, '76.902.659-2', 'el primer RUT es el de la empresa');
  assert.equal((r.inline.get('4:5') as any)?.valor, '6.736.698-0',
    'el segundo RUT, bajo el nombre del representante, es el de la persona');
});

// BUG REAL (7-sep-2026, FORMATO N°2-A "DECLARACIÓN SIMPLE", reportado por el usuario: "el rut es
// del representante no de la empresa"): a diferencia del caso Chimbarongo de arriba —una etiqueta
// por LÍNEA, en párrafos distintos— acá las tres casillas viven en la MISMA oración: "Por
// intermedio de la presente yo <NOMBRE>, Rut <RUT>, representante legal de la empresa <RAZÓN
// SOCIAL> declaro…". El nombre y la razón social ya resolvían bien (los resuelve el diccionario sin
// ambigüedad); el "Rut" del medio caía siempre en el de la empresa por dos motivos: (1) la
// comparación de "¿la etiqueta pegada es un RUT pelado?" se hacía contra TODO el párrafo desde su
// inicio, nunca contra la etiqueta más cercana, así que nunca daba igual a "rut" a secas; y (2)
// `titularVigenteAntesDe` solo mira PÁRRAFOS anteriores, nunca el texto que precede DENTRO del
// mismo párrafo — ver `titularDeLaMismaOracion` en el motor.
test('titular vigente DENTRO DE LA MISMA ORACIÓN: "yo <nombre>, Rut, representante legal de la empresa <razón social>"', () => {
  const oracion = 'Por intermedio de la presente yo';
  const trasNombre = ' Rut';
  const trasRut = ', representante legal de la empresa';
  const trasEmpresa = ' declaro lo siguiente:';
  const full = `${oracion}____${trasNombre}____${trasRut}____${trasEmpresa}`;
  const posNombre = oracion.length;
  const posRut = (oracion + '____' + trasNombre).length;
  const posEmpresa = (oracion + '____' + trasNombre + '____' + trasRut).length;

  const base = { indiceParrafo: 1, textoRunOriginal: '', posEnTexto: 0, largo: 4, parrafoCompleto: full };
  const blancoNombre = { ...base, indiceRun: 1, contexto: 'yo', posEnParrafo: posNombre };
  const blancoRut = { ...base, indiceRun: 2, contexto: 'Rut', posEnParrafo: posRut };
  const blancoEmpresa = { ...base, indiceRun: 3, contexto: 'representante legal de la empresa', posEnParrafo: posEmpresa };

  const r = resolverDeterminista({
    candidatos: [], blancosInline: [blancoNombre as any, blancoRut as any, blancoEmpresa as any],
    parrafos: [parrafo(1, full)], empresa: EMPRESA,
  });
  assert.equal((r.inline.get('1:0') as any)?.valor, EMPRESA.representante_nombre);
  assert.equal((r.inline.get('2:0') as any)?.valor, EMPRESA.representante_rut,
    'el RUT del medio es el de la PERSONA nombrada justo antes en la misma oración, no el de la empresa');
  assert.equal((r.inline.get('3:0') as any)?.valor, EMPRESA.razon_social);
});

// ── PROPONENTE / UTP MEZCLADOS EN LA MISMA CASILLA (1-sep-2026, 2018-27-LP26, FORMATO DE
// IDENTIFICACIÓN DEL PROPONENTE) ───────────────────────────────────────────────────────────────
// El organismo escribe las dos alternativas separadas por "/" en la MISMA etiqueta ("...del
// proponente / ...de los integrantes de la U.T.P.") porque la empresa puede postular sola o en
// Unión Temporal de Proveedores. Esta empresa nunca postula como UTP, así que la mitad de después
// de la "/" nunca aplica — pero antes de RE_ALTERNATIVA_UTP_AL_FINAL, la etiqueta completa no
// calzaba con NINGÚN patrón (todos terminan justo después de "proponente") y quedaba pendiente.
test('diccionario: "X del proponente / X de los integrantes de la U.T.P." resuelve por la mitad del proponente', () => {
  assert.equal(campoDeEtiquetaInequivoca('Nombre o razón social del proponente / Nombre o razón social de los integrantes de la U.T.P.'), 'razon_social');
  assert.equal(campoDeEtiquetaInequivoca('Cédula de identidad del proponente / cédula de identidad de cada uno de los integrantes de la U.T.P.'), 'rut');
  // Control: sin la alternativa UTP pegada, sigue resolviendo igual que siempre.
  assert.equal(campoDeEtiquetaInequivoca('Nombre o razón social del proponente'), 'razon_social');
});

// "Cédula de identidad del proponente" (sin alternativa UTP): por la regla OFERENTE = PROPONENTE =
// LA EMPRESA, es el RUT de la empresa — distinto de la "cédula de identidad" PELADA (sin remate),
// que es de la PERSONA que firma (representante_rut, ver capa 1b más arriba en este archivo).
test('diccionario: "cédula de identidad del proponente" es el RUT de la empresa, no de la persona', () => {
  assert.equal(campoDeEtiquetaInequivoca('Cédula de identidad del proponente'), 'rut');
  assert.equal(campoDeEtiquetaInequivoca('Cédula de identidad'), 'representante_rut');
});

// REPRE ahora acepta "legal o convencional" (sinónimo jurídico de apoderado) y "del
// proponente/oferente/empresa" (el organismo dice DE QUIÉN es el representante en vez de agregar
// "legal") — mismo documento real, mismas 3 casillas reportadas con captura.
test('diccionario: "representante legal o convencional" y "representante del proponente" son el representante legal', () => {
  assert.equal(campoDeEtiquetaInequivoca('Nombre representante legal o convencional'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Cédula de identidad del representante del proponente'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('Domicilio del representante del proponente'), 'direccion');
});

// PIE DE FIRMA MARCADOR — "DE QUIÉN" SIN "QUÉ DATO" (1-sep-2026, DECLARACIÓN JURADA PROGRAMA DE
// INTEGRIDAD, 2018-27-LP26): "Yo, <nombre de representante legal o nombre de persona natural>,
// cédula de identidad Nº,<representante legal o de persona natural>, con domicilio en…" — el
// SEGUNDO marcador solo dice de quién es el dato, nunca qué dato es (el "cédula de identidad" que
// lo explica quedó afuera, en el texto literal justo antes). Sin este fix, REGLAS_MARCADOR veía
// "representante legal" adentro del marcador y devolvía el NOMBRE — la misma persona repetida
// donde debía ir su RUT.
test('inline: marcador que solo dice DE QUIÉN (sin nombrar rut/cédula) hereda el dato del texto de antes', () => {
  const base = { indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 3 };
  const parrafoCompleto = 'Yo, Fulano, cédula de identidad Nº,___, con domicilio en___';
  const pos = parrafoCompleto.indexOf('___');
  assert.equal(campoDeBlancoInline({
    ...base, contexto: '', parrafoCompleto, posEnParrafo: pos,
    textoMarcador: ' representante legal o de persona natural',
  } as CandidatoInline), 'representante_rut');
  // Control: si el marcador YA nombra su propio dato (rut/cédula), ese manda como siempre — este
  // chequeo nuevo no debe pisar la regla existente de REGLAS_MARCADOR #2.
  assert.equal(campoDeBlancoInline({
    ...base, contexto: '', parrafoCompleto, posEnParrafo: pos,
    textoMarcador: 'RUT del representante legal',
  } as CandidatoInline), 'representante_rut');
});

// LOCALIDAD DE FIRMA CON DOS PUNTOS (1-sep-2026, mismo documento): "Fecha: En ___ a XX días del
// mes de…" — el "En" viene pegado a "Fecha:" con DOS PUNTOS, no punto ni punto y coma; sin ":" en
// RE_LOCALIDAD_FIRMA la comuna del organismo nunca se resolvía.
test('inline: "Fecha: En ___" (con dos puntos) resuelve la comuna de la licitación, igual que con punto', () => {
  const base = { indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 3 };
  const parrafoCompleto = 'Fecha: En ___ a 12 de agosto de 2026';
  const pos = parrafoCompleto.indexOf('___');
  assert.equal(campoDeBlancoInline({
    ...base, contexto: '', parrafoCompleto, posEnParrafo: pos,
  } as CandidatoInline), 'licitacion_comuna');
});

// FÓRMULA DE FECHA CON "X" COMO HUECO (1-sep-2026, mismo documento): "Fecha: En ___ a XX días del
// mes de ___ de ___" — el DÍA viene fijo como "XX" (2 X, bajo el umbral de blanco real) y el
// MES/AÑO sí son blancos reales con "XXXXXXX"/"XXX". Sin "X{2,}" en HUECO, "a XX días del mes de"
// no calzaba con ningún hueco conocido y el mes/año de toda la fórmula quedaban pendientes.
test('inline: fecha con "XX" como hueco del día resuelve igual que con guion bajo o puntos', () => {
  const base = { indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 7 };
  const parrafoCompleto = 'Fecha: En Nueva Imperial a XX días del mes de XXXXXXX de XXX';
  const posMes = parrafoCompleto.indexOf('XXXXXXX');
  const posAnio = parrafoCompleto.lastIndexOf('XXX');
  const mes = campoDeBlancoInline({
    ...base, contexto: '', parrafoCompleto, posEnParrafo: posMes, largo: 7,
  } as CandidatoInline);
  const anio = campoDeBlancoInline({
    ...base, contexto: '', parrafoCompleto, posEnParrafo: posAnio, largo: 3,
  } as CandidatoInline);
  assert.equal(mes, 'fecha_hoy_mes_palabra');
  assert.equal(anio, 'fecha_hoy_anio');
});

// "NÚMERO" CON TILDE (1-sep-2026, ANEXO N°7 PLAZO DE EJECUCIÓN, 4373-6-LP26 y 4373-7-LP26,
// reportado por el usuario con captura: "si dice yo santiago es obvio que debería ir el rut de él
// a continuación si lo están pidiendo"). "Yo, ___, cédula de identidad número ___, en
// representación de ___, RUT ___..." — el nombre resolvía bien, pero "cédula de identidad NÚMERO"
// (con tilde, la palabra completa tal como la escribió el organismo) no calzaba: el marcador de
// número de la regla ("N°"/"numero"/"nro") solo aceptaba "numero" SIN tilde. La misma falla estaba
// duplicada en la regla gemela de RUT pelado.
test('inline: "cédula de identidad NÚMERO" (con tilde) resuelve igual que sin tilde o "N°"', () => {
  const base = { indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 3 };
  const parrafoCompleto = 'Yo, Fulano, cédula de identidad número ___, en representación de Empresa SpA, RUT ___';
  const posCedula = parrafoCompleto.indexOf('___');
  const posRut = parrafoCompleto.lastIndexOf('___');
  assert.equal(campoDeBlancoInline({
    ...base, contexto: '', parrafoCompleto, posEnParrafo: posCedula,
  } as CandidatoInline), 'representante_rut');
  assert.equal(campoDeBlancoInline({
    ...base, contexto: '', parrafoCompleto, posEnParrafo: posRut,
  } as CandidatoInline), 'rut');
});

// ASTERISCO DE LLAMADA A PIE DE PÁGINA (1-sep-2026, FORMATO N°1 IDENTIFICACIÓN DEL PROPONENTE,
// 4328-32-LP26, reportado por el usuario: "por qué no me pone la dirección del oferente ni del
// representante legal si es la misma dirección"). "Domicilio del Oferente*" y "Domicilio del
// Representante Legal*" traen un "*" pegado que remite a una nota al pie — ninguna entrada del
// diccionario (que termina justo en "oferente"/"representante legal") calzaba con el asterisco
// colgando, así que las DOS direcciones quedaban pendientes pese a ser el mismo dato ya cargado.
test('diccionario: el asterisco de llamada a pie de página no bloquea el domicilio', () => {
  assert.equal(campoDeEtiquetaInequivoca('Domicilio del Oferente*'), 'direccion');
  assert.equal(campoDeEtiquetaInequivoca('Domicilio del Representante Legal*'), 'direccion');
  // Control: sin asterisco, sigue resolviendo igual que siempre.
  assert.equal(campoDeEtiquetaInequivoca('Domicilio del Oferente'), 'direccion');
});

// "TELÉFONO MÓVIL" COMO CALIFICADOR (4328-32-LP26): "movil" solo estaba como SINÓNIMO suelto de
// "teléfono", nunca como calificador después de la palabra "teléfono" ("Teléfono Móvil
// Representante Legal" no calzaba). "Teléfono FIJO" queda deliberadamente FUERA — el usuario
// aclaró (1-sep-2026, mismo día, tras ver la casilla llena) que la empresa no tiene teléfono fijo,
// solo el móvil que guarda la ficha: escribirlo ahí sería un número de celular disfrazado de fijo.
test('diccionario: "Teléfono Móvil ___" es el mismo teléfono; "Teléfono Fijo ___" queda pendiente', () => {
  assert.equal(campoDeEtiquetaInequivoca('Teléfono Móvil Representante Legal'), 'telefono1');
  assert.equal(campoDeEtiquetaInequivoca('Teléfono Móvil Contacto'), 'telefono1');
  assert.equal(campoDeEtiquetaInequivoca('Teléfono Fijo Representante Legal'), null);
});

// BANCO DE 300 ANEXOS — SINÓNIMOS PENDIENTES DE CONVERTIR EN REGLA (1-sep-2026). El usuario pidió
// explícitamente pasar del Excel de clasificación a mejoras reales de código ("vale la pena pasar
// ese excel a las mejoras"). Cada patrón de este test es un sinónimo REAL medido en el banco de
// 300 anexos (293 etiquetas / 2.170 casillas) que, tras verificar contra el diccionario ya vigente
// hoy (muchos quedaron cubiertos por los fixes de este mismo día), seguía sin resolverse.
test('diccionario: sinónimos del banco de 300 anexos convertidos en regla (1-sep-2026)', () => {
  assert.equal(campoDeEtiquetaInequivoca('RAZÓN SOCIAL PERSONA JURÍDICA O EMPRESA A LA QUE REPRESENTE'), 'razon_social');
  assert.equal(campoDeEtiquetaInequivoca('RUT PERSONA JURÍDICA O EMPRESA'), 'rut');
  assert.equal(campoDeEtiquetaInequivoca('CEDULA IDENTIDAD/PASAPORTE'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('Nombre de Socios'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Rut Socios'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('Beneficiarios Finales'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Nombre y firma'), 'representante_nombre');
  // BUG REAL (ejemplo real del usuario, ANEXO N°1 DECLARACIÓN JURADA SIMPLE PACTO DE INTEGRIDAD):
  // "Nombre y Firma del/los Representante/es Legal/es:" — la notación burocrática de género/plural
  // con barra ("del/los", "Representante/es", "Legal/es") se reduce a singular en normalizarEtiqueta
  // y el remate ya lo tolera el patrón (REPRE opcional).
  assert.equal(campoDeEtiquetaInequivoca('Nombre y Firma del/los Representante/es Legal/es:'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Nombre y Firma del Representante Legal'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Comuna de origen'), 'comuna');
  // BUG REAL (barrido de 300 documentos reales, 2-sep-2026, 6 licitaciones): "<Ciudad>, <día/mes/
  // año>" y "CIUDAD, FECHA" como rótulo de UNA celda que pide la comuna del organismo y la fecha de
  // firma juntas — no `comuna` (esa es la del OFERENTE) ni `fecha_hoy` sola.
  assert.equal(campoDeEtiquetaInequivoca('<Ciudad>, <día/mes/año>'), 'licitacion_comuna_y_fecha');
  assert.equal(campoDeEtiquetaInequivoca('CIUDAD, FECHA'), 'licitacion_comuna_y_fecha');
  assert.equal(campoDeEtiquetaInequivoca('Depto. Nº'), 'direccion_oficina');
  assert.equal(campoDeEtiquetaInequivoca('Correo de contacto para informar pago'), 'email1');

  // Control: la grilla NUMERADA de socios sigue bloqueada (esFilaDeSocioPosterior) — el sinónimo
  // plural nuevo NO debe reabrir la puerta a repetir el mismo RUT en las 12 filas.
  assert.equal(esFilaDeSocioPosterior('2 — Rut Socios'), true);
});

// FECHA EN CELDAS DE TABLA SEPARADAS (1-sep-2026, FORMATO N°2 DECLARACIÓN SIMPLE DE ACEPTACIÓN DE
// BASES, 4328-32-LP26, reportado por el usuario con captura y con el reclamo directo "aún sigue
// así, ¿lo reparaste o no?"). La fórmula notarial "En ___ a ___ del mes de ___ del año ___" vive
// repartida en CUATRO pares [etiqueta][celda vacía] de una fila de tabla, no en un solo párrafo —
// el patrón 1 ya detectaba cada blanco suelto (con su propio id), pero "en"/"a"/"del mes de"/"del
// año" no significan nada por sí solos y ninguna capa miraba la SECUENCIA completa.
test('resolverDeterminista: fecha en CELDAS DE TABLA separadas ("En"|"a"|"del mes de"|"del año")', () => {
  const empresaConFecha = { ...EMPRESA, fecha_hoy_dia: '01', fecha_hoy_mes_palabra: 'septiembre', fecha_hoy_anio: '2026' };
  const candidatos = [celda(50, 'En'), celda(52, ', a'), celda(54, 'del mes de'), celda(56, 'del año')];
  const r = resolverDeterminista({ candidatos, blancosInline: [], parrafos: [], empresa: empresaConFecha });
  assert.equal(valorAuto(r.celda, 50), 'Nueva Imperial', 'la comuna es la de la LICITACIÓN, no la de la empresa');
  assert.equal(valorAuto(r.celda, 52), '01');
  assert.equal(valorAuto(r.celda, 54), 'septiembre');
  assert.equal(valorAuto(r.celda, 56), '2026');

  // Control: la secuencia tiene que calzar COMPLETA — un "En" suelto, sin sus tres vecinos
  // exactos detrás, no dispara nada (evita falsos positivos en cualquier otro formulario).
  const candidatosSueltos = [celda(60, 'En'), celda(62, 'Otra etiqueta cualquiera')];
  const r2 = resolverDeterminista({ candidatos: candidatosSueltos, blancosInline: [], parrafos: [], empresa: empresaConFecha });
  assert.equal(valorAuto(r2.celda, 60), null);
});

// PLACEHOLDER "REEMPLAZAR ESTE TEXTO POR X" — RESOLUCIÓN (1-sep-2026, mismo caso). No hay ningún
// `Campo` que represente "nombre + rut juntos", así que se arma el texto combinado a mano.
test('resolverDeterminista: "REEMPLAZAR ESTE TEXTO POR EL NOMBRE Y RUT DEL REPRESENTANTE LEGAL" combina los dos datos', () => {
  const candidatos = [celda(45, 'EL NOMBRE Y RUT DEL REPRESENTANTE LEGAL', { reemplazarTexto: true })];
  const r = resolverDeterminista({ candidatos, blancosInline: [], parrafos: [], empresa: EMPRESA });
  assert.equal(valorAuto(r.celda, 45), 'Lidia Valenzuela Soto, RUT 6.736.698-0');

  // Control: sin nombre/rut en la ficha, queda pendiente con motivo accionable — no se inventa
  // ni se deja invisible.
  const empresaIncompleta = { ...EMPRESA, representante_rut: null };
  const r2 = resolverDeterminista({ candidatos, blancosInline: [], parrafos: [], empresa: empresaIncompleta });
  assert.equal(r2.celda.get(45)?.tipo, 'pendiente');

  // Control: otro "REEMPLAZAR ESTE TEXTO POR X" que sí describe un dato simple cae al diccionario
  // normal — no hace falta una regla especial para cada variante.
  const candidatosRazonSocial = [celda(46, 'RAZÓN SOCIAL', { reemplazarTexto: true })];
  const r3 = resolverDeterminista({ candidatos: candidatosRazonSocial, blancosInline: [], parrafos: [], empresa: EMPRESA });
  assert.equal(valorAuto(r3.celda, 46), 'Comercial Los Robles SpA');
});

// "comuna de" INLINE (REGLAS_PREVIAS) — "…residente en la comuna de ___", sin "domicilio" delante
// (esa forma ya la cubre la regla vecina). 3 casillas / 3 licitaciones del banco de 300 anexos.
test('inline: "…comuna de ___" (sin "domicilio" delante) resuelve la comuna', () => {
  const parrafoCompleto = 'Declaro residir en la comuna de ___';
  const pos = parrafoCompleto.indexOf('___');
  assert.equal(campoDeBlancoInline({
    indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 3,
    contexto: '', parrafoCompleto, posEnParrafo: pos,
  } as CandidatoInline), 'comuna');
});

// ════ ANEXO N°01 IDENTIFICACIÓN DEL OFERENTE — 2446-250-LE26 (3-sep-2026) ════
// Reportado por el usuario con captura de la pantalla de relleno: en las DOS tablas del anexo (la
// del oferente y la del representante legal) quedaban tres casillas vacías. Dos eran bugs del
// diccionario; la tercera ("Estado Civil") es correcta que quede pendiente — no hay ese dato en la
// ficha y el usuario la llena a mano en el input de la pantalla ("está bien que quede vacío pero
// que se pueda llenar manual").

test('diccionario: "Nº Celular" es el teléfono — el rótulo de número va ANTES del dato', () => {
  // El "N°/Nº" solo se aceptaba pegado a la palabra "teléfono"; con "celular" o "móvil" no había
  // ninguna forma que lo cubriera y la casilla más básica del anexo quedaba en blanco.
  for (const e of ['Nº Celular', 'N° Celular', 'N° de Celular', 'Nº Móvil', 'N° de móvil']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'telefono1', e);
  }
  // Las formas que ya funcionaban antes de generalizar el prefijo siguen igual.
  assert.equal(campoDeEtiquetaInequivoca('N° teléfono'), 'telefono1');
  assert.equal(campoDeEtiquetaInequivoca('6.- N° DE TELEFONO:'), 'telefono1');
  // Regla del usuario: el número es UNO SOLO (el de la empresa), así que el celular del bloque del
  // representante legal es el mismo teléfono de la ficha.
  assert.equal(campoDeEtiquetaInequivoca('N° Celular del Representante Legal'), 'telefono1');
  // Guardarraíl que no se toca: la empresa no tiene teléfono FIJO, ni con el N° delante.
  assert.equal(campoDeEtiquetaInequivoca('N° Teléfono Fijo'), null);
});

test('diccionario: "Cédula Nacional de Identificación" es el RUT del representante', () => {
  // El documento chileno se llama "cédula de identidad", pero el organismo lo escribe
  // "identificación": es la misma palabra y se normaliza una sola vez, no entrada por entrada.
  assert.equal(normalizarEtiqueta('Cedula Nacional de Identificación'), 'cedula nacional de identidad');
  for (const e of ['Cedula Nacional de Identificación', 'Cédula de Identificación', 'N° de Cédula de Identificación']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'representante_rut', e);
  }
  // El sinónimo vale para todas las formas que ya conocía el diccionario, incluida la que lo
  // ofrece junto al RUT de la empresa.
  assert.equal(campoDeEtiquetaInequivoca('RUT o Cédula de Identificación'), 'rut');
  // Y para el remate que dice que es del OFERENTE (ahí el dato es el RUT de la empresa).
  assert.equal(campoDeEtiquetaInequivoca('Cédula de Identificación del Proponente'), 'rut');
  // Guardarraíl: "IDENTIFICACIÓN DEL OFERENTE" —el título más repetido de estos anexos— no lleva
  // "cédula" delante y no se toca, ni acá ni en el encabezado que resuelve la razón social.
  assert.equal(normalizarEtiqueta('IDENTIFICACIÓN DEL OFERENTE'), 'identificacion del oferente');
  assert.equal(campoDeEtiquetaInequivoca('Identificación del Oferente'), 'razon_social');
});

test('inline: "…cédula nacional de identificación N° ___" resuelve el RUT del representante', () => {
  const parrafoCompleto = 'Yo, Lidia Valenzuela Soto, cédula nacional de identificación N° ___';
  const pos = parrafoCompleto.indexOf('___');
  assert.equal(campoDeBlancoInline({
    indiceRun: 0, indiceParrafo: 0, textoRunOriginal: '', posEnTexto: 0, largo: 3,
    contexto: '', parrafoCompleto, posEnParrafo: pos,
  } as CandidatoInline), 'representante_rut');
});

test('resolverDeterminista: el anexo de 2446-250-LE26 llena celular y cédula, y deja el estado civil al humano', () => {
  const candidatos = [
    celda(0, 'DATOS DEL OFERENTE Y REPRESENTANTE LEGAL: — Nº Celular'),
    celda(1, 'Cedula Nacional de Identificación'),
    celda(2, 'Estado Civil'),
    celda(3, 'DATOS DEL REPRESENTANTE LEGAL — Nº Celular'),
  ];
  const r = resolverDeterminista({ candidatos, blancosInline: [], parrafos: [], empresa: EMPRESA });
  assert.equal(valorAuto(r.celda, 0), '+56 45 2 123456');
  assert.equal(valorAuto(r.celda, 1), '6.736.698-0');
  assert.equal(r.celda.get(2)?.tipo ?? 'sin-resolver', 'sin-resolver');
  // El celular del representante es el MISMO de la empresa: la ficha tiene un solo teléfono.
  assert.equal(valorAuto(r.celda, 3), '+56 45 2 123456');
});

// 2827-102-LE26, «FORMULARIO PROPUESTA ECONÓMICA»: la viñeta va pegada a la palabra («3.-NOMBRE…»)
// y el normalizador exigía un espacio después: la etiqueta quedaba «3 nombre del…» y no calzaba.
test('viñeta de número pegada a la palabra («3.-NOMBRE DEL REPRESENTANTE LEGAL:») (regresión 2827-102-LE26)', () => {
  assert.equal(campoDeEtiquetaInequivoca('3.-NOMBRE DEL REPRESENTANTE LEGAL:'), 'representante_nombre');
  assert.equal(campoDeEtiquetaInequivoca('4.-R.U.T. DEL REPRESENTANTE LEGAL:'), 'representante_rut');
  assert.equal(campoDeEtiquetaInequivoca('9.TELÉFONO'), 'telefono1');
  // «R.U.T.» sin viñeta sigue siendo RUT: la letra «r.» no se toma como viñeta.
  assert.equal(normalizarEtiqueta('R.U.T.'), normalizarEtiqueta('RUT').replace('rut', 'r u t'));
});

test('etiqueta SIN dos puntos que abre el párrafo («LICITACION ID____») (regresión 2827-102-LE26)', () => {
  const texto = 'LICITACION ID_______________________________';
  assert.equal(campoDeBlancoInline(blanco(texto, 'LICITACION ID'.length)), 'licitacion_codigo');
  // Con otra raya antes en el mismo párrafo no: ahí la etiqueta suelta puede ser de otra persona.
  const prosa = 'Se adjunta ________ LICITACION ID ________';
  assert.equal(campoDeBlancoInline(blanco(prosa, prosa.lastIndexOf('LICITACION ID ') + 'LICITACION ID '.length)), null);
  // Y el rótulo entre paréntesis manda: «Quien suscribe (razón social)» es la razón social.
  const suscribe = 'Quien suscribe (razón social) ______________, proponente de la licitación';
  assert.equal(campoDeBlancoInline(blanco(suscribe, suscribe.indexOf(' ____') + 1)), 'razon_social');
});

// ── 2827-102-LE26: Anexo 3 y Anexo 5 con casillas que quedaban en blanco ─────────────────────
test('«I.- IDENTIFICACION DEL PROYECTO» es el nombre de la licitación; «II.- …DEL PROPONENTE» no se toca', () => {
  assert.equal(campoDeEtiquetaInequivoca('I.-IDENTIFICACION DEL PROYECTO:'), 'licitacion_nombre');
  assert.equal(campoDeEtiquetaInequivoca('Nombre Licitación'), 'licitacion_nombre');
  assert.notEqual(campoDeEtiquetaInequivoca('II.-IDENTIFICACION DEL PROPONENTE:'), 'razon_social');
});

test('«Empresa proponente ___» y «Dirección Comercial ___» dentro de una oración de declaración', () => {
  const oracion = 'en mi calidad de Representante Legal de la Empresa proponente _________ RUT N.º ____, Dirección Comercial _______, declaro';
  const pos = (s: string) => oracion.indexOf(s) + s.length;
  assert.equal(campoDeBlancoInline(blanco(oracion, pos('Empresa proponente '), { contexto: 'de la Empresa proponente' })), 'razon_social');
  assert.equal(campoDeBlancoInline(blanco(oracion, pos('Dirección Comercial '), { contexto: 'Dirección Comercial' })), 'direccion');
});

// ── Banco contra lo que llenó el equipo (anexos-banco-humano.mts) ───────────────────────────
test('«LICITACIÓN PÚBLICA ID:» y «ID Nº» son el código de la licitación (1180885-8-LP26)', () => {
  for (const e of ['LICITACIÓN PÚBLICA ID:', 'LICITACIÓN PÚBLICA ID Nº:', 'Licitación Pública N°']) {
    assert.equal(campoDeEtiquetaInequivoca(e), 'licitacion_codigo', e);
  }
  assert.notEqual(campoDeEtiquetaInequivoca('Licitación Pública'), 'licitacion_codigo');
});

test('fórmulas de firma: «Osorno, ___ de 2026», «Cédula Nacional Identidad N°», «de la ciudad de»', () => {
  const par = 'Yo……………, Cédula Nacional Identidad N°……………. de la Comuna de……………………. de la ciudad de ................. firma';
  const hueco = (antes: string) => {
    const pos = par.indexOf(antes) + antes.length;
    return blanco(par, pos, { contexto: par.slice(0, pos), largo: 5 });
  };
  assert.equal(campoDeBlancoInline(hueco('Cédula Nacional Identidad N°')), 'representante_rut');
  assert.equal(campoDeBlancoInline(hueco('de la ciudad de ')), 'ciudad');
  assert.equal(campoDeFechaEnFormula('Osorno, ', 'de 2026'), 'fecha_hoy_dia_mes');
});

test('la comuna derivada de la dirección no lleva el rótulo «Comuna»', async () => {
  const { conCamposDerivados } = await import('../anexos-derivados');
  const e: any = conCamposDerivados({ direccion: 'Camino El Oliveto N° 575 N° 6, Comuna Talagante' } as any);
  assert.equal(e.comuna, 'Talagante');
});

test('«Razón Social o nombre completo persona natural»: el remate no se come la «o» de «completo»', () => {
  assert.equal(campoDeEtiquetaInequivoca('Razón Social o nombre completo persona natural'), 'razon_social');
  assert.equal(campoDeEtiquetaInequivoca('Razón social o nombre persona natural'), 'razon_social');
  assert.equal(normalizarEtiqueta('RUT persona natural o jurídica'), 'rut');
});

test('etiquetas de la ficha con otra redacción, numeración «1.3.» y columna «DESCRIPCIÓN»', () => {
  const casos: [string, string | null][] = [
    ['RAZON SOCIAL U OFERENTE', 'razon_social'], ['Nombre / razón social del oferente', 'razon_social'], ['1.1. Nombre o Razón Social', 'razon_social'],
    ['RUT o RUN del oferente', 'rut'], ['1.3. R.U.T.', 'rut'], ['RUBRO O GIRO', 'giro'], ['Con domicilio en', 'direccion'],
    ['Correo elctrónico', 'email1'], ['EMAIL OBLIGATORIO', 'email1'], ['CÉDULA IDENTIDAD', 'representante_rut'],
    ['N.º de cuenta', 'banco_numero'], ['NOMBRE DE LA PROPUESTA', 'licitacion_nombre'],
    ['RUT o RUN', null], // sin decir de quién, no se adivina
  ];
  for (const [etiqueta, campo] of casos) assert.equal(campoDeEtiquetaInequivoca(etiqueta), campo, etiqueta);
  assert.equal(etiquetaPropia('1.3.  R.U.T. — DESCRIPCIÓN'), '1.3.  R.U.T.');
  assert.equal(etiquetaPropia('REPRESENTANTE — NOMBRE'), 'NOMBRE');
});

test('«servicio técnico… mediante terceros (indicar nombre y dirección)» no lleva la dirección de la empresa (1274565-23-LE26)', () => {
  const con = (antes: string) => { const m = '(indicar nombre y dirección)'; return campoDeBlancoInline(blanco(`${antes} ${m}`, antes.length + 1, { textoMarcador: m, largo: m.length })); };
  assert.equal(con('Servicio técnico especializado disponible en Chile, propio o mediante terceros'), null);
  assert.equal(con('El oferente'), 'direccion');
});
