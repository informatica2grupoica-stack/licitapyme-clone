// app/lib/compras-exigencia-ficha.ts
// ¿QUÉ SE EXIGE DE CADA PRODUCTO ANTES DE MANDAR A APROBAR? (pedido del dueño, 21-dic-2026)
// Un producto genérico (broca, disco de corte, cinta métrica: las bases solo piden medidas o material) se resuelve con una
// ESPECIFICACIÓN escrita a mano. Uno específico (equipo con marca, modelo, potencia, norma o certificación) necesita su FICHA TÉCNICA
// sí o sí. Sin una u otra, la compra no se puede mandar a aprobar. Módulo puro: sin base de datos ni IA, para poder probarlo.

export type ExigenciaFicha = 'FICHA' | 'ESPECIFICACION';

/** Lo que vuelve específico a un requisito: identifica un modelo, una norma o una capacidad que solo un documento del fabricante respalda. */
const PIDE_FICHA = /\b(marca|modelo|norma|nch|iso|iec|astm|din|certific\w*|homolog\w*|ficha|datasheet|potencia|voltaje|tensi[oó]n|frecuencia|software|compatib\w*|bluetooth|wifi|inal[aá]mbric\w*|bater[ií]a|motor|el[eé]ctric\w*|sec|controlador|termostato|sistema|tanque|capacidad|litros?|control|autom[aá]tic\w*|programa\w*|pantalla|digital|accesorios|incluye|funci[oó]n|funciona)\b|\b\d+([.,]\d+)?\s?(w|kw|hp|vac|vdc|v|amp|rpm|psi|bar|hz|kva)\b/i;

/** Un producto simple rara vez trae más de 4 cosas que verificar: con más, se exige ficha. */
const MAX_REQUISITOS_GENERICO = 4;

/** Sugerencia automática: genérico solo si las bases piden pocas cosas y NINGÚN requisito pide marca, modelo, norma, potencia, funciones o certificación.
 *  Sin requisitos cargados no hay con qué verificar una especificación a mano: se exige ficha. */
export function sugerirExigenciaFicha(requisitos: Array<{ texto: string }>): ExigenciaFicha {
  if (requisitos.length === 0 || requisitos.length > MAX_REQUISITOS_GENERICO) return 'FICHA';
  return requisitos.some(r => PIDE_FICHA.test(r.texto)) ? 'FICHA' : 'ESPECIFICACION';
}

export function normalizarExigencia(valor: unknown): ExigenciaFicha | null {
  return valor === 'FICHA' || valor === 'ESPECIFICACION' ? valor : null;
}

export interface VeredictoFicha { pasa: boolean; motivo: string | null }

/** `opciones` = estados de comparación (los de `OpcionFichaDTO.tecnico.estado`) de los modelos del producto que TIENEN ficha o especificación. */
export function veredictoFicha(exigencia: ExigenciaFicha, opciones: string[], confirmacion: boolean | null = null): VeredictoFicha {
  const palabra = exigencia === 'FICHA' ? 'la ficha técnica' : 'la especificación';
  // Genérico: una persona puede decir directamente «cumple» (sí/no) sin ficha ni especificación escrita. Queda registrado quién y cuándo.
  if (exigencia === 'ESPECIFICACION' && confirmacion != null) return confirmacion ? { pasa: true, motivo: null } : { pasa: false, motivo: 'Se marcó que no cumple lo que piden las bases' };
  if (opciones.length === 0) return { pasa: false, motivo: exigencia === 'FICHA' ? 'Falta la ficha técnica del modelo' : 'Falta confirmar que cumple (o subir la ficha)' };
  if (exigencia === 'ESPECIFICACION') {
    return opciones.some(e => e !== 'NO_CUMPLE') ? { pasa: true, motivo: null } : { pasa: false, motivo: `${palabra[0].toUpperCase()}${palabra.slice(1)} no cumple lo que piden las bases` };
  }
  if (opciones.includes('CUMPLE')) return { pasa: true, motivo: null };
  if (opciones.includes('CON_PENDIENTES')) return { pasa: false, motivo: 'Faltan datos técnicos en la ficha' };
  if (opciones.every(e => e === 'NO_CUMPLE')) return { pasa: false, motivo: 'La ficha técnica no cumple lo que piden las bases' };
  return { pasa: false, motivo: 'La ficha está cargada pero no se comparó con las bases' };
}
