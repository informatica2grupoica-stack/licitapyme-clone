// API local. Los datos se guardan en ordenes.json, no hay base de datos.
import http from 'node:http';
import fs from 'node:fs/promises';

const PUERTO = 4000;
const ARCHIVO = new URL('./ordenes.json', import.meta.url);

// ---------- Funciones listas para usar ----------

async function leerOrdenes() {
  return JSON.parse(await fs.readFile(ARCHIVO, 'utf8'));
}

async function guardarOrdenes(ordenes) {
  await fs.writeFile(ARCHIVO, JSON.stringify(ordenes, null, 2));
}

// Devuelve el JSON que envió el navegador.
async function leerCuerpo(req) {
  let texto = '';
  for await (const parte of req) texto += parte;
  return JSON.parse(texto);
}

// Ejemplo: responder(res, 400, { error: 'Falta el proveedor' });
function responder(res, codigo, datos) {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(datos));
}

// ---------- Rutas de la API ----------

async function api(req, res, ruta) {
  if (req.method === 'GET' && ruta === '/api/ordenes') {
    return responder(res, 200, await leerOrdenes());
  }

  // TAREA 4: POST /api/ordenes

  // TAREA 5: PUT /api/ordenes/:id/pagar

  return responder(res, 404, { error: 'Ruta no encontrada' });
}

// ---------- Servidor (no necesitas cambiar nada desde aquí) ----------

const PAGINAS = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/estilos.css': ['estilos.css', 'text/css'],
};

const servidor = http.createServer(async (req, res) => {
  const ruta = req.url.split('?')[0];
  try {
    if (ruta.startsWith('/api/')) return await api(req, res, ruta);
    const pagina = PAGINAS[ruta];
    if (!pagina) return responder(res, 404, { error: 'No encontrado' });
    const contenido = await fs.readFile(new URL(`./public/${pagina[0]}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': `${pagina[1]}; charset=utf-8`, 'Cache-Control': 'no-store' });
    res.end(contenido);
  } catch (error) {
    console.error(error);
    responder(res, 500, { error: 'Error en el servidor' });
  }
});

servidor.listen(PUERTO, () => console.log(`Abre http://localhost:${PUERTO}`));
