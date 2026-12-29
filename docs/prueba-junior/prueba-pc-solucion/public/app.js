let ordenes = [];

// ---------- Funciones listas para usar ----------

// pesos(100000) devuelve "$100.000"
function pesos(monto) {
  return '$' + monto.toLocaleString('es-CL');
}

// Agrega una celda con texto a una fila de la tabla.
function agregarCelda(fila, texto) {
  const celda = document.createElement('td');
  celda.textContent = texto;
  fila.append(celda);
  return celda;
}

// ---------- Pantalla ----------

async function cargarOrdenes() {
  const respuesta = await fetch('/api/ordenes');
  ordenes = await respuesta.json();
  mostrar();
}

function mostrar() {
  // TAREA 1
  let porPagar = 0;
  for (const orden of ordenes) {
    if (orden.estado === 'pendiente') porPagar += orden.neto;
  }
  document.querySelector('#por-pagar').textContent = pesos(porPagar);

  // TAREA 3
  const filtro = document.querySelector('#filtro').value;
  const visibles = ordenes.filter((o) => filtro === 'todas' || o.estado === filtro);
  const filas = document.querySelector('#filas');
  filas.innerHTML = '';
  for (const orden of visibles) {
    const fila = document.createElement('tr');
    agregarCelda(fila, orden.id);
    agregarCelda(fila, orden.proveedor);
    // TAREA 2
    const iva = Math.round(orden.neto * 0.19);
    agregarCelda(fila, pesos(orden.neto));
    agregarCelda(fila, pesos(iva));
    agregarCelda(fila, pesos(orden.neto + iva));
    agregarCelda(fila, orden.estado);
    // TAREA 5
    const acciones = agregarCelda(fila, '');
    if (orden.estado === 'pendiente') {
      const boton = document.createElement('button');
      boton.textContent = 'Marcar pagada';
      boton.addEventListener('click', () => enviar(`/api/ordenes/${orden.id}/pagar`, 'PUT'));
      acciones.append(boton);
    }
    filas.append(fila);
  }
}

// Envía un cambio a la API, muestra el error si lo hay y actualiza la pantalla.
async function enviar(ruta, metodo, datos) {
  const respuesta = await fetch(ruta, { method: metodo, body: JSON.stringify(datos) });
  const resultado = await respuesta.json();
  document.querySelector('#mensaje').textContent = respuesta.ok ? '' : resultado.error;
  if (respuesta.ok) await cargarOrdenes();
  return respuesta.ok;
}

document.querySelector('#filtro').addEventListener('change', mostrar);

document.querySelector('#formulario').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  // TAREA 4
  const proveedor = document.querySelector('#proveedor').value;
  const neto = Number(document.querySelector('#neto').value);
  const guardada = await enviar('/api/ordenes', 'POST', { proveedor, neto });
  if (guardada) evento.target.reset();
});

cargarOrdenes();
