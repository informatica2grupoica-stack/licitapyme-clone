// Captura antes/después de los módulos internos de un negocio (skill licitank-ux-audit).
// Uso:  node scripts/ux-audit/capture.mjs before|after [negocioId]
// Entorno: UX_BASE (http://localhost:3100), UX_EMAIL, UX_PASS, PW_CORE (ruta a node_modules con playwright-core).
// Solo lee pantallas; no pulsa guardar/aprobar. Usar contra el Docker local, nunca contra producción.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

const modo = process.argv[2] === 'after' ? 'after' : 'before';
const negocio = process.argv[3] || '1844';
const BASE = process.env.UX_BASE || 'http://localhost:3100';
const EMAIL = process.env.UX_EMAIL || 'ux.audit@licitank.test';
const PASS = process.env.UX_PASS || readFileSync(process.env.UX_PASS_FILE, 'utf8');
const req = createRequire(path.join(process.env.PW_CORE || process.cwd(), 'x.js'));
const { chromium } = req('playwright-core');

const MODULOS = [
  ['resumen', 'resumen'], ['documentos', 'documentos'], ['lineas', 'items'], ['viabilidad', 'viabilidad'],
  ['preguntas', 'preguntas'], ['auditor', 'auditor_compra'], ['postulacion', 'postulacion'],
  // Negocio de prueba con 112 ítems (scripts/ux-audit/sembrar-negocio-100.mjs): el Auditor no debe crecer sin fin.
  ['auditor-112-items', 'auditor_compra', process.env.UX_NEGOCIO_100 || '1990'],
];
const VIEWPORTS = [{ w: 1280, h: 720 }, { w: 1440, h: 900 }];
const out = path.resolve('artifacts/ux-audit', modo);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const metricas = [];
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
  const login = await ctx.request.post(`${BASE}/api/auth/login`, { data: { email: EMAIL, password: PASS } });
  if (!login.ok()) throw new Error(`login ${login.status()}`);
  const page = await ctx.newPage();
  mkdirSync(path.join(out, `${vp.w}x${vp.h}`), { recursive: true });
  for (const [nombre, seccion, negocioMod] of MODULOS) {
    const url = `${BASE}/negocios/${negocioMod || negocio}?seccion=${seccion}${modo === 'after' ? '&ux=v2' : ''}`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(3500);
    // Cierra avisos flotantes que tapan la captura (no cambia datos).
    await page.keyboard.press('Escape').catch(() => {});
    const archivo = path.join(out, `${vp.w}x${vp.h}`, `${nombre}.png`);
    await page.screenshot({ path: archivo, fullPage: false });
    // Alto del contenedor que scrollea de verdad (el de la pantalla del negocio, con su cabecera) y del documento.
    const m = await page.evaluate(() => {
      const cont = document.querySelector('.negocio-ejecutivo')?.parentElement;
      return {
        scrollHeight: cont ? cont.scrollHeight : null, clientHeight: cont ? cont.clientHeight : null,
        docScrollHeight: document.documentElement.scrollHeight,
        menuLateralNegocio: !!document.querySelector('aside nav button[class*="w-full"]'),
        tabs: document.querySelectorAll('[role=tab]').length,
        filasTabla: document.querySelectorAll('.negocio-ejecutivo table tbody tr').length,
      };
    });
    metricas.push({ modo, viewport: `${vp.w}x${vp.h}`, modulo: nombre, url, ...m });
    console.log(modo, vp.w, nombre, m.scrollHeight, '/', m.clientHeight);
  }
  await ctx.close();
}
await browser.close();
writeFileSync(path.join(out, 'metricas.json'), JSON.stringify(metricas, null, 2));
