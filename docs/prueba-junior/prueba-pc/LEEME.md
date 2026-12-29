# Prueba práctica: órdenes de compra

Tienes **60 minutos**. Es una página chica que muestra órdenes de compra. Ya funciona, pero está incompleta y debes terminarla.

## Cómo empezar

Necesitas Node.js 20 o superior. No hay que instalar nada más.

1. Abre esta carpeta en VS Code.
2. Abre la terminal (menú Terminal > Nuevo terminal) y escribe:

   ```
   node --watch servidor.js
   ```

3. Abre http://localhost:4000 en el navegador.

El servidor se reinicia solo cuando guardas `servidor.js`. Si cambias la página, recarga el navegador.

## Archivos que vas a tocar

- `servidor.js`: la API. Lee y guarda los datos en `ordenes.json`.
- `public/app.js`: lo que hace la página.

El HTML y los estilos ya están listos. En el código hay comentarios `TAREA` que marcan dónde va cada cosa.

## Tareas

### 1. Corregir un error (5 min, 10 puntos)
«Neto por pagar» suma todas las órdenes. Debe sumar solo las **pendientes**. Con los datos iniciales, el resultado correcto es **$180.000**.

### 2. Completar la tabla (10 min, 20 puntos)
Muestra el neto, el IVA (19% del neto, redondeado), el total (neto + IVA) y el estado de cada orden. Los montos van como `$100.000`.

### 3. Filtrar por estado (10 min, 15 puntos)
Al cambiar la lista «Estado», la tabla muestra solo las órdenes de ese estado. «Neto por pagar» no cambia con el filtro.

### 4. Agregar una orden (20 min, 35 puntos)
**En la API**, crea `POST /api/ordenes`, que recibe `{ "proveedor": "...", "neto": 50000 }`:
- El proveedor es obligatorio y el neto debe ser un número entero mayor que 0. Si algo está mal, responde código 400 con `{ "error": "..." }` y no guarda nada.
- Si está bien, guarda la orden con un `id` nuevo y estado `pendiente`, y responde código 201 con la orden creada.

**En la página**, haz que el formulario use esa ruta:
- Si se guardó, la orden aparece en la tabla sin recargar y el formulario queda vacío.
- Si hubo un error, se muestra en `#mensaje`.

### 5. Marcar como pagada (10 min, 20 puntos)
**En la API**, crea `PUT /api/ordenes/:id/pagar` (por ejemplo, `/api/ordenes/3/pagar`):
- Cambia el estado a `pagada`, lo guarda y responde la orden.
- Si la orden no existe, responde 404. Si ya estaba pagada, responde 409.

**En la página**, pon un botón «Marcar pagada» solo en las órdenes pendientes. Al usarlo, la pantalla se actualiza.

## Reglas

- Haz las tareas en orden. Si no alcanzas a terminar, entrega lo que tengas: cada tarea suma por separado.
- Puedes buscar en internet y en la documentación. No uses ChatGPT, Copilot ni otra IA.
- No instales librerías.
- Si dejas algo a medias, escribe un comentario con lo que ibas a hacer.

Al terminar, avisa y deja el proyecto abierto. Te pediremos que expliques en 5 minutos lo que hiciste.
