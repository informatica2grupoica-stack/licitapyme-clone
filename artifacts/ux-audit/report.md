# Auditoría UX del detalle de negocio — prueba local (antes / después)

Negocio de referencia: **1844** (copia local en Docker de `1548962-3-LE26`, datos «PRUEBA QA»). Para el Auditor con volumen se sembró el negocio **1990** con **112 ítems** inventados (`scripts/ux-audit/sembrar-negocio-100.mjs`, solo Docker 127.0.0.1:3308).
Variante: `/negocios/<id>?ux=v2` (sin el parámetro la pantalla es la de siempre). Capturas: `before/` y `after/`, por viewport (`fullPage: false`). Métricas: `before/metricas.json`, `after/metricas.json`.
Script: `scripts/ux-audit/capture.mjs` (Playwright; `node scripts/ux-audit/capture.mjs before|after 1844`).

## Problemas detectados (antes)
1. **Dos barras laterales** una al lado de la otra (menú de la app + menú «El negocio»): ~190 px de ancho útil perdidos.
2. **Cabecera de ~600 px** (banda verde con título + franja de nivel + 4 KPIs + barra de gestión) repetida bajo *cada* pestaña: en 1280×720 la primera pantalla de cualquier módulo es idéntica y no muestra el contenido del módulo.
3. **Auditor**: el ítem elegido se despliega en línea (fichas, requisitos, opciones) debajo de resumen económico + cotizaciones; 5.689 px con solo 6 ítems. Con 112 ítems la lista vive en un scroll anidado de 300 px.
4. Secciones técnicas (resumen económico, documentos del proveedor, productos sin ítem) siempre abiertas y antes de los ítems.

## Cambios aplicados (solo con `?ux=v2`)
- Se quita el menú lateral del negocio; los módulos pasan a **pestañas horizontales** bajo una **cabecera única compacta** (ID, título, tipo, estado MP, organismo, semáforo, cierre, estado, responsable; acciones: Costeo y Gestión). «Gestión» despliega la barra de estado/responsable/historial de siempre (plegada).
- Veredicto + 4 datos clave salen **una sola vez, en Resumen**; ya no se repiten en las demás pestañas.
- **Auditor**: tabla compacta de ítems con filtros (Todos / Sin cotizar / Por revisar / Listos), búsqueda y **paginación de 15**; al elegir un ítem se abre su detalle completo (el mismo componente) en un **panel lateral** (Esc para cerrar). Cabecera del Auditor compactada. «Diagnóstico y documentos» (resumen económico, cotizaciones, productos sin ítem) queda **plegado** al final.
- Estética plana: bordes de 1 px, sin sombras.

## Qué significa «intuitivo» aquí (criterios aplicados)
1. **Sé dónde estoy:** una sola cabecera fija con ID, título, estado, atractivo, cierre y responsable; pestaña activa subrayada, con ícono y contador.
2. **Sé qué pide atención:** punto rojo en Auditor, avisos en el color que corresponde, nada decorativo.
3. **Veo lo esencial primero:** veredicto y 4 datos solo en Resumen; lo largo (bases, recorrido, características, montos, cláusulas, productos por línea, diagnóstico del Auditor) queda plegado con su título a la vista.
4. **Mismo patrón siempre:** pestañas arriba, tabla + filtros + paginación + panel lateral para listas grandes, plegables con el mismo encabezado.
5. **Una acción principal por pantalla** y botones del kit (Costeo secundario, Gestión discreto).
6. **Sin ruido:** sin pastillas con borde, sin sombras pesadas, cajas vacías reducidas a su encabezado.

## Tabla comparativa de scrollHeight
(alto del contenedor que scrollea, cabecera incluida)

### Viewport 1280x720

| Módulo | Antes (px) | Después (px) | Cambio | Pantallas antes → después |
|---|---:|---:|---:|---:|
| Resumen | 3371 | 1412 | -58 % | 5.4 → 2.2 |
| Documentos | 2700 | 1412 | -48 % | 4.3 → 2.2 |
| Líneas | 2226 | 628 | -72 % | 3.5 → 1.0 |
| Viabilidad | 2441 | 1974 | -19 % | 3.9 → 3.1 |
| Preguntas | 1011 | 628 | -38 % | 1.6 → 1.0 |
| Auditor (negocio 1844, 6 ítems) | 5689 | 3056 | -46 % | 9.1 → 4.9 |
| Auditor (negocio de prueba, 112 ítems) | 2290 | 1651 | -28 % | 3.6 → 2.6 |
| Postulación | 1891 | 1225 | -35 % | 3.0 → 2.0 |

### Viewport 1440x900

| Módulo | Antes (px) | Después (px) | Cambio | Pantallas antes → después |
|---|---:|---:|---:|---:|
| Resumen | 3184 | 1389 | -56 % | 3.9 → 1.7 |
| Documentos | 2529 | 1298 | -49 % | 3.1 → 1.6 |
| Líneas | 2110 | 808 | -62 % | 2.6 → 1.0 |
| Viabilidad | 2176 | 1926 | -11 % | 2.7 → 2.4 |
| Preguntas | 913 | 808 | -12 % | 1.1 → 1.0 |
| Auditor (negocio 1844, 6 ítems) | 4209 | 2898 | -31 % | 5.2 → 3.6 |
| Auditor (negocio de prueba, 112 ítems) | 2317 | 1651 | -29 % | 2.9 → 2.0 |
| Postulación | 1651 | 1225 | -26 % | 2.0 → 1.5 |

## Lectura honesta de los números
- Resumen −56/−58 %, Documentos −48/−49 %, Líneas −62/−72 % (cabe en una pantalla), Auditor −31/−46 % (6 ítems) y −28 % (112 ítems): sube respecto a la pasada anterior porque ahora la comparación de opciones del ítem está siempre a la vista al lado de la lista, en vez de esconderse tras un panel lateral.
- Antes, con 112 ítems el Auditor ya acotaba su alto porque la lista era un scroll *anidado*; lo que se elimina es ese scroll dentro del scroll (ahora lista paginada de 15 con la comparación del ítem al lado).
- **Viabilidad baja poco** (−11/−19 %): usa su propio recorrido de 6 pasos aprobado el 18-dic y no se tocó.
- Preguntas queda sin scroll; Postulación −26/−35 %.

## Riesgos / pendientes
- La variante vive detrás de `?ux=v2`: sin interruptor ni preferencia guardada.
- Lo plegado hay que abrirlo para verlo: si el equipo suele leer «Características» o «Bases» siempre, convendría dejarlas abiertas por rol.
- Viabilidad y el interior del Checklist / Pre-postulación no se rediseñaron.
- Documentos: las cajas vacías siguen mostrándose (hacen de zona para soltar archivos); solo se compactaron.
- No se probó aprobar/rechazar dentro del panel lateral del Auditor (no se escribieron datos).
- Móvil (<1024 px) y modo oscuro no auditados.
- Aplica a `/negocios/<id>`; `/licitacion/<código>` comparte Documentos pero no cambia (el contexto v2 es falso allí).
- Datos de prueba solo en el Docker local: usuario `ux.audit@licitank.test`, negocio 1990 (112 ítems).
