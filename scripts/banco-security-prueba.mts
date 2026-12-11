// scripts/banco-security-prueba.mts
// PRUEBA ÚNICA: ¿Banco Security deja entrar a un navegador automático? (docs/memoria/bancos.md, 2026-12-11)
//
// Lo corre una persona en su PC, mirando la ventana:   npx tsx scripts/banco-security-prueba.mts
// Lee SECURITY_RUT y SECURITY_CLAVE de .env.local (git lo ignora). Nunca los imprime.
//
// Reglas de la prueba:
//  · Navegador automático SIN disfrazar (sin plugin stealth): si el reCAPTCHA del banco lo rechaza, la prueba termina ahí.
//  · UN solo intento de ingreso. Si falla, no reintenta (para no bloquear el usuario).
//  · Solo lee «Saldos y movimientos». Nunca abre Transferencias ni pagos. Cierra la sesión al final.
//  · No guarda nada: solo muestra en pantalla lo que encontró.
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer, { type Frame, type Page } from 'puppeteer-core';

for (const l of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
}
const RUT = process.env.SECURITY_RUT || '';
const CLAVE = process.env.SECURITY_CLAVE || '';
if (!RUT || !CLAVE) { console.error('Falta SECURITY_RUT o SECURITY_CLAVE en .env.local'); process.exit(1); }

const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  `${process.env.LOCALAPPDATA || ''}\\Google\\Chrome\\Application\\chrome.exe`,
].find(p => existsSync(p));
if (!CHROME) { console.error('No encontré Chrome instalado.'); process.exit(1); }

const INGRESO = 'https://www.bancosecurity.cl/empresas/ingreso-clientes/';
const SALIR = 'https://www.bancosecurity.cl/empresas/login/salir_menu.asp';
const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));
const paso = (t: string) => console.log(`\n▶ ${t}`);

function marco(page: Page, nombre: string): Frame | undefined {
  return page.frames().find(f => f.name() === nombre);
}

const perfil = mkdtempSync(join(tmpdir(), 'licitank-banco-'));   // perfil limpio, se borra al final
const browser = await puppeteer.launch({ executablePath: CHROME, headless: false, userDataDir: perfil, defaultViewport: null });
let entro = false;
try {
  const page = (await browser.pages())[0] ?? await browser.newPage();

  paso('Abriendo la página de ingreso');
  await page.goto(INGRESO, { waitUntil: 'networkidle2', timeout: 60_000 });

  paso('Escribiendo RUT y clave (un solo intento)');
  const rut = await page.waitForSelector('#lrut', { visible: true, timeout: 20_000 }).catch(() => null);
  if (!rut) throw new Error('No apareció el campo RUT (#lrut). La página de ingreso cambió o recordó otro usuario.');
  await rut.type(RUT);
  const pass = await page.waitForSelector('#lpass', { visible: true, timeout: 10_000 });
  await pass!.type(CLAVE);
  const boton = await page.evaluateHandle(() =>
    [...document.querySelectorAll<HTMLElement>('button, input[type=submit], a')].find(b => /^\s*ingresar\s*$/i.test(b.textContent || (b as HTMLInputElement).value || '') && b.offsetParent !== null) ?? null);
  const el = boton.asElement();
  if (!el) throw new Error('No encontré el botón «Ingresar» del formulario.');
  await Promise.all([
    page.waitForNavigation({ timeout: 45_000 }).catch(() => null),
    (el as any).click(),
  ]);

  paso('Revisando si el banco dejó entrar');
  for (let i = 0; i < 15 && !page.url().includes('/empresas/login/aceptado.asp'); i++) await esperar(1000);
  if (!page.url().includes('/empresas/login/aceptado.asp')) {
    const desafio = page.frames().some(f => /recaptcha\/.*bframe/.test(f.url()));
    const aviso = await page.evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 300)).catch(() => '');
    console.log('\n✖ NO ENTRÓ.');
    console.log(`  Página: ${page.url().split('?')[0]}`);
    console.log(`  ¿Desafío «no soy un robot» visible?: ${desafio ? 'SÍ' : 'no'}`);
    console.log(`  Texto en pantalla: ${aviso}`);
    console.log('  Conclusión: el banco no acepta el ingreso automático. No se reintenta.');
    process.exitCode = 2;
  } else {
    entro = true;
    console.log('✔ Entró.');

    paso('Abriendo Cuenta corriente → Saldos y movimientos');
    const menu = marco(page, 'leftFrame');
    if (!menu) throw new Error('No encontré el menú izquierdo (leftFrame).');
    const ok = await menu.evaluate(() => {
      const a = [...document.querySelectorAll('a')].find(x => x.textContent?.trim() === 'Saldos y movimientos');
      if (a) (a as HTMLElement).click();
      return !!a;
    });
    if (!ok) throw new Error('No encontré «Saldos y movimientos» en el menú.');

    let central: Frame | undefined;
    for (let i = 0; i < 30; i++) {
      central = marco(page, 'central');
      if (central && await central.$('#movimientos-cuenta').catch(() => null)) break;
      central = undefined; await esperar(1000);
    }
    if (!central) throw new Error('No cargó la tabla de movimientos (#movimientos-cuenta).');

    const datos = await central.evaluate(() => {
      const saldos: Record<string, string> = {};
      document.querySelectorAll('h5').forEach(h => {
        const t = h.textContent?.trim() || '';
        if (/^(Saldo contable|Saldo provisorio|Retenciones|Saldo disponible|Total cargos|Total abonos)$/i.test(t))
          saldos[t] = h.nextElementSibling?.textContent?.trim() || '';
      });
      const filas = [...document.querySelectorAll('#movimientos-cuenta tbody tr')].map(tr => {
        const c = (s: string) => tr.querySelector(s)?.textContent?.replace(/\s+/g, ' ').trim() || '';
        const montos = [...tr.querySelectorAll('td.amount')].map(td => td.textContent?.trim() || '');
        return { fecha: c('.data-date'), descripcion: c('.data-description'), documento: c('.data-document'), cargo: montos[0] || '', abono: montos[1] || '', saldo: c('.data-saldo') };
      });
      const rango = document.querySelector('.fechas-titulo')?.textContent?.trim() || '';
      return { saldos, filas, rango };
    });

    paso('Resultado');
    console.log('  Período:', datos.rango);
    for (const [k, v] of Object.entries(datos.saldos)) console.log(`  ${k}: ${v}`);
    console.log(`  Movimientos leídos: ${datos.filas.length}`);
    for (const f of datos.filas.slice(0, 5))
      console.log(`   ${f.fecha} | ${f.descripcion.slice(0, 60)} | cargo ${f.cargo || '-'} | abono ${f.abono || '-'}`);
    if (datos.filas.length > 5) console.log('   …');
  }
} catch (e) {
  console.log(`\n✖ La prueba se detuvo: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  if (entro) {
    paso('Cerrando la sesión del banco');
    const page = (await browser.pages())[0];
    await page?.goto(SALIR, { timeout: 20_000 }).catch(() => null);
    await esperar(2000);
  }
  await browser.close();
  rmSync(perfil, { recursive: true, force: true });
}
