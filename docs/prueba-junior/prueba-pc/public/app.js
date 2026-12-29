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
  // TAREA 1: este monto está malo. Debe sumar solo las órdenes pendientes.
  let porPagar = 0;
  for (const orden of ordenes) {
    porPagar += orden.neto;
  }
  document.querySelector('#por-pagar').textContent = pesos(porPagar);

  // TAREA 3: mostrar solo las órdenes del estado elegido en #filtro.
  const filas = document.querySelector('#filas');
  filas.innerHTML = '';
  for (const orden of ordenes) {
    const fila = document.createElement('tr');
    agregarCelda(fila, orden.id);
    agregarCelda(fila, orden.proveedor);
    // TAREA 2: agregar neto, IVA, total y estado.
    // TAREA 5: agregar el botón «Marcar pagada» en las pendientes.
    filas.append(fila);
  }
}

document.querySelector('#formulario').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  // TAREA 4: enviar la orden nueva a la API y actualizar la pantalla.
});

cargarOrdenes();
