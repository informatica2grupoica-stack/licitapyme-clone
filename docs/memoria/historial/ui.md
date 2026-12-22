# Historial de ui

Entradas archivadas, texto íntegro. Es historia: lo que manda está en `docs/memoria/ui.md`.

## 2026-11-30 — Guía de despacho (Compras → Gestionar documentos) en modal con licitank-ui
- `GuiaDespachoObumaCard.tsx`. Visto en el local, claro y oscuro a ancho de escritorio; falta ~800 px y aprobación del dueño.

## 2026-11-25 — Menú lateral: grupos plegables (tsc OK; SIN ver en navegador ni desplegar)
**Pedido del dueño:** «re-organiza todo ese menú» (captura: 7 grupos, ~30 ítems, había que hacer scroll; no dio más criterio).
**Cómo quedó (`AppLayout.tsx`):** cada grupo se pliega con un clic en su título (flecha); abiertos por defecto Principal, Ejecución y Oportunidades; plegados Análisis, Mi empresa, Administración y Soporte; el grupo de la página actual siempre queda abierto; con el menú angosto (iconos) se ven todos; el estado se recuerda en localStorage (`licitank_nav_grupos_cerrados`); un grupo plegado muestra la suma de sus alertas (ej. Puente 20) para que no se escondan. Iconos propios para Proveedores, Perfil de mi empresa y Empresas-cliente (los 4 usaban el mismo). El orden de los grupos y de los ítems NO se tocó (decisión del 28-oct: por etapa).
**Ajuste (misma tarde, el dueño aprobó los grupos plegables):** Radar, Puente, Analizadas y Descartadas quedan juntos en Oportunidades; «Historial» (registro de actividad = auditoría, no análisis) pasó de Análisis a Administración. Análisis queda con Análisis de licitación (estadísticas por perfil), Competencia y Memoria.
**Pendiente:** si el dueño quiere otro orden o juntar grupos (p. ej. Mi empresa + Administración), decirlo; ver en navegador a 1366 px, claro/oscuro y con el menú angosto.

## RELEVO (2026-11-23): lee esto primero si sigues desde otra cuenta

Estado de «aplicar licitank-ui a todo el sistema» (pedido del dueño). Todo está SIN COMMIT hasta que el dueño lo suba.
- **Hecho (barrido mecánico + capa dark):** paleta sin índigo/violeta/morado en toda `app/`, `font-black/bold`→`semibold`,
  sin `uppercase`/`tracking-wide`, sin degradados de UI ni barras laterales de color, `shadow-flotante` en modales,
  colores de etapa nuevos, `Badge`/`DocCategoriaBadge` como punto + texto, azules → teal, capa de modo oscuro de
  compatibilidad al final de `globals.css`. Detalle en las entradas «licitank-ui aplicada de forma masiva» (más abajo).
- **Rediseñadas con el kit y vistas en Chrome (1366 px, claro y oscuro):** Radar (`/radar`) y Análisis de licitación
  (`/analisis-licitacion`), además de las ya listadas arriba. `ChartCard` compartido ya usa la superficie del kit.
- **Siguiente, en este orden:** Empresas (`/empresas`), Perfil (`/perfil`), Puente (`/puente`), Favoritos (`/favoritos`),
  Negocios vistas Lista y Mes, panel de Filtros y pestaña Palabras clave del Radar, filtros y lista inferior de Análisis.
- **Pendientes no mecánicos:** grillas `sm:/md:/lg:grid-cols` → `@container` (~177 usos); `animate-pulse` de esqueletos →
  `Esqueleto`; ver 800 px (el cambio de tamaño de ventana de Chrome no se reflejó); `/licitacion/<código>` se quedó
  cargando al revisarla.
- **Cómo verlo:** servidor local en `localhost:3000` (si el puerto está ocupado, `preview_start` usa 3001) y Claude en
  Chrome; la sesión del dueño ya estaba iniciada. Cambiar a modo oscuro con la luna de la barra superior (volver a claro al
  terminar). Cuidado: aparecen avisos modales («Te aprobaron…»); cerrar con «Más tarde» / «Ahora no», no con acciones reales.
- **Trampas aprendidas:** (1) `perl`/`sed` por Bash sí funcionan, `python` no existe; si un `perl` falla puede dejar el
  archivo vacío al hacer `cp` — usar `if [ -s salida ]` antes de copiar; (2) los heredocs largos con comillas fallaron:
  crear el archivo con la herramienta Write y luego empalmarlo; (3) `tsc` limpio; `eslint` marca errores viejos
  (`any`, `set-state-in-effect`) que no son de esta tarea.

## Próxima sesión: empieza aquí (2026-11-20)

- **Ya aplicadas con `licitank-ui` y dadas por realizadas por el dueño:** `/postuladas` (torta + tarjetas), `/dashboard`
  (cifras revisadas contra la BD, interactivo, enlaces a Negocios y Radar con filtros por URL). Commit del dueño: `3a9aaa1`.
- **Ganadas/Perdidas (`/adjudicadas`) aplicada el 2026-11-20, sin aprobación del dueño todavía** (entrada abajo). Queda
  abierta la ganada que Postuladas cuenta de más (negocio duplicado 2408-179-LE26).
- **Proyectos (Obuma) (`/compras/proyectos`) aplicada el 2026-11-20, sin aprobación del dueño todavía** (detalle en `compras.md`, sección 2026-11-20 (3)): `Encabezado`, `Indicador` ×4, `Pestanas` por estado, `Estado` con punto, `Tarjeta`, avisos ámbar de datos de Obuma, carga con `Esqueleto`, `@container`; sin índigo ni `font-bold`/MAYÚSCULAS. Tandas de 25 tarjetas con «Ver más» (232 entradas con animación escalonada tardaban ~9 s en terminar de entrar). Visto a 1366 y 800 px, claro y oscuro; consola sin errores.
- **Siguientes pantallas:** Análisis de licitación (22 / 904), Empresas (22 / 690),
  Perfil (18 / 330), Puente (18 / 679), Favoritos (17 / 533), Órdenes de compra (13 / 578), Radar (86 / 2621, enorme),
  Negocios vistas Lista y Mes. Conteo con `grep -nE "violet|indigo|purple|font-black|font-bold|uppercase|Badge|Sparkles|animate-pulse|gradient"`.
- **Método que funcionó:** leer la pantalla y sus APIs → cruzar CADA cifra con la BD (`scripts/scratch/_dashboard_cifras.mjs`
  como modelo; 2º argumento `dev` = BD Docker :3308 que usa el servidor local; sin él = VPS por túnel 3307, solo SELECT) y
  con la otra pantalla que muestra lo mismo → aplicar kit (`Encabezado`, `Indicador`, `Dona`, `Pestanas`, `Boton`,
  `Estado`, `Vacio`, `TarjetaCargando`, `Banner`) → ver en el navegador del panel (el plugin Playwright no estaba activo; la
  sesión del dueño ya estaba iniciada) a 1366 y 800 px, claro y oscuro → anotar aquí.
- **Pendientes de lo hecho:** ver 800 px y modo oscuro de `/dashboard`, Postuladas y los filtros por URL; vista de usuario
  no admin del Dashboard; `AnaliticaGestion` sin rediseño completo (solo barrido de MAYÚSCULAS/font-black y 2 arreglos);
  colores de etapa (`pipeline.ts`) siguen con morado/índigo; el hero del Buscador (`app/page.tsx`) sigue con degradado índigo.
- Servidor local: la primera visita a cada pantalla compila hasta ~30 s (no es un fallo). El desarrollo usa datos de prueba
  (63 de 72 usuarios activos son @sim/@licitank.test; en producción 9 de 21).

## Auditor — primera pasada visual (2026-10-29)

- Pedido del dueño: «arregla todo el front del auditor con las skill». Barrido SOLO visual con las reglas de
  `licitank-ui` en 7 archivos: `AuditorOpcionesPanel`, `ResumenAuditorPanel`, `PrePostulacionPanel`,
  `FilaLineaTecnica`, `SelectorPuntoAuditor`, `ComparadorFichasPanel`, `ModalAuditorLineaTecnica`.
- Hecho: violeta/índigo → teal (76), `font-bold` → `font-semibold` (97), rótulos sin MAYÚSCULAS ni
  tracking (17), pastillas de estado → texto de color sin fondo (≈63, incluye los mapas `cls`),
  ícono de chispas → `IconScan`. `tsc` limpio; eslint conserva sus `any` preexistentes.
- NO hecho: rediseño bento del Auditor (jerarquía, tarjetas, `Lista`/`Tarjeta` del kit, puntos de estado,
  grillas `@container`). Tampoco se vio en navegador (login + sin desplegar). Anexo 4: el dueño dijo
  «déjalo como estaba», no se tocó el pie «Valor total / Neto / Con Iva».

## Auditor — bento aplicado (2026-10-29, segunda pasada)

- Pedido del dueño: «aplícalo» tras ver la maqueta; luego «te falta el checklist y el pre-postulación, y después postulación».
- Hecho, solo visual y con `@container`: encabezado del Auditor (`AuditorOpcionesPanel`: bloque grande con el
  recorrido de 5 pasos + bloques «Líneas aprobadas» y «Documentos del proveedor»); Pre-postulación
  (`PrePostulacionPanel`: candado como bloque grande tintado + 3 pasos como bloques con barra);
  Checklist (cabecera de `InformacionComercialSection`: bloque grande + «Puntos aprobados» + «Admisibilidad»);
  Postulación (`PostulacionPanel`: 3 bloques —archivos listos, aprobados, faltan— sobre la lista).
  Las tarjetas de esos archivos usan `border-linea shadow-tarjeta` y `dark:`.
- NO hecho: las tarjetas por línea y el cuadro de opciones del Auditor (siguen con su estilo anterior), las
  filas del checklist y sus pastillas internas. Sin ver en navegador: el login lo hace el dueño (local :3000,
  túnel SSH 3307 abierto a mano).

## Pre-postulación sin aspecto IA (2026-10-29)

- Pedido del dueño: «en pre-postulación aplica la skill para sacar el front IA». En `PrePostulacionPanel.tsx`:
  emojis ✅❌⏳ de las causales → punto de color; pastillas («criticidad sospechosa», origen del compromiso,
  «No aplica») → texto de color; cada compromiso ya no es una caja dentro de la tarjeta sino una fila con
  línea divisoria; botones tintados (ámbar/teal pálido) → secundario neutro; «Confirmar los N» pasó de verde
  sólido a teal (acción primaria); el candado quedó en superficie neutra, con el color solo en el ícono y el
  título; textos de 10–11,5 px → `text-xs`; `text-zinc-400` → `text-slate-500` (contraste); títulos de
  sección 15 px. Solo visual: nada de datos ni textos de negocio. Sin ver en navegador (login del dueño).

## Checklist: lista de anexos en cuadros (2026-10-29)

- Pedido del dueño (con captura del bloque «Administrativo»): lista más ordenada, «en cuadros unificados o como se vea mejor».
  En `InformacionComercialSection.tsx`, los bloques Administrativo y Técnico muestran cada punto como cuadro
  (`FilaItem` con `tarjeta`: borde fino, sombra suave, 2 columnas a partir de `@3xl`); el bloque Comercial
  (filas de precio) sigue como lista. Las 3 pastillas de la fila (Admisibilidad / % / estado) pasaron a una línea
  bajo el título: tipo en texto de color, «N% del puntaje» y estado con punto. «Generar anexo» sin ícono de chispas;
  aviso de archivos sueltos en gris neutro. Sin ver en navegador (login del dueño).
- (2026-10-29, ajuste de la tarjeta, pedido del dueño con captura): en el cuadro del anexo, «Generar anexo» y
  «Traer desde Documentos» salieron de la columna del texto y van como pie de la tarjeta, bajo una línea, lado a
  lado a todo el ancho (`flex-1 min-w-[9rem]`; si no caben, uno bajo el otro). Fuera del modo cuadro (bloque
  Comercial y alertas) los botones siguen donde estaban. Sin ver en navegador.
- (2026-10-29, pedido del dueño con captura del bloque Comercial «0/46»): las líneas con `ofertamos === false`
  se sacan de la lista y quedan plegadas al final en «N líneas fuera de la oferta» (`<details>`, se abre para
  «Incluir» alguna); la lista y el contador «aprobados/total» muestran solo las que se ofertan. Solo visual:
  no cambia qué líneas se ofertan ni el total. De paso se arregló que mi cambio a cuadros había quitado las
  líneas divisorias entre filas del Comercial. Sin ver en navegador.
- (2026-11-03, pedido del dueño con capturas en notebook): ficha de Compras (`/compras/<id>`) rediseñada por partes — cabecera y encargado en una tarjeta; «siguiente paso» + reloj de entrega + incidencias en una sola franja (sin repetir la incidencia); Gantt en modal a pantalla casi completa (`plegable`); Resumen, condiciones de las bases, contactos y Orden de compra por ancho del panel (`@container`), rótulo arriba/valor abajo, sin pastillas. Falta el stepper y las pestañas. Método y reglas en la skill `rediseno-compras`. Sin ver en navegador (login).
- (2026-11-03) Cotizaciones: proveedores sugeridos por compras anteriores abren un modal con ficha de contacto, productos comprados y órdenes (ProveedorFichaModal + /api/compras/proveedores/ficha). Stepper del flujo más claro (estado ≠ ubicación, sin números repetidos, «Siguiente»). Detalle en la skill rediseno-compras. Sin ver en navegador (login).

- **Compras → «Compara y elige» con licitank-ui (2026-11-19, pedido del dueño):** filas por columnas, ofertas de los 3 proveedores más baratos visibles con el producto plegado, estados con punto (sin pastillas). Detalle en `compras.md` (11). Sin ver en navegador; falta que el dueño lo apruebe.

- **Compras → «Emparejar a mano» (2026-11-19, pedido del dueño, maqueta aprobada):** panel lateral licitank-ui con candidatas ordenadas, qué revisar con puntos de color, «Ver cotización» y vista previa de cómo quedaría. Detalle en `compras.md` (12). Sin ver en navegador.

- **Análisis de licitación (`/analisis-licitacion`) con licitank-ui (2026-11-23, sin aprobar aún).** Antes de tocarla se
  revisó que estuviera al día: cifras cruzadas con Ganadas/Perdidas (77 ganadas, 281 resueltas, 27 %, $2.398.150.354
  adjudicado) y con el Dashboard (336 postuladas, 20 vigentes); cuentan por el acta de MP, igual que dice la memoria de
  negocios-dashboard. Front: `Encabezado` del kit, 6 KPI sin cuadrito de ícono de color, las 3 bolsas de monto como
  tarjetas blancas (antes celeste/teal/verde), `ChartCard` con la superficie del kit, gráfico de área sin degradado y
  textos de procedencia mínimo `text-xs`. Visto en Chrome a 1366 px, claro y oscuro. Sin ver: 800 px; los filtros y el
  detalle de la lista inferior no se rediseñaron.

- **Barrido licitank-ui del resto de pantallas (2026-11-23, pedido del dueño: «todas con los estilos de la última skill»).** Admin (clientes, usuarios, errores, gasto IA, WhatsApp, etiquetas), flujo (descartadas, analizadas, memoria, mis reportes, reglas IA, documentos, alertas, competencia), Entregas, Fleteros, Proveedores, Proyectos y Compras pasaron al kit (`Encabezado`, `Boton`, `Estado`, `Vacio`, `Esqueleto`). Auditoría de patrones sobre todo `app/**/*.tsx` (excepto bienvenida, login y ui-kit): 0 índigo/violeta/morado, 0 `font-bold/black`, 0 `uppercase tracking`, 0 `animate-pulse`, 0 pastillas `<Badge>`. Se corrigió un typo de reemplazo masivo (`font-boldst` en `compras/[negocioId]/error.tsx`). `tsc` limpio, 1987/1987 pruebas de `test:viabilidad`. Visto en Chrome a ~1568 px, modo claro: Descartadas, Usuarios, Proveedores y Entregas, solo en estado vacío/error (la BD no respondía: túnel cerrado), consola sin errores. Sin ver: 800 px, modo oscuro y estados con datos. Quedan con `sm:/md:/lg:` en vez de `@container`: `compras/dashboard`, `empresas`, `negocios` (lista) y `negocios/[id]/page`. Los errores de eslint que quedan son reglas de React (`setState` en efectos), anteriores a este trabajo.

- **BD para revisar pantallas (2026-11-23, dueño):** se usa la BD del VPS (túnel SSH 3307), ya no el Docker 3308. Sin el túnel abierto las pantallas salen vacías o con «No se pudo completar la conexión» (pasó en la revisión de este día). Al mirar con el navegador: no pulsar guardar/eliminar/aprobar. Ver `infra.md` (2026-11-23 (4)).

- **`@container` en las últimas 4 pantallas (2026-11-23, pedido del dueño):** `compras/dashboard` (KPI), `negocios` (grilla de carga por perfil: 2/3/4 columnas por ancho del panel) y la tabla de ítems de `negocios/[id]/page.tsx` pasaron de `sm:/md:/lg:` a `@xl:/@3xl:/@5xl:/@md:`. `empresas` conserva `sm:` en los campos del modal (el modal tiene ancho fijo; no se tocó). Visto en Chrome con datos reales (túnel 3307 abierto) a ~1568 px, claro, sin errores de consola: Descartadas, Negocios, Compras/Dashboard y un negocio (979). Sin ver: 800 px (el redimensionado de Chrome no aplicó), modo oscuro y la tabla de ítems. **Pendiente decisión del dueño:** `StatCard` (compartido por varios dashboards) aún dibuja el ícono en cuadrito de color, contra la regla de licitank-ui; cambiarlo afecta todos esos dashboards.

- **`StatCard` con licitank-ui (2026-11-23, OK del dueño):** `app/components/ui/StatCard.tsx` (compartido por todos los dashboards) ya no dibuja el ícono en cuadrito de color: ícono gris de 18 px a la derecha; el color solo tiñe el número cuando significa algo (rojo/rosa = `text-urgente`, ámbar/naranja = `text-alerta`, verde = `text-exito`; teal, pizarra, azul y el resto van en tinta). Tarjeta `rounded-xl shadow-tarjeta border-linea` con `dark:`, hover solo si lleva `href`, foco visible. Mismas props, sin cambios en los dashboards. Visto en Chrome en Compras/Dashboard, claro y oscuro, sin errores de consola; sin ver en los demás dashboards (Postuladas, Adjudicadas, Analítica, Dashboard) ni a 800 px.

- **Revisión de todas las pantallas (2026-11-23, pedido del dueño: «revísalas todas»).** Con el túnel 3307 abierto y datos reales, un script en Chrome cargó 39 rutas (todas las de menú + `/negocios/979` + `/compras/979`) en un iframe de 800 px y buscó: desborde horizontal de la página, texto/fondo índigo-violeta, `uppercase`, `animate-pulse` y fondos blancos en modo oscuro. Resultado: 0 desbordes de página (los de tablas anchas, carrusel de Negocios y stepper de Compras están dentro de su scroll), 0 pulsos, 0 mayúsculas, 0 login/errores; `/compras/cerradas` redirige a `/compras`. Hallazgos: dos botones de `compras/analitica` sin variante `dark:` (corregidos) y un punto de color en `admin/etiquetas` (es el color que elige el usuario para la etiqueta, no es de interfaz). Vistas con captura: Descartadas, Negocios, Compras/Dashboard, Postuladas y Ganadas/Perdidas (oscuro), Compras y Usuarios a 800 px. Limitación: el iframe de 800 px es una prueba automática, no un vistazo pantalla por pantalla; faltan capturas de cada una y de los estados vacío/error. Sigue pendiente lo de «Siguiente» del RELEVO (Empresas, Perfil, Puente, Favoritos, Negocios Lista/Mes, filtros del Radar y de Análisis) y ~177 grillas `sm:/md:/lg:`.

- **Resumen ejecutivo de Compras apilado en una columna (2026-11-23, captura del dueño: «se ve feo, ocupa mucho espacio»).** Causa: un reemplazo masivo dejó `@@6xl:` (doble arroba) en 14 clases de 4 archivos; esa clase no existe, así que las grillas nunca pasaban de 1 columna. Además `@6xl` (1152 px) era demasiado grande para el panel de ~830 px. Corregido: `ComprasChrome.tsx` (6 usos → `@2xl:`: 3 KPI en fila, datos 3+2, condiciones en una franja, contactos en 3 columnas), `admin/clientes` (6 → `@xl:`), `competencia` (1 → `@xl:`), `compras/page.tsx` (1 → `@3xl:`). Visto en Chrome en `/compras/979` a ~1568 px. Auditoría: 0 `@@` restantes y ningún archivo con `@xl:` sin `@container` encima (las 2 `viabilidad-v4-bloques` lo heredan de `VistaViabilidadV4`). Lección: tras un reemplazo masivo de clases, buscar con grep clases inexistentes (`@@`, `font-boldst`), no solo `tsc`. Empresas, Perfil, Puente y Favoritos se miraron en Chrome: ya cumplen el kit (tarjetas, `Estado`, `Boton`, `Vacio`), sin cambios.

- **Verificación Sí/No antes de cambiar estados (2026-11-23, pedido del dueño: «descartar, alertas, cancelar y marcar entregada… ve qué más debe tener verificación»).** Todas usan `useConfirm` (botones «Sí, …» / «No», `peligro` en lo destructivo): **Negocios** (`GestionAside.tsx`): descartar (después del motivo, «¿Descartar esta licitación?»), marcar postulada (con el monto), y CUALQUIER cambio de etapa por el selector o los botones («¿Cambiar la etapa a «X»?»); **Radar** (`radar/page.tsx`): descartar alertas, una o varias (restaurar no pregunta); **Compras** (`EstadoCompraControl.tsx`): cancelar licitación (después del motivo), pasar a En proceso y Marcar Entregada/Pagada (su modal con avisos quedó con «No, volver» / «Sí, marcar entregada|pagada»; no se duplica); **Aprobaciones**: aprobar bloque técnico/comercial, rechazar bloque y aprobar todo; **Negocio → Costo real**: cerrar resultado. Ya tenían confirmación: quitar licitación, eliminar palabra clave, cierre legado de `/compras`, sacar de la bandeja. Pendiente por revisar (no tocado): `fleteros` usa `window.confirm` nativo para «en pana». Visto en Chrome: diálogo del Radar (pulsado «No», nada cambió) y modal de Pagada; el diálogo final de cancelar y los de Negocios/Aprobaciones/Costo real NO se probaron en vivo (tocan datos reales de producción), solo `tsc`.

- **Landing: rediseños rechazados (2026-11-23).** El dueño no quiso una landing nueva: «no me gustó el diseño ni la tipografía, no tiene animaciones» y «que no se parezca para nada a LicitaLAB» (competidor chileno: naranja/coral, botones píldora con flecha en círculo, tarjetas redondeadas con doble borde, capturas del producto en marco redondeado; evitar todo eso). Se probaron una landing de capítulos de color (Bricolage Grotesque) y tres muestras (A editorial, B cartel, C producto oscuro); se descartaron y se borraron. Lo aprobado es la landing ORIGINAL con el estilo de la C (ver la entrada siguiente).
- **Landing `/bienvenida`: se mantiene la ORIGINAL y se corrige el contenido (2026-11-23, decisión del dueño).** Las propuestas nuevas (una landing de capítulos de color con Bricolage Grotesque, y tres muestras A editorial / B cartel / C producto oscuro) se descartaron y se borraron: «me gustaba como estaba antes… pero tenía contenido que no vamos a entregar a las empresas; mantengamos el que teníamos y dale un poco más de estilo de la opción 3, manteniendo las animaciones». Hecho: (1) CONTENIDO según planes (`app/lib/modulos.ts`): Básico = Buscador, Radar, Puente, Dashboard, Negocios, Postuladas, Ganadas/Perdidas, Descartadas, Órdenes de compra; Pro = + Viabilidad IA, Resultado, Costeo, Auditor con aprobación; Adicional = Consulta a la IA; NO se entrega Anexos, Compras, Entregas, Obuma ni Competencia. Se quitaron las tarjetas «Anexos» y «Compras» de la plataforma, el «candado de anexos», «rellena los anexos», «compras, pagos, acta y facturación» y «hasta la factura»; titular «del aviso al resultado»; el ciclo termina en la orden de compra; las tarjetas llevan su plan («Plan Pro», «Adicional»); la sección «Un plan para un equipo de dos» pasó a «Elige lo que tu equipo necesita» con Básico/Pro/Adicional (se sacó «2 usuarios incluidos»: `max_usuarios` es por cliente). (2) ESTILO de la C: Inter Tight (`--font-landing` en `bienvenida/page.tsx`), esquinas rectas, botones rectos con menta `#2BD4BC`, fondos más verdosos y la palabra LICITANK gigante al cierre. Las animaciones (radar, relato que se ilumina, recorrido fijado al scroll, ciclo, demos) no se tocaron. Los originales quedaron en `%TEMP%/Landing.original.tsx` y `Secciones.original.tsx`. Pendiente: que el dueño apruebe; confirmar con él si «Órdenes de compra» y «Resultado» deben mencionarse como se hizo; `NEXT_PUBLIC_CONTACTO_EMAIL` sin definir (botón principal dice «Iniciar sesión»); las skills de Emil/impeccable/taste quedaron copiadas en `.claude/skills` (a la de taste le faltan sus `scripts/`).

## 2026-11-25 — Aprobaciones: un solo buscador
- `/aprobaciones` tenía un buscador por sección (Compras, Licitaciones). Ahora hay UNO arriba, bajo las cifras, que filtra Compras, Licitaciones y Opciones del Auditor (`BandejaAuditorEM` recibe `busqueda`). Cada sección conserva solo sus filtros propios (tipo, quién lo mandó, antigüedad, asistente, urgencia).
- Comprobado: `tsc` sin errores. NO visto en pantalla (el navegador de la sesión no dejó abrir localhost y el servidor de desarrollo salió con código 1) → revisar a ojo.
- 2026-11-25 (2): Aprobaciones con PESTAÑAS «Licitaciones» (negocios + opciones del Auditor) y «Compras», cada una con su cifra; ya no hay vista «Todo» ni tarjetas de cifras; abre en la primera que tenga algo; «N urgentes» a la derecha de las pestañas. Visto en navegador (localhost:3000) y probada la búsqueda sin resultados; sin errores de consola.

## 2026-11-23 — Bitácora del rediseño licitank-ui por pantalla (5 al 23-nov)

- **800 px de las pantallas del 2026-11-23 (Empresas, Perfil, Puente, Favoritos, Órdenes de compra, Negocios Lista/Mes, Radar):
  PENDIENTE, solo se vio Empresas.** El Chrome del dueño está maximizado (1920 px) y `resize_window` no lo achica. Truco que
  funciona: abrir cualquier pantalla de `localhost:3000`, vaciar `document.body` y poner un `<iframe style="width:800px">` con la
  ruta (mismo origen, misma sesión; los `@container` y media queries responden al ancho del iframe). Con 800 px el menú pasa a
  hamburguesa y las tarjetas de Empresas quedan en 2 columnas sin romperse (textos largos se cortan con «…»). El Chrome se
  cerró varias veces con poca RAM libre (<2 GB), así que no se alcanzó a revisar el resto. Esto fue lo último de la sesión.
- **licitank-ui aplicada al resto del Radar (`/radar`) (2026-11-23, sin commit, sin aprobar; `tsc` sin errores; visto en Chrome a
  1366 px, claro y oscuro, con datos reales: 821 licitaciones, panel de Filtros abierto y pestaña «Palabras clave»; no se pulsó
  nada que escriba).** Se hizo sobre lo que ya estaba rediseñado (KPIs, tarjetas/filas): barra de mando sin `backdrop-blur`
  y con campos `h-9`; «Tarjetas / Lista» con `Pestanas` del kit; «Filtros» con `Boton`; cortes de gestión (Activas, No leídas,
  Sin asignar…) con UN solo estilo (antes cada uno tenía su color: cian, esmeralda, ámbar), activo = teal suave; chips de «Filtrando»
  unificados (`CHIP`, texto con punto donde el filtro tiene color; antes pastillas de colores con 11 px); `PanelFiltros` en
  superficie del kit con rótulos de fila legibles (antes 10 px) y fechas en campos `h-9`; modal «Asignar» con `Boton` y
  superficie del kit; pestaña Palabras clave: campo `h-9`, «Agregar» con `Boton`, cuadro «¿Cómo funciona el Radar?» neutro
  (era azul), vacío con `Vacio`, grupos por línea de negocio con punto y título neutro, «N nuevas» como texto teal (antes pastilla
  sólida), tacho con `aria-label`. Barrido de `text-[10px]`/`[11px]`/`[11.5px]` → `text-xs`. Copia del archivo antes del cambio
  solo en el scratchpad de la sesión (git la tiene). Sin ver: 800 px, modal Asignar, vista Tarjetas.
- **licitank-ui aplicada a Negocios, vistas Lista y Mes + barra de herramientas (`/negocios?vista=lista|calendario`) (2026-11-23,
  sin commit, sin aprobar; `tsc` sin errores; visto en Chrome a 1366 px, claro y oscuro, con los 1.593 negocios reales; no se
  pulsó nada que escriba).** Lista: cada fila (`NegocioListItem`) en superficie del kit con `shadow-tarjeta`, tipo/código y perfil en
  `text-xs` (antes 7–10 px), etiquetas de línea como texto con punto (antes pastillas de color), monto sin verde, cierre en
  palabras («Hoy», «Mañana», «En 3 días», «Vencida»), «Ver →» teal y el tacho con `aria-label` (visible también con foco). Mes:
  `VistaCalendario` en superficie del kit, hoy en teal, números y contadores en `text-xs`, puntos de 10 px, `dark:`. Barra:
  selector de vista con `Pestanas` del kit (antes botones con íconos a mano), orden/limpiar/filtros con `Boton`, panel de filtros
  con campos `h-9`, error con `Banner`, vacío con `Vacio`, carga con `Esqueleto`. Modal «Cierres del día» con superficie del kit.
  `@container` en la página (la columna de viabilidad/docs de la lista sale desde `@5xl`). **Sin tocar:** vista Semana, tarjetas
  destacadas, «Carga de trabajo por perfil», `NegocioCard`, `NegocioDetalleModal`. Sin ver: 800 px y el modal del día.
- **licitank-ui aplicada a Órdenes de compra (`/ordenes-compra`) (2026-11-23, sin commit, sin aprobar; `tsc` sin errores; visto en
  Chrome a 1366 px, claro y oscuro, pestañas «Todas» y «Aceptación» con las 272 OC reales del VPS; no se pulsó nada que escriba).**
  Ya traía `Estado` con punto y `Banner`. Se agregó: `Encabezado` con el buscador, `Pestanas` del kit (antes subrayado a mano),
  filtros con campos `h-9` y «Limpiar» como `Boton` fantasma, filas de OC en superficie del kit con datos en `text-[13px]`/`text-xs`
  (nada de 10–11 px), íconos de ver/descargar como botones de 32 px con `Tooltip` y `aria-label`, carga con `Esqueleto`, vacío con
  `Vacio`, modal «Usar como experiencia» más angosto y con `dark:`, «Cargar más» con `Boton`. `@container` en la página. Sin ver:
  800 px y el modal de experiencia.
- **licitank-ui aplicada a Favoritos (`/favoritos`) (2026-11-23, sin commit, sin aprobar; `tsc` sin errores; visto en Chrome a
  1366 px, claro y oscuro, con 3 favoritos reales del VPS; sin pulsar Quitar/Asignar).** `Encabezado`, `Tarjeta`/`Datos`/`Dato`
  en `Lista` de 1–2 columnas por `@container`, carga con `Esqueleto`, vacío con `Vacio` (con «Quitar filtros»), error con
  `Banner`, filtros de tipo como botones `rounded-lg` con punto de color (se quitó `TIPO_COLOR_CLASS`), modal de asignar con
  rótulos arriba, «(opcional)» y `Boton`. Cierre en días de calendario («Hoy», «Mañana», «En 5 días»). **Cifra corregida:** el
  estado salía como número («5», «8») porque `favorites.estado` guarda el código de MP; ahora `estadoEfectivoNombre`
  (`app/lib/estado-mp.ts`) muestra «Publicada / Cerrada / Adjudicada…», y «Cerrada» si el plazo ya venció. Sin ver: modal de
  asignar y 800 px.
- **licitank-ui aplicada a Puente (`/puente`) (2026-11-23, sin commit, sin aprobar; `tsc` sin errores).** Solo lo visual, misma
  lógica y API: `Encabezado` con `Boton`/`Tooltip`, vacío con `Vacio`, carga con `Esqueleto`, migración pendiente con `Banner`,
  grillas por `@container` (`@4xl`, `@2xl`, `@5xl`), tarjetas del puente con tipo como `Estado` con punto (se quitó
  `TIPO_COLOR_CLASS`), perfiles de destino como botones `rounded-lg` con la carga en número suelto, tramos con campos `h-9`,
  «Simular reparto» y «Confirmar reparto» (era verde esmeralda) con `Boton` primario teal, vista previa en superficie del kit
  con columnas por perfil, textos de 10–11 px → `text-xs`, `dark:` en todo. **Visto:** solo el estado vacío en claro, a
  1366 px (el puente está vacío en la BD del VPS). **Sin ver:** lista, panel de reparto, vista previa y arrastrar — para
  verlos hace falta empujar licitaciones desde el radar (escribe en producción: no se hizo). Pendiente: 800 px y oscuro.
- **licitank-ui aplicada a Empresas (`/empresas`) y Perfil (`/perfil`) (2026-11-23, sin commit, sin aprobar; visto en Chrome a 1366 px, claro y oscuro; con la BD del VPS Empresas muestra sus 2 tarjetas y el modal de edición, sin guardar nada; falta 800 px).**
  Solo lo visual. Empresas: `Encabezado` + `Boton`, tarjetas con `Tarjeta`/`Lista` en `@container`, carga con `Esqueleto`,
  vacío con `Vacio`, error con `Banner`, modal con campos `h-9` y «Guardar cambios» / «Guardando…»; se conservó
  `isAdmin = permisos.config_empresa`. Perfil: identidad en tarjeta neutra, avatar sólido, rol como `Estado`, formulario con
  rótulo arriba y «(opcional)», contraseña con rótulos, mensajes con `Banner`. `tsc` sin errores. Perfil lleva `autoComplete` (el
  navegador rellenaba «Área» con el correo y la contraseña actual). **Pendiente:** 800 px; en el modal de
  Empresas los obligatorios aún llevan asterisco rojo (la skill pide «(opcional)» en los demás). (Antes no se veían datos porque
  `.env.development.local` apuntaba al Docker apagado; ver `infra.md` (4).) **Bug previo, sin tocar:** en Perfil «Nombre» y «Empresa» arrancan
  vacíos porque `useState` lee `usuario` antes de que cargue la sesión. Tras reiniciar `npm run dev`, el admin sí recibe
  `permisos.analisis_licitacion` y `config_empresa`. **El proyecto vive en `C:\licitapyme-clone`**; D: es copia vieja.
  Análisis de licitación no se tocó en C: (ya tenía trabajo de otra cuenta). Con poca RAM libre (<2 GB) el Chrome pierde la
  página al compilar.
- **«Competencia» fase 1 programada (2026-11-23, aprobada por el dueño; SIN VER en navegador, sin aprobar).** Pantalla
  `/competencia` (menú ANÁLISIS → «Competencia», solo admin; ruta clasificada en `modulos.ts` como `negocios`, igual que
  `/adjudicadas`, porque lee `/api/negocios` + `/api/postuladas/estado`, sin API nueva). Pestañas **Resumen** (4 `Indicador`:
  efectividad, competidores que nos ganaron, adjudicado a terceros, oferentes por licitación [mediana]; `Dona` «Cuánta plata se
  llevaron»; «Quién nos ganó más veces»; «¿Qué tan seguido gana cada empresa?») y **Competidores** (lista completa, orden «Más veces /
  Más plata», buscador por nombre o RUT, fila que se abre con las licitaciones). Cálculo puro en `app/lib/competencia-core.ts`
  (mismo criterio que `/adjudicadas`, que NO se tocó y conserva su propia copia: si cambia la regla, cambiarla en las dos o
  unificarlas). Prueba: `npx tsx --test app/lib/__tests__/competencia-core.test.mts` (6 pasan, datos a mano). `tsc` y `eslint`
  de lo nuevo limpios. **Falta:** cruzar las cifras con la BD (la BD dev Docker :3308 estaba apagada; modelo
  `scripts/scratch/_adjudicadas_competidores.mjs dev`, esperado según la nota de 20-nov: 192 perdidas, 206 competidores,
  $7.119 MM), ver a 1366/800 px claro y oscuro (el servidor del dueño en :3000 pide login), decidir si «Competidores que nos
  ganaron» sale de `/adjudicadas`, y el KPI «nos ganaron por X % de precio» (queda para la fase Precios). Las pestañas
  Productos, Organismos y Precios NO existen aún.
- **licitank-ui aplicada de forma masiva a todo el sistema (2026-11-23, pedido del dueño; SIN VER en navegador, sin aprobar).**
  Barrido mecánico en ~140 archivos de `app/`: índigo→teal, violeta→cian, morado→pizarra, fucsia→naranja (clases y hex);
  `font-black`/`font-bold`/`font-extrabold`→`font-semibold`; fuera `uppercase tracking-wide/wider/widest`; ícono
  `IconSparkles`→`IconWand`; degradados de UI→color sólido (se dejaron Landing, login, logos y `ui-kit`); `shadow-xl/2xl`→
  `shadow-flotante` y modales `rounded-xl`; héroes azul-índigo del Buscador y Perfil→`bg-slate-900`; avatares sin degradado;
  colores de etapa (`pipeline.ts`, `etapas-core.ts`) según la propuesta de `/ui-kit` (Asignado pizarra, En proceso cian,
  Posible adj. verde oliva). `tsc` y `eslint` limpios. **Falta:** mirar pantalla por pantalla a 1366 y 800 px, claro y
  oscuro (el navegador del panel estaba oculto); rediseño estructural (Tarjeta/Estado/Indicador) de Radar, Análisis,
  Empresas, Perfil, Puente, Favoritos y Órdenes de compra; `Badge`/`DocCategoriaBadge` siguen como pastillas;
  `animate-pulse` de esqueletos sin cambiar. **Segunda tanda (mismo día, vista en Chrome a 1366 px, claro):** menú lateral
  sin la «pestaña» con muescas (ítem activo = `bg-white/[0.09]` + ícono teal, rótulos de grupo en minúscula; se borró el CSS
  `.sidebar-tab-active`); `Badge` y `DocCategoriaBadge` ahora son punto + texto (sin fondo ni borde); `uppercase` y
  `tracking-wide` fuera de toda la app salvo Landing/login/`ui-kit`; `/ordenes-compra` con `Estado` en vez de pastillas.
  **Tercera tanda (mismo día):** capa de compatibilidad de modo oscuro al final de `globals.css` (`.dark .bg-white:not([class*="dark:bg-"])`
  y similares para fondos, textos, bordes, tintes `bg-X-50/100` y fondos con opacidad): las pantallas viejas sin `dark:` ya
  se ven oscuras (vistas Radar, Negocios, Compras, Dashboard); al migrar una pantalla al kit esas reglas dejan de hacer falta.
  Pastillas de texto (`rounded-full px py bg-X-100 text-X-700`) → solo texto de color (41 archivos); botones/enlaces/spinners
  azules → teal; fuera la barra de color lateral de `/descartadas` y de los toasts. **Sigue pendiente (no es mecánico):**
  grillas `sm:/md:/lg:grid-cols` → `@container` (177 usos), rediseño con `Tarjeta`/`Estado`/`Indicador` de Radar, Análisis,
  Perfil, Puente, Favoritos, Negocios Lista/Mes, y `animate-pulse` de esqueletos → `Esqueleto`.
  **Radar rediseñado (`/radar`, mismo día, sin aprobar):** encabezado de 22 px sin cuadro de ícono; contador sin círculo;
  botones Puente / Exportar Excel / Actualizar ahora con el estilo del kit (solo «Actualizar ahora» o «Asignar» van en
  teal sólido); los 5 KPI usan `Indicador` (sin íconos de color) y siguen filtrando al hacer clic; filas y tarjetas con
  superficie blanca única (sin barra lateral ni tinte por semáforo), estados con `Estado` (tipo, estado MP, prefiltro,
  viabilidad, «Cierra en N días / mañana» en rojo ≤3 y ámbar ≤7), tarjeta con `Datos`/`Dato` rotulados (organismo, región,
  monto, publicada, cierre, asignada a, documentos, reparto), no leída = punto teal + título en semibold, acciones
  Descartar / Asignar / Ver detalle. Se arregló un «0» suelto cuando el monto era 0. No se tocó el panel de Filtros ni la
  pestaña Palabras clave. Visto en Chrome a 1366 px, claro y oscuro, vistas Lista y Tarjetas.
  Vistas: Radar, Análisis, Perfil, Favoritos, Empresas, Órdenes de compra, Negocios. Sin ver: 800 px, modo oscuro
  (Negocios semana tiene tarjetas claras sobre fondo oscuro: falta `dark:`). Series de gráficos que usaban índigo y teal a la vez pueden haber quedado con
  dos series del mismo color: revisar.
- **licitank-ui aplicada a Ganadas/Perdidas (`/adjudicadas`) (2026-11-20, pedido del dueño; sin aprobar aún).** El menú
  sigue diciendo «Ganadas/Perdidas» (el dueño pidió dejarlo así). Front: `Encabezado` con Exportar + buscador; torta `Dona`
  ganadas/perdidas con la efectividad al centro (clic en la torta o la leyenda = filtra, igual que las pestañas); «Última
  ganada / perdida» al pie de la torta (antes eran pastillas con degradado y emoji); `Indicador` Ganadas · Perdidas ·
  Monto ganado (se quitó «Tasa de éxito»: repetía el centro de la torta); `Pestanas` para el resultado y para
  Lista/Tarjetas; `Estado` con punto en vez de pastillas; sin barra de color lateral ni índigo; rótulos sin MAYÚSCULAS;
  `Tarjeta`/`Datos`, `Vacio`, carga con `Esqueleto` (sin `animate-pulse`); paginación teal; fechas «12 nov». **Lista por
  ancho del panel** (`@container`, tabla desde `@5xl`): pasó de 10 a 8 columnas. El perfil se ve solo con iniciales (el
  nombre va en el tooltip) y «OC llegó / aceptada» va bajo el N° de OC, porque a 1366 px con el menú no cabía.
  **Cifra:** «Monto ganado» sumaba lo OFERTADO cuando MP no traía el monto adjudicado a nosotros. Ahora suma solo
  `montoNuestro` de las ganadas, igual que Postuladas (en dev no cambia: ninguna ganada viene sin ese monto). Cuadra con
  la BD dev: 263 resueltas = 71 ganadas + 192 perdidas (quedan fuera 10 revocadas y 9 desiertas), monto ganado
  $1.919.252.437 (`scripts/scratch/_adjudicadas_cifras.mjs`). **Diferencia abierta con Postuladas:** allá salen
  72 ganadas y $1.930.227.812 porque la licitación 2408-179-LE26 tiene DOS negocios activos (ids 1243 Deyna y 1723
  «Asesor», ambos ADJUDICADA, $10.975.375). Ganadas/Perdidas cuenta una vez cada código y Postuladas no (331 postuladas
  = 330 códigos). Falta que el dueño decida si Postuladas y el Dashboard cuentan por código y si se borra el negocio
  repetido. Visto en el navegador a 1366 y 800 px, claro y oscuro. La consola no muestra errores propios (el aviso de
  hidratación del `<html>` por el modo oscuro sale en todas las pantallas).
  **«Por empresa» (mismo día, pedido del dueño: «identificar de cuáles empresas, con gráficos de torta»):** sección bajo
  el resumen con dos `Dona` («Ganadas por empresa» y «Perdidas por empresa»: total al centro, leyenda con cantidad y %) y
  una tarjeta «Efectividad por empresa» (ganadas / resueltas de cada una, barra y monto ganado). «Empresa» = la empresa
  PROPIA con que se postuló (`empresa_nombre` del negocio), no el competidor adjudicado. Color fijo por empresa en los tres
  bloques; «Sin empresa» va en gris y no filtra. Tocar una empresa filtra toda la pantalla (lo mismo que el filtro
  Empresa): las demás se atenúan y aparece el botón «Viendo solo X» con la X para quitarlo. Las tortas usan la base SIN
  el filtro de empresa, para poder pasar de una a otra. Cuadra con la BD dev (`scripts/scratch/_adjudicadas_por_empresa.mjs`):
  Inversiones Claro ARZ 41 ganadas / 148 perdidas (22 %, $1.317.424.320), Comercial MP 26 / 42 (38 %, $551.520.862), sin
  empresa 4 / 2 ($50.307.255); los montos suman el total de $1.919.252.437. Visto a 1366 y 800 px, claro y oscuro.
  **Corrección del dueño (mismo día):** «26 de 68 ganadas» no se entendía. La tarjeta pasó a llamarse «¿Qué tan seguido
  gana cada empresa?», dice la fórmula (ganadas ÷ (ganadas + perdidas), solo con resultado en MP) y por empresa muestra
  «38 % de efectividad» en grande, una barra partida verde/roja y «26 ganadas · 42 perdidas · 68 con resultado · ganó $…».
  **«Competidores que nos ganaron» (pedido del dueño; antes se titulaba «¿A quién le perdimos?» y el dueño pidió
  palabras más claras):** se arma con las líneas del acta de cada PERDIDA. Competidor = RUT sin
  puntos (si falta, el nombre); monto de cada línea = precio × cantidad adjudicada, igual que el total del acta. Hay dos
  tarjetas. La torta «Cuánta plata se llevaron» muestra los 6 que más se llevaron + «Otros N competidores» y lleva una
  frase que la lee («Nos ganaron 206 competidores distintos. Los 6 que más se llevaron suman el 24 %»), porque sin ella
  «Otros» (76 %) no decía nada. La lista «Quién nos ganó más veces» cuenta las licitaciones donde se llevó ≥1 línea,
  muestra 8 y tiene «Ver los N». Tocar un competidor filtra SOLO la lista y las pestañas a esas perdidas. El resumen, los
  KPIs y «Por empresa» NO aplican ese filtro: daban «0 % de efectividad», como si nunca le ganáramos. Cuadra con la BD
  dev (`scripts/scratch/_adjudicadas_competidores.mjs`): 192 perdidas, 0 sin detalle por línea, 206 competidores,
  $7.119 MM; Fernando Veloso 10 licitaciones, Jiménez Segovia 6, Dercomaq 4 ($171,1 MM); Peña Spoerer el mayor monto
  ($610,7 MM). **Kit `Dona`:** nueva prop `formato` (montos en la leyenda y el centro), el centro con `px-7` (un nombre
  largo se salía del anillo) y la leyenda con `max-w-md` (en pantallas anchas los números quedaban lejos). Revisar que
  `/dashboard` y `/postuladas` sigan bien. Visto a 1366 y 800 px, claro y oscuro.
  **Detalle por competidor (pedido del dueño: «por empresa y qué licitaciones»):** cada fila de «Quién nos ganó más veces»
  se abre (`FilaCompetidor`) y muestra (1) «Nos ganó cuando postulamos con» + cada empresa NUESTRA y cuántas veces, y (2)
  «En estas licitaciones»: nombre con enlace a `/licitacion/<código>`, código, empresa con que postulamos, fecha de
  adjudicación, lo que se llevó ese competidor y «toda la licitación» o «N de M líneas». El botón del pie «Ver estas N en
  la lista de abajo» es ahora lo que filtra (antes filtraba el clic en la fila; la torta sigue filtrando con el clic).
  Cuadra con la BD dev (`scripts/scratch/_adjudicadas_competidor_detalle.mjs 14205876-6 … dev`): Fernando Veloso 10
  licitaciones = 7 Claro ARZ + 3 Comercial MP, $123.758.623; 2426-21-LP26 = 41 de 53 líneas, $31.798.353. Se corrigió
  «licitaciónes» (tilde de más) y el título pasó a «Competidores que nos ganaron». Visto a 1366 y 800 px, claro y oscuro.
- **licitank-ui aplicada a `/dashboard` + revisión de cifras** (2026-11-20, pedido del dueño: «datos exactos, nada errado
  ni inventado»). OJO: el Dashboard real es `app/dashboard/page.tsx`; `app/page.tsx` es el **Buscador** (en la primera
  lista lo rotulé mal). Front: `Encabezado`, `Indicador` (ahora con `info` = ficha «cómo se calcula» y `href`), `Dona`
  nueva en `kit/Dona.tsx` (torta con título que dice qué mide, total al centro, leyenda con cantidad y %), barras con
  cantidad y %, MAYÚSCULAS y `font-black` fuera de `AnaliticaGestion`, `@container`, estados con punto. Se quitaron 2
  gráficos que repetían datos («Negocios en trabajo» torta = «Negocios por etapa» barras; torta «Asignadas por perfil» =
  «Seguimiento por perfil»). **Cifras corregidas:** (1) «Distribución de viabilidad» solo contaba el semáforo antiguo:
  en producción 29 de 71 analizadas eran solo v4 y no salían → ahora manda `nivel_atractivo` y cae al semáforo
  («escala anterior»); (2) «Negocios en trabajo» incluía ganados, perdidos, desiertos y revocados → se llama «Negocios
  por etapa» y lo dice; (3) «Próximos cierres» del usuario contaba las 6 filas del listado (máx. 6) → total real
  (`proximosCierresTotal`; dev 13, prod 26); (4) días al cierre con `Math.ceil` («1d» cuando cierra hoy) → días de
  calendario de Chile («Hoy», «Mañana», «Jueves 24»); (5) tendencia omitía los días sin detecciones → 14 días completos
  con 0; (6) montos «$3.0B» → «$3.011 MM»; (7) **analítica**: «Éxito competitivo» daba 25 % (71 de 284) porque contaba
  Desierta/Revocada como perdidas y no respetaba la readjudicación manual → ahora 27 % (72 de 264) y «Monto neto real»
  $1.930.227.812, IGUAL que Postuladas (regla del dueño: Desierta/Revocada no entran a la efectividad). Buscador
  (`app/page.tsx`): se quitaron «850 organismos» y «118.000+ proveedores», cifras escritas a mano que nadie calculaba.
  Verificado contra la BD con `scripts/scratch/_dashboard_cifras.mjs` (solo lectura; 2º argumento `dev` = BD Docker :3308,
  la que usa el servidor local; sin él = VPS por túnel 3307): radar 174, sin asignar 17, usuarios 72/84, prefiltro
  34/116/23, negocios por etapa (suma 484) y viabilidad 13 coinciden. Visto en navegador a 1366 px, claro. Sin ver:
  800 px, modo oscuro, vista de usuario no admin. **Pendiente:** el bloque «Pipeline y desempeño» de `AnaliticaGestion`
  arranca con filtro «Estado 5» preseleccionado y muestra 0 / $0 (confunde); sus sub-estados ahora cuentan Desierta/
  Revocada dentro de «Cerrada sin apertura / Con apertura sin marcar» (falta un sub-estado propio); `AnaliticaGestion`
  sigue sin rediseño completo; colores de etapa (`pipeline.ts`) siguen con morado/índigo; el desarrollo local usa datos
  de prueba (63 de 72 «usuarios activos» son @sim/@licitank.test) — en producción son 9 de 21.
- **licitank-ui aplicada a `/postuladas`** (2026-11-20, pedido del dueño: probar la skill nueva en una pantalla de uso
  diario). Solo lo visual en `app/postuladas/page.tsx`, misma API, filtros y lógica. Encabezado con `Encabezado`
  (Exportar + buscador h-9); KPIs con `Indicador` dentro de `Lista` (4 + los de desierta/revocada/suspendida solo si
  hay); resultado como `Pestanas` con contador (pierden el color por pestaña); filtros con `Boton`, rótulos sin
  MAYÚSCULAS, filtros activos como chips neutros (punto de color donde significa algo). Tarjeta de cada postulada:
  sin barra de color lateral, sin cajas dentro de cajas, estado/apertura/fechas como texto con punto o ícono gris,
  «Nosotros» en verde sin MAYÚSCULAS, datos con `Dato`, formulario de edición con campos h-9 y «Guardar cambios /
  Guardando…», documentos propios como filas, índigo/violeta → teal, `font-bold/black` → `font-semibold`, se quitó el
  `<style>` con `pp-pulse` y degradados, carga con `TarjetaCargando`, vacío con `Vacio`, error con `Banner`, grillas
  por `@container`. `tsc` sin errores nuevos; eslint sin avisos nuevos (quedan los `any` y `set-state-in-effect` que
  ya existían). Falta que el dueño la apruebe. Siguiente candidata: Dashboard.
  **Ajuste (2026-11-20, el dueño vio capturas):** las líneas de tendencia dentro de los indicadores se sacaron
  («no sacamos nada de poner un gráfico si no se entiende a qué se refiere»). Ahora arriba va una **torta** con
  título «Resultado de las N postuladas», efectividad al centro, leyenda con cantidad y % y nota de cómo se calcula;
  la leyenda filtra la lista como las pestañas; a la derecha 4 indicadores (Ganadas, Perdidas, En evaluación, Monto
  ganado). Regla: todo gráfico lleva título que diga qué mide, leyenda con números y una línea de cómo se calcula.
  Fila de la tarjeta: resultado bajo el título, fechas a la derecha, monto con línea separadora, organismo solo si
  existe; detalle sin datos vacíos y con barra «oferta frente al presupuesto». **Visto en navegador** (panel de
  Claude, sesión del dueño) a 1366 y 800 px, modo claro, sin errores de consola; modo oscuro sin ver.
- **licitank-ui aplicada a `/aprobaciones`** (2026-11-13, pedido del dueño: «poco intuitivo para aprobar lo que mandan
  Negocios o Compras»). Solo lo visual, misma API y mismas acciones. Tarjeta de licitación
  (`TarjetaNegocioAprobacion.tsx`): arriba dice «Falta tu visto bueno en Técnico/Comercial»; los bloques son filas
  (el listo primero, con Rechazar + Aprobar teal); el bloque que aún prepara el asistente queda sin botones
  (antes salían grises deshabilitados); «Aprobar técnico y comercial» solo si los DOS están listos (con uno era
  el mismo botón repetido); cierre en días de calendario («Cierra el lunes 17») con punto de color.
  Compras (`ItemAprobacionCompras.tsx`): tipo = ícono gris + texto, cada fila dice dónde se aprueba, botón teal
  «Revisar y aprobar en Compras». Página: `Encabezado`, 4 cuadros que hacen de pestañas (se quitó la fila de
  pestañas repetida), filtros de cierre «Urgentes / Cierran pronto / Con tiempo» (antes Rojo/Amarillo/Verde),
  carga con esqueleto, vacíos con `Vacio`. Sin índigo/violeta. `tsc` ok; visto en localhost:3000 el 16-nov (BD Docker :3308) en claro y oscuro, sin pulsar
  aprobar/rechazar. Falta que el dueño lo apruebe. Detalle: la causal «el bloque comercial no tiene aprobación vigente…
  apruebe en /aprobaciones» sale en la misma bandeja (texto del backend, `semaforo-auditor.ts`); queda redundante ahí.
- **licitank-ui aplicada a Compras → «Seguimiento · Comparativo»** (2026-11-05, pedido del dueño):
  `ResumenComparativoCard.tsx` y el modal `CompararOcModal.tsx`, solo lo visual. Detalle en `compras.md`.
  Visto en localhost con 1154, en modo claro y oscuro; falta que el dueño lo apruebe.

