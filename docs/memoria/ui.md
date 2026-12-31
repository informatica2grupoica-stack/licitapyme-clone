# Interfaz compartida

Traspasado desde la memoria personal el 2026-10-27; las fechas son de cuando se decidió.

> Historial: `docs/memoria/historial/ui.md` (no leerlo entero: buscar con grep el código de licitación, negocio o archivo).
> «Sin commit / sin desplegar» vale solo para el día en que se escribió: comprobar con `git log`.

## Decisiones vigentes del dueño

- **Ventana «Mandar a pago» aprobada por el dueño (2026-12-31, vista con su sesión: «se ve bien»; sin commit ni desplegar).** Total, pagado y falta con barra recta; pagos en renglones con el monto a la derecha; los problemas arriba y lo que está bien al final (`MandarAPago.tsx`). Vista a 1366 y 800 claro, 375 oscuro. Detalle en `compras.md`.
- **Pendiente, el dueño lo ve después (2026-12-31):** en el celular (375 px) la tarjeta de órdenes de Compras (`RepartoAdminCard`) se sale hacia el lado y hay que deslizar para llegar a «Mandar a pago». Es de antes; la ventana sí se ve bien. No arreglar hasta que lo pida.
- **Avisos con react-hot-toast (2026-12-31, librería elegida por el dueño; sin commit ni desplegar).** Los de abajo a la derecha, en todo el sistema. Las pantallas siguen usando `useToast` (`app/components/ui/toast.tsx`), nunca la librería directo. Máximo 3 a la vez.
- **Alerta al centro (`useAlerta`, `app/components/ui/alerta.tsx`, 2026-12-31, pedido del dueño).** Para lo que hay que leer sí o sí: si un pago resultó o no, y por qué. No se cierra sola y el foco parte en cerrar, para que un Enter no suba un pago. Hoy solo en pagos.
- **Casilla del flete en Compras (`CasillaFlete.tsx`, 2026-12-28).** «Flete de X $268.980 neto, aparte»; desmarcada: monto tachado y «no se suma». En «Tu compra» y «Por proveedor»,
  y «+ flete $X» bajo el precio de cada oferta. **Vista en navegador con la base local** (`dev-bd-local`, puerto 3010): 1366 y 800 claro, 375 oscuro. Falta que el dueño la apruebe.
- **«Pagos por hacer» sin despliegues (2026-12-30; maqueta aprobada por el dueño, código local).** **Regla del dueño:** no quiere «un sin fin de despliegues»: el detalle se abre en su propia pantalla o en una ventana, no hacia abajo. Licitaciones en tarjetas, 4 por línea → pantalla con cuatro cuadros que eligen la lista → ventana por OC (`AvanceLicitacion.tsx`, `VistaPagos.tsx`). Visto a 1366 y 800 claro, 375 oscuro. Detalle en `compras.md`.
- **«Pagos por hacer» como lista corta (2026-12-30; local, sin commit, falta que el dueño la apruebe).** Cada pago es un renglón que se abre al tocarlo; van agrupados por lo que falta
  (`situacion()` en `VistaPagos.tsx`: listos para subir primero, falta llamar, falta autorizar, falta la cuenta, no se pueden subir; en el banco: revisar / esperan al jefe). **Regla:** cualquier problema
  (plata de más, falta cargar, robot cortado) tiene que leerse con el pago cerrado. «Marcar subido» ya no sale mientras falte algo. Solo visual: no cambia datos ni validaciones. Visto con datos del VPS a 1366 (claro), 800 y 375 (oscuro).
  **Color del estado difuminado a la derecha (pedido del dueño, 2026-12-30):** verde, naranjo o rojo, notorio, en toda fila de Pagos por hacer (`FondoBanco`, `FONDO`); «Subido» va en teal. El banco queda a la izquierda. Visto a 1366, 800 y 375 px y oscuro, con datos disfrazados; sin commit ni desplegar.
  **Logo del banco difuminado de fondo, a la izquierda (pedido del dueño, 2026-12-30):** `FondoBanco`; cambia al elegir otro banco y queda en los ya subidos y cerrados. Sin banco elegido dice «Sin banco». **Regla del dueño:** el texto se lee sin dificultad: el logo va completo en su propio espacio y nada se escribe encima; bajo ~900 px de panel queda solo el color.
- **Pantalla «Pagos por hacer» (`/compras/pagos`, 2026-12-28).** Tres pestañas, una tarjeta por pago con datos para copiar al banco y ventana para subir, devolver o marcar pagado. Vista en navegador local a 1366 y 1280 (claro) y 375 (oscuro). El dueño no la ha aprobado todavía.
- **Pantalla «Conciliación» (`/compras/conciliacion`, 2026-12-28).** Portada teal con lo que salió sin respaldo, seis estados que filtran al tocarlos y dos vistas
  («Por licitación» con orden → pago → factura → resultado; «Pago por pago»). Vista con datos de ejemplo a 1366, 800 (oscuro) y 375; **falta verla con sesión real y que el dueño la apruebe**. Detalle en `bancos.md`.
- **Reclamos del organismo bajo el título (2026-11-23, pedido del dueño).** Pieza nueva `app/components/ui/ReclamosOrganismo.tsx`
  (punto + texto con `Estado`): verde «Sin reclamos en 12 meses», ámbar 1–4, rojo 5 o más (umbrales PROPUESTOS por mí, el dueño
  no los fijó), gris «Reclamos: sin dato» (sin dato ≠ sin reclamos). Dato = `reclamos_12m` (API `CantidadReclamos`, sin
  migración ni llamadas nuevas). Puesta bajo el organismo en `/licitacion/[codigo]` y en la cabecera de `/negocios/[id]`
  (solo si `oportunidad` ya cargó). `tsc` limpio; **sin ver en navegador** (el servidor del dueño en :3000 pide login).
  Falta: ver a 1366/800 px claro y oscuro, comprobar cuántas licitaciones traen el dato y que el dueño fije los umbrales.
  `eslint` de esas dos páginas ya traía errores (any, memoización) ajenos a este cambio.

- **Filtros por URL en Negocios y Radar (2026-11-20, pedido del dueño):** `/negocios?estado=PERDIDA` (ids de etapa
  separados por coma, solo los que existen), `&analista=correo` (coma), `&vista=lista|semana|calendario` (con `estado` y
  sin `vista` abre en lista: el calendario esconde las resueltas); `/radar?gestion=sin_asignar|asignadas|descartadas|
  no_leidas|excluidas_pref|todas`, `?decision=PASA|REVISION_HUMANA|EXCLUIDO` (sin `gestion` = `todas`, que cuenta
  descartadas y asignadas como el Dashboard). Si la URL trae filtros, mandan sobre lo guardado en sessionStorage y se
  parte de cero (en el radar sin filtro de estado ni de tipo = mismo universo que el Dashboard). Enlaces en el
  Dashboard: «Sin asignar» → radar sin asignar; «Pasan el prefiltro» y cada fila de «Prefiltro automático» → radar
  por decisión; «Negocios por etapa» → «Ver <etapa> en Negocios»; cada persona → «Ver sus negocios» (con la etapa si
  hay). Cuadra con la BD local: negocios Perdida 212, Consuelo+Perdida 39, radar sin asignar 17, radar PASA 34.
  **Hallazgo:** «Pasan el prefiltro» (34 dev; 298 prod) incluye las descartadas y asignadas después (en prod solo 67
  de 298 siguen libres): el texto decía «sin ser descartadas», falso → corregido el texto y se avisa en la ficha.
  «Sin asignar» puede salir unas pocas menos en el Dashboard que en el radar (el radar lista las Revocada). Visto en
  navegador a 1366 px. Sin ver: 800 px, modo oscuro.
- **`/dashboard` y `/postuladas` dados por realizados por el dueño (2026-11-20):** cifras revisadas contra la BD y
  front con licitank-ui; no volver a rediseñarlos sin que lo pida. Siguiente: decidir si Negocios y Radar leen
  filtros de la URL (para que los clics del dashboard lleven a la lista ya filtrada).
- **Dashboards interactivos (2026-11-20, pedido del dueño)** — regla agregada a la skill `licitank-ui` («Dashboards y
  gráficos: interactivos y exactos»). Hecho en `/dashboard`: `Dona` con hover cruzado (tajada ↔ leyenda, el centro
  muestra el valor) y clic opcional; «Negocios por etapa» elegible (clic filtra, las demás se atenúan) y filtra
  «Seguimiento por perfil» (quién tiene esa etapa; chip con X para quitar); cada persona se abre y muestra su
  reparto por etapa (clic en una etapa = filtra). En `AnaliticaGestion`: clic en una persona del «Por analista»
  filtra TODO el tablero; si el filtro inicial «en trabajo» deja 0 se explica y hay botón «Ver las N vigentes».
  **Cifra corregida:** «Postuladas por sub-estado» metía Desierta/Revocada en «Cerrada sin apertura» / «Con apertura,
  sin marcar» → sub-estado propio «Desierta / revocada» (19 en dev = 10 revocadas + 9 desiertas, suma 331); la API
  manda `adjEstado` (texto de `adjudicacion_cache.estado`, el mismo de Postuladas). Visto en navegador a 1366 px.
  No hay navegación con filtros a `/negocios` ni `/radar` desde los gráficos: esas pantallas no leen parámetros de la
  URL (si se quiere «clic en etapa → Negocios filtrado», hay que enseñarles `?estado=`).

- **Skill licitank-ui ampliada + Figma** (2026-11-20, pedido del dueño): se agregaron formularios, tablas, avisos,
  textos y formatos chilenos, accesibilidad, escalas fijas de espacios/esquinas/íconos y un ejemplo antes/después;
  se resolvieron contradicciones (bento con `@container`, cuándo `rounded-xl` vs `2xl`, maqueta solo para pantallas
  nuevas). Roboto ahora carga 600 en `app/layout.tsx`; `--color-primary` (sin usos) pasó de índigo a teal.
  Figma «LICITANK — Sistema de diseño»: https://www.figma.com/design/2cFgWOJU5Ww4j9bnvFbngd (componentes solo
  en claro por el plan Starter). No visto en navegador.

- **`/aprobaciones` con información de qué se trata** (2026-11-16, pedido del dueño: «que entregue información relevante»).
  Cada tarjeta trae una franja de 4 datos (`@container`, 2 o 4 columnas): Licitación = presupuesto publicado
  (`negocios.licitacion_monto`), nuestra oferta con barra contra el presupuesto (rojo si se pasa), cierre con fecha y
  hora, quién lo prepara; Compras = presupuesto, cuántas cosas y de qué tipo, quién lo manda, cuánto espera. El bloque
  listo lista sus puntos (título + valor, `puntos` nuevo en `GET /api/aprobaciones`, solo lectura); el que aún prepara
  el asistente no los muestra. Se ocultan en la tarjeta las causales `BLOQUE_*_SIN_APROBAR` (se resuelven ahí mismo).
  Compras: «Bajo el presupuesto 20,5 %» en vez de «Sobre el presupuesto −20,5 %» (`compras-bandeja-aprobacion.ts`).
  Visto en localhost a 800 y 1366 px, claro y oscuro; sin pulsar aprobar. Falta que el dueño lo apruebe.

- **Barra de gestión del negocio en vez de columna derecha** (2026-11-09, pedido del dueño): en `/negocios/[id]`
  la columna de Estado/Responsable/Historial pasó a una franja fija (`sticky`) bajo el título, con
  `GestionAside variante="barra"`: Estado (se abre hacia abajo), En proceso, Descartar, Responsable
  (clic = Reasignar, admin), Cierre, semáforo «N días sin cambios» (punto, sin animación), Fechas
  (Asignación/Publicación/Cierre), N archivos (lleva a Documentos), Historial y menú ⋯. **Historial** = panel
  que se desliza desde la derecha (Esc / clic fuera cierran). **«Productos a costeo» escondido** con
  `MOSTRAR_PRODUCTOS_COSTEO = false` en `GestionAside.tsx` (código y API intactos). `/licitacion/[codigo]`
  sigue con la columna (`variante="columna"`, por defecto). Las «Líneas de negocio» ya no salen en la barra
  (siguen en el Resumen). Timeline del historial sin pastillas. `tsc` limpio; NO visto en navegador (login).

- **Menú lateral ordenado por etapa** (2026-10-28, pedido del dueño antes de sumar más módulos):
  PRINCIPAL (Dashboard, Negocios, Aprobaciones, Postuladas, Ganadas/Perdidas) → EJECUCIÓN (Compras,
  Proyectos (Obuma), Órdenes de compra, Entregas, Proveedores, Fleteros) → OPORTUNIDADES (Radar,
  Buscador, Puente, Analizadas, Descartadas) → ANÁLISIS (Análisis de licitación, Memoria, Historial)
  → MI EMPRESA (Perfil, Empresas, Mi equipo, Líneas negocio, Reglas de la IA) → ADMINISTRACIÓN
  (Usuarios, Empresas-cliente, Errores reportados, Gasto de IA) → SOPORTE (Mis reportes de error).
  El dueño eligió el nombre «PRINCIPAL» para el primer grupo, lo de venta primero y ejecución justo
  después. Solo cambió el orden y los grupos (`NAV_GROUPS` en `AppLayout.tsx`); permisos y nombres
  de cada entrada iguales. Lo nuevo que se agregue va al grupo de su etapa.
  Verificado: `tsc` sin errores; NO visto en navegador (pedía login).

- **Sistema de diseño `licitank-ui`** (2026-10-28): el dueño pidió una skill única para que todo el
  SaaS se vea moderno y profesional (tipografía, animaciones y tarjetas modernas) sin aspecto IA, y
  aplicarla pantalla por pantalla. Vive en `.claude/skills/licitank-ui/` (reemplaza a
  `ui-sin-aspecto-ia`), los componentes en `app/components/ui/kit/`, los tokens en `globals.css` y
  la referencia viva en `/ui-kit`. Primera pantalla aplicada: Resumen del negocio
  (`ResumenNegocio.tsx`), solo lo visual.
- **El dueño quiere «más moderno», no sobrio** (2026-10-28): rechazó la primera versión del Resumen
  (texto con puntos, todo gris: «no me gusta nada») y eligió una **grilla bento**: viabilidad grande
  con medidor de 7 tramos, oferta vs. presupuesto con barra que se llena (% y margen al tope),
  cierre y adjudicación/productos en bloques chicos con ícono en cuadro suave, `rounded-2xl`.
  El texto repetido (resumen = motivo de exclusión) se muestra una sola vez. Ese es el estilo a
  seguir en las demás pantallas.
- **Resumen completo reordenado** (2026-10-28, pedido «optimizar espacios, se ve plano»): bento arriba;
  luego descripción + bases a la izquierda (2/3) y recorrido en columna lateral fija (1/3); los
  paneles de datos en columnas que se rellenan (`columns`, sin huecos). Las líneas de negocio van al
  pie de la descripción. `FichaMPBases` pasó a UNA tarjeta con pestañas (Plazos como línea de tiempo
  con el próximo hito marcado, Criterios con barra de ponderación) — también cambia en el Resumen de
  `/licitacion/[codigo]`, que usa el mismo componente.
- **Encabezado y menú del negocio** (2026-10-28, aprobado seguir): encabezado con código, tipo y estado MP
  como texto con punto, título 22–24 px y organismo sin MAYÚSCULAS forzadas; aviso «Este negocio ganó»
  como tarjeta con acción. `MenuNegocioLateral` (compartido con `/licitacion/[codigo]`): activo en teal
  con fondo que se desliza, Auditor sigue en ámbar, contadores sin pastilla; `SeccionTabs` con
  subrayado teal deslizante (también en Resultado/Competencia).
- **Sin repetir Plazos ni Criterios** (2026-10-28, decisión del dueño): la tarjeta de bases (`FichaMPBases`)
  ya no tiene esas pestañas; viven solo en las pestañas Fechas y Criterios del Resumen. Fechas en bento
  (próximo hito + avance + línea de tiempo horizontal `kit/LineaTiempo`), Criterios con reparto en barra,
  «dónde se gana» y anillo por criterio (`CriteriosSection`, compartida con `/licitacion`; la pestaña
  Viabilidad sigue con `CriteriosEvaluacionV4`), Comentarios como «Conversación del equipo» con el color
  de cada persona (`colorUsuario`).
- **Documentos sin rellenar ni enviar al Auditor** (2026-10-28, decisión del dueño): en `DocumentosSection`
  (compartida con `/licitacion`) se quitaron «Rellenar anexo», «Generar todos» y «Enviar al Auditor
  Técnico» (incluido mandar el costeo al Motor Comercial): eso se hace desde el Auditor. Quedan ver
  (clic en el nombre), preguntar a la IA, separar anexos, descargar, subir, mover entre cajas y el
  estado en el Auditor como punto + texto. Cajas en columnas sin huecos, vacías al final. La tarjeta
  «Empresa con la que se postula» SE QUEDA en Documentos (ahí se elige con qué empresa se llenan los anexos).
- **Viabilidad, primera pasada** (2026-10-28): encabezado de nivel en bento (nivel grande con medidor de
  7 tramos, acción, «Definitivo / Revisión humana» con punto), 4 tarjetas clave sin barra de color ni
  pastillas, pestañas con subrayado teal deslizante y el molde `Bloque` de todas las pestañas al estilo
  kit. Barrido en los 5 archivos de la vista: violeta/índigo → teal, sin `font-black` ni rótulos en
  MAYÚSCULAS. Aplicado IGUAL en las dos copias: `app/licitacion/[codigo]/sections/` (ICA) y
  `app/components/cv/viabilidad/` (multi-cliente); solo difieren en las rutas de API. Script:
  barrido reutilizable en el scratchpad de la sesión, no en el repo.
- **Viabilidad: pestañas con forma de pestaña + «Cómo ganar» en bento** (2026-10-28, pedido del dueño: «que
  parezcan pestañas a simple vista»): `VistaViabilidadV4` ahora tiene pestañas con borde y esquinas
  superiores; la activa es más alta, lleva barra teal arriba y se funde con el panel gris de abajo.
  Cómo ganar: «Se gana en» y «Dónde se decide» como dos bloques suaves (sin fondo sólido), lectura
  comercial, Para ganar / No quedes fuera lado a lado, criterios con barra de reparto, anillo por
  criterio y paleta teal/pizarra/ámbar (sin morados), Estrategia con tarjetas neutras. Aplicado igual
  en las dos copias (ICA y `app/components/cv/viabilidad/`).
- **Viabilidad: criterios interactivos, ley marcada y citas con «Cita»** (2026-10-28, pedido del dueño):
  la barra de reparto, la leyenda y el aviso «dónde se gana» llevan al criterio (hover resalta, clic
  abre y desplaza); cada criterio se abre/cierra y hay «Contraer/Expandir todos». «Cómo puntúa / Cómo
  se gana» va en un recuadro con la frase clave en negrita; «Ley del mínimo/máximo» es una marca verde
  con trofeo (única excepción a «sin pastillas»: lo pidió el dueño). Estrategia: filtros por tipo de
  jugada, peso del criterio en grande, «Qué hacer» destacado. **Citas**: `Cita` ya no muestra el nombre
  del archivo sino «Cita · numeral · pág. N» (el nombre queda en el tooltip); vale para TODAS las
  pestañas y las dos copias. **Cita y ojo son lo mismo; el botón muestra SOLO «👁 Cita»** (numeral y página quedan en el tooltip) (el dueño lo aclaró): un solo botón «👁 Cita ·
  numeral · pág. N» que abre el visor en la página y resalta la frase; ya no hay un ojo aparte.
- **Viabilidad → Admisibilidad** (2026-10-28): arriba 5 tarjetas resumen clicables (Requisitos que dejan fuera,
  Visita técnica, Muestras, Garantías, Firma) con punto de color y que desplazan a su sección; requisitos
  plegables con «Contraer/Expandir todos»; «Si no se cumple…» como fila roja suave; visita y muestras con
  rótulo/valor sin cajas anidadas; garantías sin pastillas (punto + texto). Dos copias iguales.
- **Viabilidad → Plazos y multa** (2026-10-28): arriba 3-4 tarjetas resumen clicables (Plazo previo, Plazo de
  entrega, Multa, Tope); Entrega y Multa en bloques rotulados. **El Plazo previo se queda como TABLA** (el
  dueño rechazó la línea de tiempo vertical: «dejalo tipo tablas»), con columnas Hito · Se cuenta desde ·
  Plazo, **la cita pequeña DEBAJO del nombre del hito** (no en columna aparte) y fila total en teal suave.
- **Viabilidad → Productos y Preparación** (2026-10-28): Productos sigue como TABLA (Línea · Producto ·
  Cantidad · Tipo, se abre la ficha técnica) con 4 tarjetas que FILTRAN (número grande + punto; la activa
  con borde teal), chips de línea en teal suave, «Expandir/Contraer todos», y las pastillas (Libertad de
  oferta, Precio libre, ± cantidad, por revisar, Específico/Genérico) pasaron a punto + texto. Preparación:
  arriba las mismas tarjetas resumen clicables de Admisibilidad (`ResumenAdm`); «Para postular» y
  «Advertencias» lado a lado en bloques suaves; documentos y anexos en listas con antigüedad / «Por cruce»
  como punto ámbar; documentos a crear en tarjetas neutras con «Contenido exigido» rotulado. Sin violeta.
  Dos copias iguales. **Sin ver en navegador** (el dev server de otra sesión pedía login).
- **Viabilidad en notebook** (2026-10-28, el dueño: «en un monitor se ve bien pero en un notebook no»): en
  1366 px, con el menú de la app (256 px) y el del negocio, al panel le quedan ~830 px, pero los cortes
  `lg:`/`xl:` miran la PANTALLA y metían 4-5 columnas igual. Ahora `VistaViabilidadV4` es `@container` y
  `viabilidad-v4-bloques.tsx` usa container queries: `sm→@xl`, `md→@2xl`, `lg→@4xl`, `xl→@6xl`; tarjetas
  resumen en 3-4 columnas desde `@2xl` (5 solo desde `@4xl`), tarjetas clave en 4 solo desde `@6xl`. CSS
  generado comprobado; sin ver la pantalla (pide login). Regla agregada a la skill `licitank-ui`.
- **Modal al pinchar una licitación en `/negocios`** (2026-10-28, pedido del dueño: «algo breve»):
  `NegocioDetalleModal` (`app/negocios/page.tsx`) pasó a `max-w-xl` con el kit: código · tipo · estado
  con punto, título, organismo · región en una línea; `Datos` (Cierre «Hoy/Mañana/día», Presupuesto,
  Ofertado, Documentos N, Responsable); viabilidad con nivel + puntaje + medidor de 7 tramos, resumen y
  recomendación a 2 líneas y solo el NÚMERO de riesgos. Se quitaron del modal la descripción, la lista
  de documentos, ventaja competitiva y el detalle de riesgos (están en el negocio). Sin ver en navegador.
  **Bug arreglado ahí mismo:** el modal decía «Sin descargar» aunque la tarjeta decía «Descargados»:
  `GET /api/negocios/[id]` pedía `nombre_archivo, url_local, url_original` a `documentos_cache`, columnas
  que NO existen (son `documento_nombre`, `documento_url_local`; no hay URL original), y el `.catch`
  lo tapaba devolviendo lista vacía. Ahora usa alias y sin `LIMIT 30`, así `total_documentos` es el real
  (3712-74-LP26 → 7, probado contra la BD del VPS).
- **Viabilidad en `/negocios` = nivel v4 primero** (2026-10-28, el dueño vio tarjetas sin viabilidad que
  sí la tenían): la v4 guarda su nivel en `viabilidad_licitacion.nivel_atractivo` y deja `semaforo` /
  `score_total` en NULL (50 licitaciones solo v4; 183 tienen ambos y a menudo NO coinciden, p. ej.
  4022-19-LE26 semáforo «Media» vs v4 EXCLUIDO). `GET /api/negocios` y `/api/negocios/[id]` ahora
  traen `viabilidad_nivel`; en `app/negocios/page.tsx` `viabilidadDe()` usa el nivel v4 («Muy alto» …
  «Excluido», sin puntaje) y cae al semáforo antiguo si no hay v4. Igual que el Resumen del negocio.
  Tarjetas, lista, modal y Excel. Sin ver en navegador (pide login).

- **Pantallas sin aspecto «hecho por IA»** (2026-10-20): el estándar aprobado en `/negocios` vive
  en la skill `licitank-ui` (`.claude/skills/licitank-ui/`). Leerla antes de tocar
  cualquier front. Tailwind, no Mantine (no hay `MantineProvider`). Una sección por vez,
  mostrándosela antes de seguir.
- Evitar clichés de IA: fondo oscuro con gradiente animado, glassmorphism, blobs, contadores,
  índigo/violeta. Usar los colores del logo y maquetas con datos REALES del producto.
- Landing `/bienvenida`: la en uso es la original. Hay una nueva aprobada guardada SIN activar en
  `app/bienvenida/_nueva/`: si pide activarla, copiarla de ahí; no rediseñar de cero.
- Botón flotante rojo «Reportar error» (captura + marcas + observación) → `/admin/errores`.
- Chat IA flotante (Ctrl+J) con contexto de todo el negocio.
- Documentos descargados: sin backfill de los nombres viejos con timestamp (decisión del dueño).
- Documentos Propios se organizan en cajas manuales (arrastrar y soltar); la IA no reclasifica
  esos archivos.
- Sidebar angostable a íconos con tooltips.
- Componentes compartidos (Select, Banner, StatCard, ChartCard, MultiSelect); regla: toast para
  algo pasajero, banner para un estado que persiste.

## Pendientes conocidos

- Elegir tipografía en `/ui-kit` (Roboto actual vs Inter Tight vs Manrope) y aplicarla en `app/layout.tsx`.
- Decidir la propuesta de colores de etapa que se ve en `/ui-kit` (solo cambian Asignado, En proceso y
  Posible adj.).
- Viabilidad: las 5 pestañas de la v4 ya están rediseñadas (Productos y Preparación sin ver en navegador);
  faltan las vistas antiguas v2/v3 de `ViabilidadIAPanel` y la pantalla de carga/re-análisis.
- Negocio: falta el resto de secciones (Líneas, Auditor…) y el Resumen de
  `/licitacion/[codigo]` (`ResumenSection`) y su encabezado.

- Aplicar el estándar sin aspecto IA a las vistas Lista y Mes, al Dashboard y a los colores de
  etapa en `pipeline.ts` (afecta toda la app: decisión aparte).
- Chat general sobre todas las licitaciones (modo global) sin hacer. Huecos de datos que lo
  limitan (oct-2026): ~13.500 documentos sin texto, pocas adjudicaciones y ofertas guardadas.
- Filtros de Postuladas: confirmar con el dueño si los quiere multi-selección por dimensión.
- Backfill del Content-Type de ~8.000 objetos en R2 para que el visor de Office funcione en
  archivos viejos (opcional).
- Resaltado del «ojo» de citas en PDF escaneado (sin capa de texto).

## 2026-12-24 — Auditor del negocio en pestañas (pedido del dueño; sin aprobar, sin commit)
- Detalle en `auditor.md` (misma fecha). Visto en navegador con la base local a 1366, 800 y 375 px, claro y oscuro.

## 2026-12-22 — La barra de gestión del negocio va siempre desplegada, pero NO fija (pedido del dueño)
- **Regla del dueño:** Estado, Responsable, Cierre, Fechas e Historial se ven siempre al entrar, sin botón que los esconda o los haga aparecer. Al bajar se van con la página (dejarla pegada arriba quita espacio: rechazado). Solo quedan fijos el título y las pestañas.
- `uxV2.tsx` y `page.tsx`: fuera el botón «Gestión» y su memoria en el navegador (commit e38db725). `GuiaNegocio.tsx`: el botón «Decidir» solo abría esa barra; ahora los botones para decidir van en la misma guía (ver `negocios-dashboard.md`, 2026-12-22).
- Cierre, estado y responsable se repiten a propósito en el renglón del título: son los que quedan a la vista al bajar.
- Visto en local con un negocio inventado («Asignado», 1500 claro): arriba, al bajar, al volver y con el menú de Estado abierto. Sin ver en oscuro ni en celular.
- **Decisión del dueño (2026-12-22): por ahora solo web de escritorio; todo lo de celular se ve después, junto.**

## 2026-12-22 — Paso actual y pestañas principales del negocio más marcados (pedido del dueño; sin aprobar, sin commit)
- `GuiaNegocio.tsx`: «Vamos en el paso N de 6: X» y cada paso en su casilla: actual en teal sólido, hechos con visto bueno en teal claro, pendientes en gris.
- `uxV2.tsx`: las pestañas de la cabecera fija (Resumen, Documentos, Viabilidad…) llevan la activa en teal sólido, línea teal y sombra abajo; las de adentro siguen como lengüetas blancas. Regla: los dos niveles de pestañas no se deben ver iguales, porque al bajar quedan pegados.
- Visto con datos inventados a 1366 (claro y oscuro) y 375 (oscuro); sin ver en un negocio real (faltaba iniciar sesión).

## 2026-12-22 (madrugada) — Guía del negocio y chat (sin commit ni desplegar)
- Sin informe de viabilidad la guía ya no pregunta «¿Vamos con esta licitación?» (pasar a «En proceso» está bloqueado hasta tenerlo): en Viabilidad queda solo «Analizar».
- El chat flotante no cabía en pantallas bajas (~640 px): el encabezado y el botón de cerrar quedaban fuera, y tapaba «Guardar» del costeo. Ahora se ajusta al alto; sigue tapando lo que tiene debajo mientras está abierto.

## 2026-12-22 — Guía del siguiente paso y menos listas largas (pedido del dueño: más fácil para usuarios nuevos; sin aprobar, sin commit)
- Franja con el paso en que va el negocio y UN botón que lleva a hacerlo (`GuiaNegocio.tsx`, `negocio-siguiente-paso.ts`, `/api/negocios/[id]/avance`). Visto a 1366 claro, 800 oscuro y 375 oscuro.
- Buscador al asignar desde el radar; costeo en «Todas juntas»; «Resumen para decidir» primero en el Auditor. Visto a 1366 claro; sin ver en celular ni oscuro.
- Modo oscuro: el costeo tenía texto blanco sobre celdas claras. Clase `hoja-costeo` + reglas en `globals.css` (también los tonos `bg-teal-50/40`, `text-amber-800/80`… sin variante dark:).

## 2026-12-21 — Detalle del negocio: variante visual `?ux=v2` (PRUEBA local, sin aprobar, sin commit)
Skill `licitank-ux-audit`. Con `/negocios/<id>?ux=v2`: sin menú lateral del negocio, cabecera única compacta + pestañas horizontales (`app/negocios/[id]/uxV2.tsx`), veredicto y KPIs solo en Resumen, y en el Auditor tabla paginada (15) con filtros + detalle en panel lateral y diagnóstico plegado (prop `uxV2` de `AuditorOpcionesPanel`). Sin el parámetro todo sigue igual; no toca datos ni endpoints. Capturas antes/después y tabla de alturas en `artifacts/ux-audit/` (`report.md`; script `scripts/ux-audit/capture.mjs`). Segunda pasada (pedido del dueño: «que se vea como SaaS, ordenado, intuitivo»): cabecera con piezas del kit (sin pastillas, íconos en pestañas), Resumen con bloques plegables, Documentos con cajas vacías compactas en 3 columnas, Líneas con productos plegados (`UxV2Ctx` en `uxV2.tsx`). Alto: Resumen −57 %, Documentos −49 %, Líneas −62/−72 %, Auditor −78/−84 %; Viabilidad solo −11/−19 % (no se tocó). Auditor (corrección del dueño): los ítems y la comparación de opciones deben verse siempre, sin clic; se volvió a lista paginada + detalle al lado y se quitó el panel lateral. En v2 se oculta «Más herramientas» (el dueño no lo usa). La subida de cotizaciones/fichas va primero y abierta («1 · Cotizaciones y fichas»); cada cotización dice en qué ítems va y avisa si se reparte entre varios (el sistema ya asignaba producto a ítem, «Suma la pieza», fichas movibles y enviar a aprobar). Probado con 6 opciones en un ítem (negocio local 1990, `scripts/ux-audit/sembrar-opciones.mjs`): en v2 hay «Comparación rápida» (una fila por opción, de más barata a más cara) y «Productos sin ítem» agrupado por cotización y plegado. Pedido del dueño: las opciones de un ítem NO se muestran todas juntas; pestañas con el nombre de cada cotización (proveedor + precio) y una sola tarjeta a la vez (`CuadroTecnico`, solo v2). Los botones de elegir/aprobar siguen en la tarjeta. Pestañas con forma de pestaña (lengüetas con borde, la activa blanca con línea de marca arriba, estilo «lifted tabs» de DaisyUI): `TabsV2` en `uxV2.tsx`, usada en todas las del Auditor y en `SeccionTabs` cuando es v2 (el dueño: «no se identifican como pestañas»). Subida POR ÍTEM (pedido del dueño: «masivo es muy confuso»): cada ítem trae «Subir cotización» y «Subir ficha técnica»; una cotización subida desde un ítem se reparte sola y, si queda un único producto sin ítem, se asigna a ese ítem. La pestaña masiva «Fichas» solo aparece si hay fichas sin ítem. Simplificado (el dueño: «demasiado confuso, pocos clics»): el ítem es una sola lista, una fila por cotización (archivos, precio, estado en una frase y UN botón Elegir/Enviar a aprobar/Aprobar); «Ver detalle» abre un plegable con el detalle técnico de esa opción; el bloque de cotizaciones masivas queda plegado salvo que haya productos sin ítem. En el Auditor v2 se quitó la pestaña «Detalle avanzado» (no se usa); quedan Cotizado y Ficha y requisitos, y la opción elegida/aprobada se marca en la tira de fichas y en el encabezado de cada columna de la tabla. Resumen v2 (2026-12-21): se quitó el acordeón. Descripción abierta; Bases de la licitación y Recorrido del negocio comparten un recuadro con dos pestañas; Información general, Características, Montos, Requerimientos, Responsable, etc. van abiertos en 2 columnas (según ancho del panel). Visto a 1440 px; sin ver móvil ni oscuro. Documentos v2: NO en lista (el dueño lo rechazó). Las cajas con archivos van primero en tarjetas de igual alto (1-3 columnas según el ancho), con filas separadas por línea y acciones siempre visibles; las cajas vacías van aparte, debajo, como tarjetas compactas que siguen aceptando arrastrar y subir. Visto a 1440 px; sin ver móvil ni oscuro. Viabilidad v2: los 6 pasos (1 · ¿Conviene? … 6 · Preparar) usan las pestañas con borde (`TabsV2`) dentro de la cabecera, con el conteo de requisitos y productos. Visto a 1440 px. Viabilidad → Requisitos v2: tabla (requisito · cuánto · cuándo · cómo · si no se cumple, con la cita bajo el requisito y la casilla de revisado), sin tarjetas que se abren; en pantalla angosta cada fila apila sus datos. Visto a 1440 px. El diseño v2 pasó a ser el POR DEFECTO del detalle del negocio (2026-12-21): ya no necesita `?ux=v2`; con `?ux=v1` se ve el anterior. Barra superior v2: orden Resumen · Documentos · Viabilidad · Auditor · Postulación (admin), y Resultado al final solo si el negocio ganó/perdió (Adjudicada, Perdida, Revocada, Desierta); en «Asignado» no se muestran Auditor ni Costeo (aparecen al pasar a «En proceso»); las pestañas de arriba usan el mismo estilo de lengüeta con borde que las de abajo. Navegación v2 (pedido 2026-12-21): Resumen agrupa en pestañas Resumen · Fechas · Criterios · Comentarios · Líneas · Preguntas (Líneas y Preguntas ya no están en la barra superior). Al CAMBIAR el estado a «En proceso» (v2): ventana al centro «Se agregó el Auditor» que explica qué se hace ahí (subir cotizaciones y fichas técnicas de cada ítem; el sistema revisa si cumplen las bases) con botón «Ir al Auditor», y la pestaña Auditor queda resaltada en ámbar con «Nuevo» hasta que se abre (se recuerda por negocio en localStorage). El cartel fijo se quitó por pedido del dueño. Sin probar el cambio de estado en vivo. Visto a 1440 px en el 1844; sin ver móvil ni oscuro. «Lo confirmo» en v2 (`CeldaTecnica`): al abrirlo, «Lo que ofertamos» viene propuesto con la exigencia (editable; ojo: va a la ficha/anexo técnico, hay que revisarlo) y, si la opción no tiene respaldo adjunto, avisa «menos viable si se revisa»; la regla de que lo rojo/❌ solo lo cierra el EM (con motivo) no se tocó. CORRECCIÓN FINAL del dueño: la tarjeta de cada cotización (cotización vs costeo, «Qué falta», requisitos, respaldo) SÍ es lo relevante y va PRIMERO y abierta en el ítem; el resumen de filas con el botón Elegir/Enviar a aprobar va debajo. (Antes se había entendido lo contrario: «Ver detalle» abre directo la tabla de requisitos (filas = requisitos, columnas = cotizaciones con proveedor y precio), donde se confirma y se adjunta respaldo por celda.) **Pendiente:** que el dueño la apruebe; Viabilidad, Checklist y Pre-postulación por dentro; móvil y modo oscuro sin revisar. Datos de prueba solo en el Docker local (usuario `ux.audit@licitank.test`, negocio 1990 con 112 ítems).

## 21-dic-2026 — Compras → Fichas técnicas: subidas y por asignar (sin commit)
- Lista densa de fichas subidas y «Por asignar» agrupado por documento con buscador de producto. Visto en el negocio 1356 a 1366 y 800 px. Sin ver: modo oscuro real, 375 px, el resto de la tarjeta (chips de «Ficha obligatoria» siguen con estilo pastilla, pendiente pasarlos a `Estado`).

## 2026-12-18 — Viabilidad: recorrido en 6 pasos (PRUEBA local, sin aprobar)
El dueño la encontró desordenada y sin flujo. Quedó: cabecera compacta y pasos ¿Conviene? → Requisitos → Cómo ganar → Qué cotizar → Plazos y multa → Preparar, con «Siguiente». Gusto del dueño: criterios completos con círculo de porcentaje (no resumir), sin cajas teñidas, cita como enlace «Ver en las bases · pág. N» (sin ícono de ojo). Nivel de atractivo: rechazó la tarjeta oscura con degradado («muy IA»); quiere lo de antes pero imponente y bonito (semicírculo CONTINUO, sin cortes). Regla suya: todo debe verse 100 % en celular. Resumen reordenado: cierre y oferta primero; el nivel no se repite bajo la cabecera («Puntos clave»). Visto a 375 en la 1945, claro. Después rechazó las cajas sueltas (bento, «estilo japonés»): el Resumen es UNA tarjeta de filas pregunta → respuesta, fácil de entender a primera vista. Requisitos (Viabilidad) igual: lista de corrido sin cajas, 2 líneas por requisito cerrado y texto completo al abrir; debe aguantar textos largos. Resumen: UNA hoja continua (preguntas, descripción, bases, recorrido, información), sin tarjetas ni columna lateral; las Bases de MP muestran una sola vez lo común a persona natural y jurídica. EXCEPCIÓN Documentos: rechazó la lista; quiere las CAJAS por tipo como estaban, con mejor aspecto (carpeta de color, ícono por tipo de archivo). Las cajas NUNCA cambian de lugar al mover un archivo (orden y columnas fijas, sin esqueleto al refrescar). Falta que el dueño pruebe el arrastre. Líneas: misma lista, numerada, descripción en grande y cantidad a la derecha. Ojo sin revisar: la 1945 (3017-105-LE26) tiene 88 líneas en MP y 87 productos en la viabilidad. Líneas: sin viabilidad solo las de MP; con viabilidad, los productos van debajo de su línea SOLO cuando esa línea trae varios; avisa si las unidades no suman lo de MP. Reemplaza las pestañas anotadas abajo. Sin ver: oscuro y 800 px.

## 2026-12-18 — Viabilidad v4: cabecera ejecutiva nueva (PRUEBA en local, sin aprobar)
El dueño pasó una referencia (estilo Linear/Stripe). Nuevo `sections/VistaViabilidadPro.tsx` (hero con 4 datos, presupuesto por línea, requisitos con marcas que no se guardan,
pauta compacta); las pestañas de siempre quedan debajo. Cambios chicos en `VistaViabilidadV4.tsx` y `viabilidad-v4-bloques.tsx` (export + `sinCriterios`). Si lo rechaza: `git checkout` de esos dos y borrar el nuevo.
Visto a 1366 claro con 1548962-3-LE26 y 3017-105-LE26. Sin ver: oscuro y 800 px. Sin commit ni desplegar.
Después pidió el mismo estilo en TODO el negocio: cabecera-tarjeta con índice y 4 datos en `negocios/[id]/page.tsx` (en Viabilidad no se repiten) y clase `.negocio-ejecutivo` al final de `globals.css`. Para deshacer: revertir también esos dos.
Luego: las pestañas de Viabilidad salen de la cabecera (bajo los 4 datos), con pestaña «Resumen» (avisos, presupuesto, requisitos, pauta); `SeccionTabs` va en tarjeta (clase `.seccion-tabs`, también toca `MenuNegocioLateral.tsx`).

## 18-dic-2026 — Auditor (compra y técnico) ordenado (aprobado por el dueño, sin commit)
- Encabezado sin las cajas «Ítems aprobados» y «Documentos» (repetían los pasos); un solo «Subir cotizaciones».
- El resumen de plata va arriba de los documentos; los ítems pasan a ser «2 · Ítems».
- Cotizaciones: una fila por archivo (ya no cajas). En Documentos del negocio las cajas siguen igual.
- El recuadro amarillo de ítems sin cotizar ahora es un filtro de la lista: Todos · Sin cotizar · Por revisar · Listos.
- «Falta dato» dice cuántos requisitos faltan por confirmar. En celular: lista → ítem → «Volver a la lista».
- Visto en la 1844 a 1366 y 375. Sin ver: modo oscuro, ~800 px, Checklist y Pre-postulación, PDF y «Copiar todo».

## 18-dic-2026 — Viabilidad → Requisitos en tarjetas (pedido del dueño, sin commit)
- El dueño prefiere TARJETAS en Requisitos porque tiene desplegables: una por requisito (marcar y abrir) y una por dato
  (visita, muestras, garantías, firma, plazo de pago, lugar); el texto largo ocupa todo el ancho. Reemplaza la lista continua.
- Auditor: las opciones cotizadas se acomodan según el ancho del cuadro (antes se aplastaban con dos opciones en ventana angosta).
- Visto a 1366, 1100 (Auditor) y 375. Sin ver: modo oscuro.

## 18-dic-2026 — Viabilidad: multa legible y requisitos separados por grupo (sin commit)
- Multa: los tramos («0,3% del día 1 al 5; …») van uno por renglón; el tope ya no muestra «PESOS» pegado; si la cita no
  sostiene el dato, se avisa en texto. Requisitos: grupos con título (Visita y muestras · Garantías · Firma, pago y entrega).
- Sin ver en pantalla: una licitación con tramos (solo probado el separado de texto). Visto en la 1844 a 1366 y 375.

## 18-dic-2026 — Portada de Viabilidad con estilo de la app (sin commit)
- «Imponente» para el dueño NO es más grande ni un bloque de color del nivel: es el estilo de la app. Quedó franja teal
  con título y datos, abajo nivel + «Qué hacer», y los 4 datos con ícono en cuadro teal.
- El medidor en arco se descartó («la barra es fea», el texto lo pisaba): nivel en grande con barra recta y continua.
  Es el mismo `TarjetaIndice` de la cabecera del negocio en las otras secciones.
- Plazo de entrega muestra la unidad («Máx. 14 días corridos»). Visto en la 1844 a 1366 y 375; sin ver modo oscuro.

## 18-dic-2026 — Cabecera del negocio igual a la portada de Viabilidad (sin commit)
- En Resumen, Documentos, etc.: franja teal (código, tipo, estado, nombre) + la misma `FranjaNivel` de la portada
  (nivel con barra recta y «Qué hacer») + los 4 datos con ícono. Antes quedaba un hueco al medio.
- Visto en la 1844 (Resumen) a 1366 y 375. Sin ver: modo oscuro, licitación sin viabilidad.

## 2026-12-07 — «Revisar los SKU» (`RevisionSkuModal`): filas compactas
Vista en el local a 1366 (claro) y 800 px (oscuro), sin desbordes; el dueño aún no la aprueba. Detalle en `compras.md`.

## 2026-12-04 — Compra asistida: barra de pasos (`CompraAsistida`) y «Proveedores por crear» (`RevisionProveedoresModal`)
Con el kit. Vistas en Chrome a ancho completo (claro y oscuro) y con el panel angostado a ~760 px; el dueño aún no las aprueba.

## 2026-12-04 — «Revisar las OC» (`RevisionOcModal`), nueva
Hecha con el kit. Vista en Chrome a ancho completo (claro y oscuro) y con el panel angostado a ~760 px; el dueño aún no la aprueba.

## 2026-12-22 · Viabilidad: una sola tarjeta guía (aplicado en local, sin aprobar ni desplegar)
- La franja de 6 pasos (`GuiaNegocio` + `negocio-siguiente-paso.ts`) pide antes, de a uno: elegir líneas y confirmar datos dudosos, con «Saltar paso» (solo oculta en la sesión). Se quitaron los avisos repetidos (franja de líneas cerrada, «Antes de decidir», «Qué hacer» de la portada).
- Pestañas del análisis sin números; «No quedes fuera» → «Requisitos excluyentes a verificar» en ámbar; validador arriba de las pestañas (solo admin).
- Visto en local a 1440 (negocio 1844). Probado en local (guardar líneas, «Lo revisé», pestañas, Asignado, 375 px y modo oscuro); se corrigieron dos fallas de carga del selector. Sin probar: adjudicación dudosa (global o por línea).

## 2026-12-24 · Respuesta corta con semáforo (`RespuestaCortaLinea`) en «Por asignar a un producto» y «Por decidir» (sin commit, sin aprobar)
Punto de color + frase + antecedentes con «No usar más». Vista FUERA de la app (los componentes reales con datos de Vicuña, sin sesión): 1366 claro, 800 y 375 oscuro, sin desbordes. Sin ver dentro de la app ni probado el botón «No usar más» con clic.

## 2026-12-30 · «Pagos por hacer»: buscador, filtros y todo el ancho (local, sin commit, sin aprobar)
- Pedido del dueño: buscar y filtrar, profesional pero intuitivo, y que ocupe la pantalla en todos los monitores. Se quitó el tope de 1200 px.
- Buscador (`buscar-pagos-core.ts`, con prueba) en las tres pestañas a la vez: dice cuántos hay en las otras. Además banco, estado (solo los que tienen pagos) y orden.
- Con el panel de 1152 px o más: la fila suma quién lo mandó y por qué, y el pago abierto va en dos columnas (qué se paga | lo que va al banco). El contenedor se llama `pagina` (`@6xl/pagina:`).
- Visto con datos reales a 375, 800, 1366, 1920 y 2560, sin guardar nada.
