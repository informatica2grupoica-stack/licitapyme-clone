# Pauta de la prueba práctica

**No entregar al postulante.** Esta carpeta tiene una solución posible; hay otras igual de válidas.

## Corrección (unos 10 minutos)

Antes de empezar, vuelve a copiar el `ordenes.json` original: el postulante lo habrá cambiado al probar.

| Tarea | Qué revisar | Puntos |
|---|---|---|
| 1 | «Neto por pagar» muestra $180.000 | 10 |
| 2 | La orden 1 muestra $100.000, $19.000, $119.000 y «pendiente» | 15 |
| 2 | Agregar una orden de $99.999 muestra IVA $19.000 y total $118.999, sin decimales (si no hizo la 4, cambia un neto en `ordenes.json`) | 5 |
| 3 | «Pendientes» muestra 2 órdenes, «Pagadas» 2 y «Todas» 4 | 10 |
| 3 | «Neto por pagar» no cambia al filtrar | 5 |
| 4 | Una orden válida aparece sin recargar, pendiente y con id nuevo | 10 |
| 4 | Sigue ahí después de reiniciar el servidor | 5 |
| 4 | La **API** rechaza con 400 el proveedor vacío y los netos 0, negativo o con decimales | 15 |
| 4 | El error se ve en la página, y al guardar bien se vacía el formulario | 5 |
| 5 | El botón sale solo en las pendientes, y al usarlo cambian el estado y «Neto por pagar» | 10 |
| 5 | El cambio queda guardado en `ordenes.json` | 5 |
| 5 | Responde 404 si no existe y 409 si ya estaba pagada | 5 |
| | **Total** | **100** |

Si la validación está solo en la página y no en la API, da 5 de los 15 puntos.

## Probar la API directamente

Con el servidor del postulante andando, en PowerShell. Debe mostrar 400, 404 y 409:

```powershell
curl.exe -s -w " %{http_code}\n" -X POST -d "{}" http://localhost:4000/api/ordenes
```

```powershell
curl.exe -s -w " %{http_code}\n" -X PUT http://localhost:4000/api/ordenes/999/pagar
```

```powershell
curl.exe -s -w " %{http_code}\n" -X PUT http://localhost:4000/api/ordenes/2/pagar
```

## Puntaje sugerido

- **80 a 100:** muy buen nivel para junior.
- **60 a 79:** pasa a entrevista.
- **45 a 59:** dudoso; decide según cómo explica su código.
- **Menos de 45:** no pasa.

## Preguntas para los 5 minutos finales

1. ¿Por qué hay que validar en la API si la página ya puede validar?
2. ¿Qué pasa si dos personas agregan una orden al mismo tiempo? (Una puede borrar la de la otra, porque se reescribe el archivo completo.)
3. ¿Qué cambiarías si tuvieras una hora más?

Si no puede explicar su propio código, pesa más que el puntaje.
