// Sin imports a propósito: lo usan la pantalla y el servidor (auditor-opciones-core arrastra la base de datos).

/** Cada plazo escrito en días, horas, semanas o meses, pasado a días («24 a 48 horas» → 2, «3 semanas» → 21). */
export function plazosDelTexto(t: string): { dias: number; corridos: boolean }[] {
  return [...t.matchAll(/(?<![\d.,/-])(?:\d{1,3}\s*(?:-|–|a)\s*)?(\d{1,3})\s*(d[ií]as?|days?|horas?|hrs?|h|semanas?|mes(?:es)?)(?![a-záéíóú])/gi)].map(m => {
    const n = Number(m[1]), u = m[2].toLowerCase();
    return u.startsWith('h') ? { dias: Math.ceil(n / 24), corridos: false } : u.startsWith('s') ? { dias: n * 7, corridos: true } : u.startsWith('m') ? { dias: n * 30, corridos: true } : { dias: n, corridos: false };
  });
}
