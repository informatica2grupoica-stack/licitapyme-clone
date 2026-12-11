// app/lib/banco-security.ts
// Robot de SOLO LECTURA para Banco Security Empresas (docs/memoria/bancos.md, 2026-12-11).
// Entra con RUT y clave, abre «Cuenta corriente → Saldos y movimientos», carga TODOS los movimientos del mes
// en curso («ver todos» de la propia página), lee saldos y cierra la sesión.
//
// Reglas (decisión del dueño + límites del robot):
//  · UN solo intento de ingreso. Si el banco no deja entrar, se detiene: no reintenta (no bloquear el usuario).
//  · Navegador sin disfrazar (sin stealth). Si aparece un desafío «no soy un robot», se detiene y lo informa.
//  · Nunca abre Transferencias ni pagos. Cierra la sesión siempre que haya entrado.
//  · No imprime ni devuelve la clave.
// Sin imports con «@/» a propósito: lo usan tanto la app como scripts/banco-security-prueba.mts (tsx).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer, { type Frame, type Page } from 'puppeteer-core';

const PORTADA = 'https://empresas.bancosecurity.cl/';
const INGRESO = 'https://www.bancosecurity.cl/empresas/ingreso-clientes/';
const SALIR = 'https://www.bancosecurity.cl/empresas/login/salir_menu.asp';

export interface MovimientoSecurity {
  fecha: string;          // AAAA-MM-DD
  descripcion: string;    // completa, p. ej. «TRANSFERENCIA A Santander PARA Comercial …»
  documento: string;
  cargo: number;          // positivo; 0 si es abono
  abono: number;          // positivo; 0 si es cargo
  saldo: number | null;
}

export interface LecturaSecurity {
  periodo: string;                       // texto del banco: «Desde 01-12-2026 hasta el 11-12-2026»
  saldos: Record<string, number | null>; // «Saldo contable», «Saldo disponible», «Total cargos», …
  totalRegistrosBanco: number | null;    // lo que el banco dice que hay en el período
  movimientos: MovimientoSecurity[];
}

export class ErrorBanco extends Error {
  constructor(message: string, readonly tipo: 'no_entro' | 'desafio' | 'pagina_cambio') { super(message); }
}

export interface OpcionesSecurity {
  rut: string; clave: string;
  executablePath: string; args?: string[];
  headless: boolean;
  log?: (t: string) => void;
}

/** «-$ 1.298.465» → 1298465 (sin signo). Vacío → 0. */
export function montoCl(t: string): number {
  const n = (t || '').replace(/[^\d]/g, '');
  return n ? Number(n) : 0;
}
function montoOpcional(t: string): number | null {
  const s = (t || '').trim();
  if (!/\d/.test(s)) return null;
  return (s.includes('-') ? -1 : 1) * montoCl(s);
}
/** «10-12-2026» → «2026-12-10». */
export function fechaCl(t: string): string {
  const m = (t || '').match(/(\d{2})-(\d{2})-(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));
const marco = (page: Page, nombre: string): Frame | undefined => page.frames().find(f => f.name() === nombre);

export async function leerSecurity(o: OpcionesSecurity): Promise<LecturaSecurity> {
  const log = o.log ?? (() => {});
  const perfil = mkdtempSync(join(tmpdir(), 'licitank-banco-'));   // perfil limpio, se borra al final
  const browser = await puppeteer.launch({
    executablePath: o.executablePath, headless: o.headless, userDataDir: perfil, defaultViewport: o.headless ? { width: 1600, height: 900 } : null,
    args: [...(o.args ?? []), '--start-maximized'],
  });
  let entro = false;
  try {
    const page = (await browser.pages())[0] ?? await browser.newPage();
    // tsx/esbuild envuelve las funciones con nombre en __name(); dentro del navegador ese ayudante no existe.
    await page.evaluateOnNewDocument('globalThis.__name = globalThis.__name || (f => f);');

    log('Abriendo la página de ingreso');
    // Sin cookies previas, ir directo a /ingreso-clientes/ devuelve la portada: se entra por el «Ingresar» visible.
    await page.goto(PORTADA, { waitUntil: 'networkidle2', timeout: 60_000 });
    await page.evaluate(() => {   // aviso de cookies: «Recordar más tarde» (no acepta cookies de más)
      const b = [...document.querySelectorAll<HTMLElement>('button, a')].find(x => /recordar m[aá]s tarde/i.test(x.textContent || '') && x.offsetParent !== null);
      b?.click();
    });
    const enlace = (await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLAnchorElement>('a[href*="ingreso-clientes"]')].find(a => a.offsetParent !== null && a.getBoundingClientRect().width > 0) ?? null,
      { timeout: 20_000 }).catch(() => null))?.asElement();
    if (!enlace) throw new ErrorBanco('No encontré el botón «Ingresar» de la portada.', 'pagina_cambio');
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 45_000 }).catch(() => null), (enlace as any).click()]);
    if (!page.url().includes('/ingreso-clientes')) await page.goto(INGRESO, { waitUntil: 'networkidle2', timeout: 60_000 });

    log('Escribiendo RUT y clave (un solo intento)');
    const rut = await page.waitForSelector('#lrut', { visible: true, timeout: 20_000 }).catch(() => null);
    if (!rut) throw new ErrorBanco('No apareció el campo RUT (#lrut).', 'pagina_cambio');
    await rut.type(o.rut);
    const pass = await page.waitForSelector('#lpass', { visible: true, timeout: 10_000 }).catch(() => null);
    if (!pass) throw new ErrorBanco('No apareció el campo de la clave (#lpass).', 'pagina_cambio');
    await pass.type(o.clave);
    const boton = (await page.evaluateHandle(() =>
      [...document.querySelectorAll<HTMLElement>('button, input[type=submit], a')].find(b => /^\s*ingresar\s*$/i.test(b.textContent || (b as HTMLInputElement).value || '') && b.offsetParent !== null) ?? null)).asElement();
    if (!boton) throw new ErrorBanco('No encontré el botón «Ingresar» del formulario.', 'pagina_cambio');
    await Promise.all([page.waitForNavigation({ timeout: 45_000 }).catch(() => null), (boton as any).click()]);

    log('Revisando si el banco dejó entrar');
    for (let i = 0; i < 15 && !page.url().includes('/empresas/login/aceptado.asp'); i++) await esperar(1000);
    if (!page.url().includes('/empresas/login/aceptado.asp')) {
      const desafio = page.frames().some(f => /recaptcha\/.*bframe/.test(f.url()));
      const aviso = await page.evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 300)).catch(() => '');
      if (desafio) throw new ErrorBanco('El banco pidió «no soy un robot». No se intenta pasarlo.', 'desafio');
      throw new ErrorBanco(`El banco no dejó entrar. Texto en pantalla: ${aviso}`, 'no_entro');
    }
    entro = true;

    log('Abriendo Cuenta corriente → Saldos y movimientos');
    const menu = marco(page, 'leftFrame');
    if (!menu) throw new ErrorBanco('No encontré el menú izquierdo (leftFrame).', 'pagina_cambio');
    const ok = await menu.evaluate(() => {
      const a = [...document.querySelectorAll('a')].find(x => x.textContent?.trim() === 'Saldos y movimientos');   // el primero es Cuenta corriente
      if (a) (a as HTMLElement).click();
      return !!a;
    });
    if (!ok) throw new ErrorBanco('No encontré «Saldos y movimientos» en el menú.', 'pagina_cambio');

    let central: Frame | undefined;
    for (let i = 0; i < 30 && !central; i++) {
      const f = marco(page, 'central');
      if (f && await f.$('#movimientos-cuenta').catch(() => null)) central = f; else await esperar(1000);
    }
    if (!central) throw new ErrorBanco('No cargó la tabla de movimientos (#movimientos-cuenta).', 'pagina_cambio');
    // Las filas llegan después (POST CartolaLinea): esperar a que haya fechas o a que el banco diga 0 registros.
    await central.waitForFunction(() =>
      [...document.querySelectorAll('#movimientos-cuenta tbody td.data-date')].some(td => /\d{2}-\d{2}-\d{4}/.test(td.textContent || ''))
      || document.querySelector('#datos-cuenta')?.getAttribute('data-totalregistros-movimientos') === '0',
      { timeout: 30_000 }).catch(() => null);

    const totalRegistrosBanco = await central.evaluate(() => {
      const v = document.querySelector('#datos-cuenta')?.getAttribute('data-totalregistros-movimientos');
      return v && /^\d+$/.test(v) ? Number(v) : null;
    });

    // Más de una página: apretar «ver todos» (el mismo botón que usa una persona) y esperar a que estén todas las filas.
    const hayVerTodos = await central.evaluate(() => {
      const b = document.querySelector<HTMLElement>('#ver-todos');
      if (b && getComputedStyle(b).display !== 'none') { b.click(); return true; }
      return false;
    });
    if (hayVerTodos) {
      log(`Cargando todos los movimientos (${totalRegistrosBanco ?? '?'} según el banco)`);
      await central.waitForFunction((total: number | null) => {
        const n = document.querySelectorAll('#movimientos-cuenta tbody td.data-date').length;
        const verTodos = document.querySelector<HTMLElement>('#ver-todos');
        return total != null ? n >= total : (!!verTodos && getComputedStyle(verTodos).display === 'none' && n > 20);
      }, { timeout: 60_000 }, totalRegistrosBanco).catch(() => null);
    }

    const crudo = await central.evaluate(() => {
      const saldos: Record<string, string> = {};
      document.querySelectorAll('h5').forEach(h => {
        const t = h.textContent?.trim() || '';
        if (/^(Saldo contable|Saldo provisorio|Retenciones|Saldo disponible|Total cargos|Total abonos)$/i.test(t))
          saldos[t] = h.nextElementSibling?.textContent?.trim() || '';
      });
      const filas = [...document.querySelectorAll('#movimientos-cuenta tbody tr')].map(tr => {
        const celda = (s: string) => tr.querySelector(s)?.textContent?.replace(/\s+/g, ' ').trim() || '';
        const montos = [...tr.querySelectorAll('td.amount:not(.data-saldo)')].map(td => td.textContent?.trim() || '');
        return { fecha: celda('.data-date'), descripcion: celda('.data-description'), documento: celda('.data-document'), cargo: montos[0] || '', abono: montos[1] || '', saldo: celda('.data-saldo') };
      });
      return { saldos, filas, periodo: document.querySelector('.fechas-titulo')?.textContent?.replace(/\s+/g, ' ').trim() || '' };
    });

    const saldos: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(crudo.saldos)) saldos[k] = montoOpcional(v);
    const movimientos = crudo.filas
      .filter(f => fechaCl(f.fecha) && !/^SALDO INICIAL$/i.test(f.descripcion))   // «SALDO INICIAL» no es un movimiento (el banco no lo cuenta)
      .map(f => ({ fecha: fechaCl(f.fecha), descripcion: f.descripcion, documento: f.documento, cargo: montoCl(f.cargo), abono: montoCl(f.abono), saldo: montoOpcional(f.saldo) }));
    return { periodo: crudo.periodo, saldos, totalRegistrosBanco, movimientos };
  } finally {
    if (entro) {
      log('Cerrando la sesión del banco');
      const page = (await browser.pages())[0];
      await page?.goto(SALIR, { timeout: 20_000 }).catch(() => null);
      await esperar(1500);
    }
    await browser.close().catch(() => null);
    rmSync(perfil, { recursive: true, force: true });
  }
}
