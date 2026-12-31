// app/lib/banco-security.ts
// Robot de Banco Security Empresas (docs/memoria/bancos.md, 2026-12-11). Lee, y desde el 2026-12-29 también deja transferencias
// esperando aprobación o pago (subirTransferencias, pedido del dueño). NUNCA paga ni autoriza.
// Dos lecturas, ambas entran con RUT y clave y cierran la sesión al terminar:
//  · leerTransferencias(): «Transferencias → Cartola de transferencias» (enviadas), mes en curso y anterior. Es la que usa la app:
//    trae el Asunto (ahí el equipo escribe la OC), el RUT del destinatario y el N.º de transacción.
//  · leerSecurity(): «Saldos y movimientos» del mes en curso (la usa solo el script de prueba).
//
// Reglas (decisión del dueño + límites del robot):
//  · UN solo intento de ingreso. Si el banco no deja entrar, se detiene: no reintenta (no bloquear el usuario).
//  · Navegador sin disfrazar (sin stealth). Si aparece un desafío «no soy un robot», se detiene y lo informa.
//  · Las lecturas abren SOLO «Cartola de transferencias» (autorizado por el dueño el 2026-12-14). Cierra la sesión siempre que haya entrado.
//  · subirTransferencias() solo aprieta el botón final si dice «Enviar a aprobación» o «Enviar a pago»; con «Pagar» o cualquier otro texto se detiene.
//  · No imprime ni devuelve la clave.
// Sin imports con «@/» a propósito: lo usan tanto la app como scripts/banco-security-prueba.mts (tsx).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer, { type Frame, type Page } from 'puppeteer-core';
import { dejaEsperando, opcionDeBanco, rutPlano, tipoEnSecurity, type CargadaSecurity } from './compras-robot-security-core';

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
  constructor(message: string, readonly tipo: 'no_entro' | 'desafio' | 'pagina_cambio' | 'detenido') { super(message); }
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

/** Entra al banco (un solo intento), ejecuta la lectura y SIEMPRE cierra la sesión y borra el perfil. */
async function conSesion<T>(o: OpcionesSecurity, leer: (page: Page, log: (t: string) => void) => Promise<T>): Promise<T> {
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
    return await leer(page, log);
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

export function leerSecurity(o: OpcionesSecurity): Promise<LecturaSecurity> {
  return conSesion(o, async (page, log) => {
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
  });
}

export interface TransferenciaSecurity {
  numero: string;   // N.º de transacción del banco (único)
  fecha: string;    // AAAA-MM-DD en que se hizo
  monto: number;
  nombre: string; rut: string; banco: string; cuenta?: string;
  asunto: string;   // lo que se escribió al transferir, p. ej. «ABONO 2 OC 4148»
}
export interface LecturaTransferencias { periodo: string; transferencias: TransferenciaSecurity[] }

/** Clic en el primer enlace con ese texto exacto dentro de un marco; espera a que aparezca. */
async function clicEnMarco(page: Page, nombre: string, texto: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const ok = await marco(page, nombre)?.evaluate((t: string) => {
      const a = [...document.querySelectorAll('a')].find(x => x.textContent?.trim() === t);
      if (a) (a as HTMLElement).click();
      return !!a;
    }, texto).catch(() => false);
    if (ok) return;
    await esperar(1000);
  }
  throw new ErrorBanco(`No encontré «${texto}» en el menú del banco.`, 'pagina_cambio');
}

/** Marco de la cartola de transferencias cuando ya tiene la grilla y no quedan consultas pendientes. */
async function marcoCartola(page: Page): Promise<Frame> {
  for (let i = 0; i < 45; i++) {
    for (const f of page.frames()) {
      const listo = await f.evaluate(() => {
        const $ = (window as any).jQuery;
        return !!$ && !!$('#sliderEnviadasMesE').data('kendoSlider') && $.active === 0 && $('.k-grid').first().data('kendoGrid')?.dataSource.total() != null;
      }).catch(() => false);
      if (listo) return f;
    }
    await esperar(1000);
  }
  throw new ErrorBanco('No cargó la cartola de transferencias.', 'pagina_cambio');
}

/** Cambia algo en la página que vuelve a consultar al banco y espera esa respuesta. */
async function consultar(page: Page, cambiar: () => Promise<unknown>): Promise<Frame> {
  const respuesta = page.waitForResponse(r => r.url().includes('ConsultarEnviadasEmpresas'), { timeout: 45_000 }).catch(() => null);
  await cambiar();
  if (!await respuesta) throw new ErrorBanco('El banco no respondió la consulta de transferencias.', 'pagina_cambio');
  await esperar(1500);
  return marcoCartola(page);
}

async function filasDelMes(f: Frame, anio: number, mes: number): Promise<TransferenciaSecurity[]> {
  const r = await f.evaluate(() => {
    const ds = (window as any).jQuery('.k-grid').first().data('kendoGrid').dataSource;
    const dos = (n: number) => String(n).padStart(2, '0');
    return {
      total: Number(ds.total()),
      filas: ds.data().toJSON().map((x: any) => {
        const d = new Date(x.Fecha);
        return {
          numero: String(x.NumeroTransaccion ?? ''), fecha: `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`, monto: Math.round(Number(x.Monto) || 0),
          nombre: String(x.NombreDestino ?? '').trim(), rut: String(x.RutDestino ?? '').trim(), banco: String(x.BancoDestino ?? '').trim(), cuenta: String(x.CuentaDestino ?? '').trim(),
          asunto: String(x.Asunto ?? '').replace(/\s+/g, ' ').trim(),
        };
      }) as TransferenciaSecurity[],
    };
  });
  if (r.filas.length < r.total) throw new ErrorBanco(`El banco dice ${r.total} transferencias y llegaron ${r.filas.length}.`, 'pagina_cambio');
  const prefijo = `${anio}-${String(mes).padStart(2, '0')}`;
  if (r.filas.some(x => !x.numero || !x.fecha.startsWith(prefijo))) throw new ErrorBanco(`La cartola no quedó en el mes ${prefijo}.`, 'pagina_cambio');
  return r.filas;
}

/**
 * Elige el mes en la cartola y lo lee completo. La página del banco a veces se recarga sola (visto en el VPS el 2026-12-14:
 * «detached Frame»); entonces se toma la página nueva y se repite ese mes, dentro de la misma sesión (no vuelve a entrar).
 */
async function leerMes(page: Page, anio: number, mes: number): Promise<TransferenciaSecurity[]> {
  for (let intento = 1; ; intento++) {
    try {
      let f = await marcoCartola(page);
      f = await consultar(page, () => f.evaluate((a: number, m: number) => {
        const s = (window as any).jQuery('#sliderEnviadasMesE').data('kendoSlider');
        const valor = new Date(a, m, 1).getTime();
        s.value(valor); s.trigger('change', { value: valor });
      }, anio, mes - 1));
      f = await consultar(page, () => f.evaluate(() => { (window as any).jQuery('.k-grid').first().data('kendoGrid').dataSource.pageSize(500); }));
      return await filasDelMes(f, anio, mes);
    } catch (e) {
      const recargo = e instanceof ErrorBanco ? e.tipo === 'pagina_cambio' : /detached|context was destroyed|Cannot find context/i.test(String((e as Error)?.message));
      if (!recargo || intento >= 3) throw e;
      await esperar(3000);
    }
  }
}

/** Transferencias enviadas del mes en curso y del anterior; con `desde` («2026-08»), todos los meses desde ese. */
export function leerTransferencias(o: OpcionesSecurity, desde?: string): Promise<LecturaTransferencias> {
  return conSesion(o, async (page, log) => {
    log('Abriendo Transferencias → Cartola de transferencias');
    await clicEnMarco(page, 'topFrame', 'Transferencias');
    return leerCartola(page, log, desde);
  });
}

/** Con el menú «Transferencias» ya abierto. */
async function leerCartola(page: Page, log: (t: string) => void, desde?: string): Promise<LecturaTransferencias> {
    await page.emulateTimezone('America/Santiago');   // las fechas se arman en hora de Chile aunque el servidor esté en UTC
    await clicEnMarco(page, 'leftFrame', 'Cartola de transferencias');

    const hoy = new Date(new Date().toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T'));
    const inicio = desde ? new Date(Number(desde.slice(0, 4)), Number(desde.slice(5, 7)) - 1, 1) : new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
    const nombreMes = (d: Date) => `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const transferencias: TransferenciaSecurity[] = [];
    let leido: Date | null = null;
    // Del mes actual hacia atrás.
    for (let d = new Date(hoy.getFullYear(), hoy.getMonth(), 1); d >= inicio; d = new Date(d.getFullYear(), d.getMonth() - 1, 1)) {
      log(`Leyendo ${nombreMes(d)}`);
      try {
        const mes = await leerMes(page, d.getFullYear(), d.getMonth() + 1);
        transferencias.unshift(...mes);
        leido = d;
        if (desde) { log(`  ${mes.length} transferencias`); await esperar(3000); }
      } catch (e) {
        // Carga hacia atrás: si el banco no entrega un mes viejo, se guarda lo que sí entregó.
        if (!desde || !leido) throw e;
        log(`  No se pudo leer ${nombreMes(d)} (${(e as Error).message}). Me detengo y guardo lo anterior.`);
        break;
      }
    }
    return { periodo: `Transferencias ${nombreMes(leido ?? inicio)} a ${nombreMes(hoy)}`, transferencias };
}

/** Los avisos del banco traen pegados la «×», el título y el botón de la ventanita. */
const limpio = (t: string) => t.replace(/^\s*×?\s*(Transferencias en Línea)?\s*/i, '').replace(/\s*Cerrar\s*$/i, '');

export interface DestinoTransferencia { nombre: string; rut: string; cuenta: string; banco: string; tipo: string; correo: string; comentario: string }
/** De quiénes interesa ver las transferencias. Las pendientes se miran todas; las pagadas, solo las de estas cuentas o RUT. */
export interface BuscarCargadas { cuentas: string[]; ruts: string[]; /** Operaciones que hay que leer aunque ya estén pagadas y sean de otra cuenta. */ numeros?: string[]; /** Cuentas que ya están en el historial. Si viene, se lee además un pago de cada cuenta que falte. */ conocidas?: Set<string> }
const HISTORIAL_POR_VEZ = 60;   // cada detalle demora: la primera vez puede quedar para la siguiente
const DIAS_CARGADAS = 175, DIAS_PAGADAS = 60;   // el banco deja consultar hasta 6 meses

/** «Estado de transferencias»: lo que está cargado y espera pago, y lo ya pagado. Solo consulta. Si algo no calza, lanza error: nunca devuelve una lista a medias. */
async function leerCargadas(page: Page, b: BuscarCargadas): Promise<CargadaSecurity[]> {
  const dia = (hace: number) => { const [a, m, d] = new Date(Date.now() - hace * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' }).split('-'); return `${d}/${m}/${a}`; };
  const desde = dia(DIAS_CARGADAS), hasta = dia(0), iso = (t: string) => t.replace(/(\d{2})\/(\d{2})\/(\d{4})/, '$3-$2-$1'), corte = iso(dia(DIAS_PAGADAS));
  const falla = () => new ErrorBanco('No pude leer «Estado de transferencias» en Security. No se cargó nada.', 'pagina_cambio');
  const hasta40 = async (listo: (f: Frame) => Promise<boolean>) => {
    for (let i = 0; i < 40; i++) { await esperar(1000); const f = marco(page, 'mainFrame'); if (f && await listo(f).catch(() => false)) return f; }
    throw falla();
  };
  await clicEnMarco(page, 'leftFrame', 'Estado de transferencias');
  const f1 = await hasta40(f => f.evaluate(() => !!document.querySelector('[name=txtFechaDesde]') && !/Desplegando/.test(document.body.innerText)));
  await f1.evaluate((d, h) => {
    (document.querySelector('[name=txtFechaDesde]') as HTMLInputElement).value = d; (document.querySelector('[name=txtFechaHasta]') as HTMLInputElement).value = h;
    ([...document.querySelectorAll('a')].find(a => /validaForm/.test(a.getAttribute('onclick') ?? '')) as HTMLElement).click();
  }, desde, hasta);
  const f = await hasta40(x => x.evaluate((d, h) => document.readyState === 'complete' && /Desplegando/.test(document.body.innerText) && document.body.innerText.includes(d) && document.body.innerText.includes(h), desde, hasta));
  const filas = await f.evaluate(() => {
    const titulos = [...document.querySelectorAll('.MarcoTit1')];
    return [...document.querySelectorAll('table.Grid')].flatMap(t => {
      const titulo = titulos.filter(x => x.compareDocumentPosition(t) & 4).pop()?.textContent?.trim() ?? '';
      return [...(t as HTMLTableElement).rows].slice(1).map(r => ({ titulo, url: r.querySelector('a')?.href ?? '', c: [...r.cells].map(x => x.innerText.trim()) }));
    });
  });
  const leidas = filas.map(r => ({ espera: /Aprobaci/i.test(r.titulo) ? 'aprobacion' as const : /Pago/i.test(r.titulo) ? 'pago' as const : undefined, url: r.url, numero: r.c[0], cuenta: soloNumeros(r.c[2] ?? '').replace(/^0+/, ''), monto: montoCl(r.c[3]), fecha: `${iso(r.c[4] ?? '')} ${r.c[5]}`,
    estado: /Pendientes/i.test(r.titulo) ? 'PENDIENTE' as const : /Pagadas/i.test(r.titulo) ? 'PAGADA' as const : /Eliminadas|Expiradas/i.test(r.titulo) ? null : undefined }));
  if (leidas.some(r => r.estado === undefined || !r.url || !/^\d+$/.test(r.numero) || !r.monto || !/^\d{4}-\d{2}-\d{2} \d/.test(r.fecha))) throw falla();

  // El RUT, la OC y quién la creó están en el detalle de cada una.
  const detalles = async (l: typeof leidas) => {
    const out: CargadaSecurity[] = [];
    for (let i = 0; i < l.length; i += 4) {
      const d = await f.evaluate(urls => Promise.all(urls.map(async u => {
        const doc = new DOMParser().parseFromString(new TextDecoder(document.characterSet).decode(await (await fetch(u, { credentials: 'include' })).arrayBuffer()), 'text/html');
        const v = (t: string) => [...doc.querySelectorAll('tr')].find(r => !r.querySelector('table') && r.cells[0]?.textContent?.trim().startsWith(t))?.cells[1]?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
        return { rut: v('RUT destinatario'), referencia: v('Referencia'), creadaPor: v('Creada por'), monto: v('Monto a Transferir'), nombre: v('Nombre destinatario'), bancoDestino: v('Banco'), tipoCuenta: v('Tipo de Cuenta') };
      })), l.slice(i, i + 4).map(x => x.url));
      d.forEach((x, k) => { const r = l[i + k]; if (!x.rut || montoCl(x.monto) !== r.monto) throw falla(); out.push({ ...(r.estado === 'PENDIENTE' && r.espera ? { espera: r.espera } : {}), numero: r.numero, fecha: r.fecha, monto: r.monto, estado: r.estado!, cuenta: r.cuenta, rut: x.rut, referencia: x.referencia, creadaPor: x.creadaPor, nombre: x.nombre, bancoDestino: x.bancoDestino, tipoCuenta: x.tipoCuenta }); });
    }
    return out;
  };
  const filasPend = leidas.filter(r => r.estado === 'PENDIENTE'), pendientes = await detalles(filasPend), ruts = new Set(b.ruts.map(rutPlano));
  const cuentas = new Set([...b.cuentas.map(c => soloNumeros(c).replace(/^0+/, '')), ...filasPend.filter((_, i) => ruts.has(rutPlano(pendientes[i].rut))).map(r => r.cuenta)]);
  const pagadas = leidas.filter(r => r.estado === 'PAGADA' && (cuentas.has(r.cuenta) || b.numeros?.includes(r.numero))), recientes = pagadas.filter(r => r.fecha >= corte || b.numeros?.includes(r.numero));
  // De una cuenta sin pagos recientes, el último que haya: prueba que la cuenta es de ese RUT. La lista viene de la más nueva a la más vieja.
  const antiguas = pagadas.filter((r, i) => !recientes.some(x => x.cuenta === r.cuenta) && pagadas.findIndex(x => x.cuenta === r.cuenta) === i);
  const out = [...pendientes, ...await detalles([...recientes, ...antiguas])];
  if (b.conocidas) {
    const porCuenta = new Map(leidas.filter(r => r.estado === 'PAGADA' && r.cuenta && !cuentas.has(r.cuenta) && !b.conocidas!.has(r.cuenta)).reverse().map(r => [r.cuenta, r]));   // queda la más nueva
    const faltan = [...porCuenta.values()].slice(0, HISTORIAL_POR_VEZ);
    // Es solo historial: si un detalle no se puede leer, no se pierde la revisión.
    for (let i = 0; i < faltan.length; i += 4) out.push(...await detalles(faltan.slice(i, i + 4)).catch(() => []));
  }
  return out;
}

/** Solo mira lo que hay cargado y pagado en el banco y, en el mismo ingreso, lee la cartola (`lectura`; null = no se pudo, y no se pierde la revisión). */
export function verCargadas(o: OpcionesSecurity, b: BuscarCargadas): Promise<{ cargadas: CargadaSecurity[]; lectura: LecturaTransferencias | null }> {
  return conSesion(o, async (page, log) => {
    page.on('dialog', x => { x.dismiss().catch(() => {}); });
    log('Mirando lo que ya está cargado');
    await clicEnMarco(page, 'topFrame', 'Transferencias');
    const cargadas = await leerCargadas(page, b);
    log('Abriendo la Cartola de transferencias');
    return { cargadas, lectura: await leerCartola(page, log).catch(e => { console.error('[banco][cartola]', String((e as Error)?.message ?? e).slice(0, 200)); return null; }) };
  });
}

export interface AvisosSubida {
  /** Con lo que ya hay en el banco, dice qué montos cargar (ninguno = ya está todo). Si lanza error, no se carga nada. */
  decidir: (cargadas: CargadaSecurity[]) => Promise<number[]>;
  /** Lo que quedó en el banco después de cargar; null = no se pudo volver a mirar. */
  alFinal: (cargadas: CargadaSecurity[] | null) => Promise<void>;
  empieza: (i: number) => Promise<void>;
  /** Se llama justo antes del clic final; si falla, no se envía. */
  antesDeEnviar: (i: number) => Promise<void>;
  enviada: (i: number, operacion: string | null) => Promise<void>;
}
const EN_FORMULARIO = '#no-preestablecidas-tab ';
const soloNumeros = (t: string) => t.replace(/\D/g, '');

/** Mira lo que ya hay en el banco, carga una transferencia por cada monto que falta y la deja esperando en el banco. No paga: si el banco ofrece otro botón, se detiene sin enviar. */
export function subirTransferencias(o: OpcionesSecurity, d: DestinoTransferencia, buscar: BuscarCargadas, avisos: AvisosSubida): Promise<void> {
  return conSesion(o, async (page, log) => {
    let alerta = '';
    page.on('dialog', x => { alerta = x.message(); x.dismiss().catch(() => {}); });
    const cuenta = soloNumeros(d.cuenta).replace(/^0+/, ''), rut = d.rut.replace(/[^0-9k]/gi, '').toUpperCase();
    // «Transferencias» se aprieta una sola vez: repetirlo recarga el menú y cierra el formulario ya abierto (pasó en el banco real, 2026-12-29).
    await clicEnMarco(page, 'topFrame', 'Transferencias');
    log('Mirando lo que ya está cargado');
    const montos = await avisos.decidir(await leerCargadas(page, buscar));
    if (!montos.length) return;
    alerta = '';
    for (const [i, monto] of montos.entries()) {
      await avisos.empieza(i);
      log('Abriendo Transferir en línea a terceros');
      await clicEnMarco(page, 'leftFrame', 'Transferir en línea a terceros');
      const f = await formularioVacio(page);

      log('Llenando la transferencia');
      const opciones = await f.$$eval(EN_FORMULARIO + '#destinatario-banco option', os => os.map(x => x.textContent ?? ''));
      const banco = opcionDeBanco(d.banco, opciones), tipo = tipoEnSecurity(d.tipo);
      if (banco == null) throw new ErrorBanco(`No pude reconocer el banco «${d.banco}» en la lista de Security. Carga este pago a mano.`, 'detenido');
      if (!tipo) throw new ErrorBanco(`No pude reconocer el tipo de cuenta «${d.tipo}». Carga este pago a mano.`, 'detenido');
      const quedo = await f.evaluate((en, v, iBanco, codTipo) => {
        const campo = (id: string) => document.querySelector(en + '#' + id) as HTMLInputElement;
        for (const [id, valor] of v) {
          const c = campo(id);
          c.focus(); c.value = valor;
          for (const e of [new Event('input', { bubbles: true }), new KeyboardEvent('keyup', { bubbles: true }), new Event('change', { bubbles: true })]) c.dispatchEvent(e);
          c.blur();
        }
        const b = document.querySelector(en + '#destinatario-banco') as HTMLSelectElement;
        b.selectedIndex = iBanco; b.dispatchEvent(new Event('change', { bubbles: true }));
        const t = document.querySelector(en + `input[name="tipo-cuenta"][value="${codTipo}"]`) as HTMLInputElement | null;
        t?.click();
        return { ...Object.fromEntries(v.map(([id]) => [id, campo(id).value])), banco: b.selectedIndex, tipo: !!t?.checked } as Record<string, unknown>;
      }, EN_FORMULARIO, [['destinatario-nombre', d.nombre], ['destinatario-rut', rut], ['destinatario-cuenta', cuenta], ['Email', d.correo], ['Comentario', d.comentario.slice(0, 70).trim()], ['Monto', String(monto)]], banco, tipo);
      if (soloNumeros(String(quedo.Monto)) !== String(monto) || quedo['destinatario-cuenta'] !== cuenta || String(quedo['destinatario-rut']).replace(/[^0-9k]/gi, '').toUpperCase() !== rut
        || quedo['destinatario-nombre'] !== d.nombre || quedo.Email !== d.correo || quedo.Comentario !== d.comentario.slice(0, 70).trim() || quedo.banco !== banco || !quedo.tipo)
        throw new ErrorBanco('El formulario del banco no aceptó los datos. No se envió nada.', 'detenido');
      await quieto(f);

      log('Pasando al paso 2');
      await f.$eval(EN_FORMULARIO + '#enviar-paso-1', a => (a as HTMLElement).click());
      const boton = await resultado(f, () => alerta, '#enviar-paso-2', 45);
      if (boton.error) throw new ErrorBanco(`El banco no aceptó la transferencia: ${limpio(boton.error)}`, 'detenido');
      if (!boton.texto) throw new ErrorBanco('El banco no mostró el paso 2. No se envió nada.', 'detenido');
      await quieto(f);   // el banco pregunta el rol del usuario y recién ahí rotula el botón
      const antes = await resultado(f, () => alerta, '#enviar-paso-2', 1);
      if (antes.error) throw new ErrorBanco(`El banco no aceptó la transferencia: ${limpio(antes.error)}`, 'detenido');
      const paso2 = await f.evaluate(en => ({ clave: !!(document.querySelector(en + '#clave-dinamica') as HTMLElement | null)?.offsetParent, boton: (document.querySelector(en + '#enviar-paso-2')?.textContent ?? '').trim(), texto: (document.querySelector(en + '#container-paso-2') as HTMLElement | null)?.innerText ?? '' }), EN_FORMULARIO);
      if (!dejaEsperando(paso2.boton)) throw new ErrorBanco(/^pagar$/i.test(paso2.boton)
        ? 'Con el usuario del servidor el banco muestra «Pagar», que transfiere la plata de inmediato. El robot se detuvo sin enviar nada: hace falta un usuario del banco sin poder de firma.'
        : `El banco muestra «${paso2.boton.slice(0, 40)}» en vez de «Enviar a aprobación» o «Enviar a pago». El robot se detuvo sin enviar nada.`, 'detenido');
      if (paso2.clave) throw new ErrorBanco('El banco pide una clave dinámica. El robot se detuvo sin enviar nada.', 'detenido');
      // Lo que el banco va a enviar tiene que ser lo pedido.
      const visto = (paso2.texto.match(/[\d.,-]+/g) ?? []).map(x => soloNumeros(x.replace(/,0{1,2}$/, '')).replace(/^0+/, ''));
      if (!visto.includes(String(monto)) || !visto.includes(cuenta)) throw new ErrorBanco('En el paso 2 el banco no muestra la misma cuenta y el mismo monto. El robot se detuvo sin enviar nada.', 'detenido');

      await avisos.antesDeEnviar(i);
      log(/pago$/i.test(paso2.boton) ? 'Enviando a pago' : 'Enviando a aprobación');
      await f.$eval(EN_FORMULARIO + '#enviar-paso-2', a => (a as HTMLElement).click());
      const fin = await resultado(f, () => alerta, '#comprobante', 60);
      const malo = fin.error || (/no se ha podido|no se pudo|rechazad|error/i.test(fin.texto ?? '') ? fin.texto!.slice(0, 200) : '');
      if (malo || !fin.texto) throw new ErrorBanco(`Se apretó «${paso2.boton}» y el banco no confirmó${malo ? `: ${malo}` : ''}. Mira en Security si se cargó antes de repetirla.`, 'detenido');
      await avisos.enviada(i, /(?:transacci[oó]n|operaci[oó]n|comprobante)\D{0,25}(\d{5,})/i.exec(fin.texto)?.[1] ?? null);
    }
    await avisos.alFinal(await leerCargadas(page, buscar).catch(() => null));
  });
}

/** El marco del formulario recién abierto, en el paso 1 y sin datos. Tiene que seguir igual en dos miradas seguidas: el banco a veces recarga. */
async function formularioVacio(page: Page): Promise<Frame> {
  let visto: Frame | null = null;
  for (let i = 0; i < 30; i++) {
    await esperar(1000);
    let ahora: Frame | null = null;
    for (const f of page.frames()) {
      const listo = await f.evaluate(en => {
        const m = document.querySelector(en + '#Monto') as HTMLInputElement | null, c = document.querySelector(en + '#destinatario-cuenta') as HTMLInputElement | null;
        return !!m?.offsetParent && !m.value && !!c && !c.value && !(document.querySelector(en + '#destinatario-banco') as HTMLSelectElement).disabled && (window as any).jQuery?.active === 0;
      }, EN_FORMULARIO).catch(() => false);
      if (listo) ahora = f;
    }
    if (ahora && ahora === visto) return ahora;
    visto = ahora;
  }
  throw new ErrorBanco('No se abrió el formulario de transferencias del banco. No se envió nada.', 'pagina_cambio');
}

/** Espera a que el banco termine sus consultas. */
async function quieto(f: Frame) {
  await esperar(700);
  await f.waitForFunction(() => (window as any).jQuery.active === 0, { timeout: 30_000 }).catch(() => { throw new ErrorBanco('El banco no terminó de responder. No se envió nada.', 'detenido'); });
}

/** Lo primero que aparezca: el elemento esperado con texto, o un aviso de error del banco. */
async function resultado(f: Frame, alerta: () => string, espera: string, segundos: number): Promise<{ texto?: string; error?: string }> {
  for (let i = 0; i < segundos * 2; i++) {
    await esperar(500);
    if (alerta()) return { error: alerta().slice(0, 250) };
    const r = await f.evaluate((en, sel) => {
      const ver = (e: Element | null) => e && (e as HTMLElement).offsetParent !== null ? (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim() : '';
      const modal = [...document.querySelectorAll('.modal')].filter(m => getComputedStyle(m).display !== 'none').map(m => (m as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).find(Boolean);
      return { texto: ver(document.querySelector(en + sel)), error: modal || (document.querySelector(en + '.form-group.has-error') ? 'marcó un dato en rojo.' : '') };
    }, EN_FORMULARIO, espera).catch(() => ({ texto: '', error: '' }));
    if (r.error) return { error: r.error.slice(0, 250) };
    if (r.texto) return { texto: r.texto };
  }
  return {};
}
