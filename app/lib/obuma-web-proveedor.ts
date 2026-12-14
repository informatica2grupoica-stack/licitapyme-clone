// app/lib/obuma-web-proveedor.ts
// Crear un proveedor EXTRANJERO en Obuma por LA WEB. La API (`proveedores.create`) no repite RUT: con el genérico 55.555.555-5
// responde OK con el id de otro proveedor y no crea nada (RanSun, Pantai — 14-dic-2026). El formulario web sí lo permite.
// Solo llena y envía; quien llama comprueba por API que haya quedado creado.
import puppeteer from 'puppeteer-core';
import { resolverChromium } from '@/app/lib/mp-descarga-browser';
import type { DatosCrearProveedorObuma } from '@/app/lib/obuma';

const BASE = 'https://app.obuma.cl/obuma2.0';

export async function crearExtranjeroEnLaWeb(d: DatosCrearProveedorObuma): Promise<void> {
  const rut = process.env.OBUMA_WEB_RUT;
  const clave = process.env.OBUMA_WEB_CLAVE;
  if (!rut || !clave) throw new Error('Falta el acceso web de Obuma para crear proveedores extranjeros. Avisa al administrador.');

  // Campo del formulario (atributo name) → valor. En las listas vale el código o el texto de la opción.
  const campos: Record<string, string | null | undefined> = {
    razon_social: d.razonSocial, nombre_fantasia: d.nombreFantasia, giro_comercial: d.giro, direccion: d.direccion, pais: d.pais,
    contacto: d.contacto, telefono: d.telefono, celular: d.celular, email: d.email, sitio_web: d.website, observacion: d.observacion,
    cuenta_contable: d.cuentaContable, forma_pago: d.formaPago, centro_costo: d.centroCosto,
    banco: d.bancoCuenta, nro_cuenta: d.nroCuenta, tipo_cuenta: d.tipoCuenta,
  };

  const { executablePath, args } = await resolverChromium();
  const browser = await puppeteer.launch({ args, executablePath, headless: true });
  try {
    const page = await browser.newPage();
    let aviso = '';
    page.on('dialog', dialogo => { aviso = dialogo.message(); void dialogo.accept(); });

    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForSelector('#idLogin', { timeout: 15_000 });
    await page.type('#idLogin', rut);
    await page.type('#idPassword', clave);
    await Promise.all([page.click('button[type=submit]'), page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => null)]);

    await page.goto(`${BASE}/mod-proveedores/proveedor-nuevo_cl1.php?rut=Extranjero`, { waitUntil: 'load', timeout: 30_000 });
    // Sin sesión esta página no trae el formulario: nunca se sigue a ciegas.
    await page.waitForSelector('form[action="proveedor-nuevo-ok.php"] [name="razon_social"]', { timeout: 15_000 });

    await page.evaluate(valores => {
      const formulario = document.querySelector('form[action="proveedor-nuevo-ok.php"]')!;
      for (const [nombre, valor] of Object.entries(valores)) {
        const campo = formulario.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${nombre}"]`);
        if (!campo || !valor) continue;
        if (campo instanceof HTMLSelectElement) {
          const buscado = valor.trim().toUpperCase();
          const opcion = [...campo.options].find(o => o.value === valor || o.text.trim().toUpperCase() === buscado);
          if (opcion) campo.value = opcion.value;
        } else campo.value = valor;
        campo.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, campos);

    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => null),
      page.click('form[action="proveedor-nuevo-ok.php"] input[type=submit]'),
    ]);
    if (aviso) console.warn('[obuma-web] aviso al crear proveedor extranjero:', aviso.slice(0, 200));
  } finally {
    await browser.close();
  }
}
