# Memoria del proyecto — índice

Una línea por módulo: qué hay y lo último importante. El detalle va en el archivo del módulo, no aquí.
Cómo se escribe: `.claude/skills/memoria-proyecto/SKILL.md`.

**Orden de autoridad si algo se contradice:** lo que diga el dueño hoy → el código → «Decisiones vigentes» del módulo →
la entrada más nueva → «Reglas de entradas archivadas» → `historial/` y `docs/archivo/` (solo historia).

**Antes de tocar nada:** el PC apunta a la BD de PRODUCCIÓN (ver `infra.md`). Commit, push y deploy los hace el dueño.

## Módulos

- [Forma de trabajo con el dueño](forma-de-trabajo.md) — español chileno, datos reales, arreglos generales. Leer siempre.
- [Infraestructura](infra.md) — 2026-12-24: **el gasto de IA lo ve solo un admin**; 2026-12-23: saldo de las cuentas en Gasto de IA; **no gastar Kimi hasta la otra semana**; plan para bajar el gasto de IA; **K2.6 se retira a fines de diciembre**, falta reemplazo; GLM contra Kimi medido por tarea; gasto de IA por licitación; VPS chileno, BD, IA por módulo, deploy con `deploy.sh`, scripts en `scripts/scratch/`.
- [Viabilidad, modalidad, prefiltro y radar](viabilidad.md) — 2026-12-24: **vuelve a GLM primero, con Kimi de respaldo**; el OCR sigue en GLM.
- [Costeo](costeo.md) — 2026-12-24: **las alertas van en una línea, no encima de la planilla**; la lista se copia de la tabla del documento, la IA solo la reconoce, y una línea que la IA no leyó sale de su formulario (sin desplegar; faltan los PDF sin tabla y corregir 2 costeos guardados); 2026-12-23: exportar e importar el Excel vuelve completo; plural solo si las bases también lo escriben; 2026-12-21: el control del costeo solo avisa, nunca bloquea; ni productos de menos ni de más.
- [Auditor](auditor.md) — 2026-12-24: **una cotización en otra moneda se pregunta antes de pasarla a pesos** y los precios se muestran **neto** con el «con IVA» al lado (sin desplegar); **la comparación con las bases va con Claude Sonnet** (probada con 3 casos reales) **y el costo con Haiku** (falta probar); pestañas Ítems · Cotizaciones · Fichas técnicas · Costos y casillas para elegir cotización y ficha (sin aprobar); 2026-12-23: las cotizaciones se leen con código + IA y se comprueban con sus sumas, con corrección a mano sin IA (falta probar con IA real y corregir 3 licitaciones con precio de lista); la revisión de costo por cotización se revirtió (falta repetir un caso); sin ficha no hay «Cumple»; solo lectura mientras está postulada; releer no bloquea ni revive productos; 2026-12-22: listas largas y Auditor lento corregidos; los prompts se editan en el `.md` y se generan.
- [Anexos](anexos.md) — 2026-12-28: **carpeta administrativa y programa de integridad de Inversiones Claro cargados** y fecha de constitución corregida en su ficha; 2026-12-26: **se llena todo lo que tiene dato: 3.470 → 4.059 casillas en 309 Word reales; total por línea y dirección mal puestos corregidos** (sin desplegar); 2026-12-24: **el valor va con la letra de su fila** (sin desplegar); **económicos por línea con precios y total corregidos; el unitario sale solo del costeo** (sin desplegar); **«Generar con Claude» solo para administradores; el conector MCP se quitó** (sin desplegar); 2026-12-22: filas con el mismo nombre ya no repiten precio. Además: skill `motor-anexos`.
- [Compras](compras.md) — 2026-12-28: **«Eliminar» saca una orden pendiente ya comprada en otra OC** (sin desplegar); 2026-12-24: **cotización renombrada ya no deja la OC sin RUT** (1356, sin desplegar); 2026-12-24: **cotizaciones y fichas las lee Claude Haiku** (falta saldo y llave en el VPS) y la carga masiva no deja nada sin leer; **de una cotización no se esconde ninguna línea ni precio**; un ítem guarda todas las cotizaciones que sirven; fichas, ítems repetidos y mismo modelo se asignan solos; 2026-12-23: los dólares de una cotización se preguntan, no se convierten solos; el pareo ya no paga la misma pregunta dos veces; cambiar el producto de una línea de OC en Obuma ya no suelta el producto; 2026-12-22: editar y eliminar SKU (Obuma ignora los `0`: mandar `00`); borrador que se pisaba y «Calculando…»; sincronizar la OC emitida; 2026-12-21: ficha obligatoria para aprobar; relevo SKU y OC.
- [API de Obuma](obuma-api.md) — cupo de 1.500 llamadas al día por método; `docs/obuma/GUIA-API.md` es la referencia.
- [Bancos](bancos.md) — «Buscar pagos» con Security funciona; BancoEstado bloquea robots: no rodearlo.
- [Postuladas, adjudicación y alertas](postuladas-alertas.md) — PDF oficial de la OC automático; actas y alertas de ganada.
- [Negocios, radar y dashboard](negocios-dashboard.md) — 2026-12-24: **reasignar mueve el mismo negocio, nunca lo parte ni lo borra** (`mover-negocio.ts`, sin desplegar); 2026-12-23: fallas de la prueba de uso corregidas, 201 de 201 (la etapa se cambia por un solo camino; fechas de 5 postuladas reparadas en producción); la guía usa el presupuesto del Auditor y reconoce anexos en Documentos; barra de carga en los 5 pasos; 2026-12-22: «En proceso» exige ver toda la viabilidad; guía de 5 pasos sin «Costear»; etapas, observadas (Región de Aysén), permisos de jefe de área.
- [Documentos, OCR y parser](documentos-ocr.md) — 2026-12-23: hojas leídas a medias se leen dos veces y se avisa; 2026-12-21: lectura por capas; falta `.rar`.
- [Interfaz](ui.md) — decisiones visuales; el sistema de diseño es la skill `licitank-ui`.
- [Multiempresa](multiempresa.md) — plan por etapas y pendientes del dueño. Además: skill `multiempresa-escalable`.
- [Soporte, clave y Google](soporte-acceso.md) — recuperación de clave, tickets y «Entrar con Google».
- [Chat IA (ankIA)](chat.md) — un chatbot por menú, separado por empresa.
- [App móvil](app-movil.md) — Expo, en `D:\licitank-mobile` (repo aparte).

## Documentos de trabajo

- [Prueba de uso del módulo Negocio](../test-usabilidad-negocio.md) — 2026-12-17.
- [Plan: LICITANK 100 % en la BD](../plan-licitank-100-en-bd.md) · [Obuma a la par](../plan-obuma-a-la-par.md) (etapas 2 a 5 sin aprobar) ·
  [Etiquetas y nota de venta](../plan-etiquetas-nota-venta.md).
- [Pareo de cotizaciones](../diagnostico-pareo-cotizaciones.md) · [diseño del pareo global](../diseno-pareo-global-cotizaciones.md).
- [Investigación de competencia](../investigacion-competencia.md) · [diseño de `/competencia`](../diseno-modulo-competencia.md).
- [Entrar con Google: configuración](../google-login-configuracion.md).
