# Pareo de cotizaciones: qué hay, qué falta y cómo lo hacen otros (3-dic-2026)

Caso revisado: 1191688-50-LE26 (negocio 296), en licitank.cl, solo lectura. 3 cotizaciones de Apro (#515, #516, #520), OC Obuma 4131 por $20.683.390 neto en estado SOLICITADA.

## 1. Cómo quedó la 296

Cuadre al peso: 3 cotizaciones $23.142.690 − líneas sin usar $2.236.300 − gorro legionario fuera de la OC $367.500 + 50 guantes anticorte no cotizados $144.500 = $20.683.390.

| Tema | Detalle |
|---|---|
| Calzado (#520, 12 tallas) | Bien: 150 = 145 × $46.490 + 5 × $50.988 (guardado como $46.639,93 + un «adicional» de diferencia). No se miró la OC en Obuma para ver las dos líneas |
| Guantes anticorte (258) | Se piden y van en la OC 150 × $2.890, pero la línea asignada (EAGLE FLEX J-322) cotiza 100. Queda sin usar EAGLE 1000, 150 × $1.190. La auditoría de la oferta solo revisa precio contra costeo y venta, no cantidad |
| Gorro legionario (266) | Cotizado y pareado (150 × $2.450), pero fuera de la OC 4131; producto en «Cotizando» |
| Arnés (264) | Sin cotización |
| Parka (254, 5 tallas, mismo precio) | Precio bien ($22.590), pero guardado como base $0 + 5 «adicionales» de 0,09 / 0,23 / 0,28 / 0,24 / 0,16 |
| Lentes UV (256) | Fotocromático $8.990 contra venta $3.570: pérdida de $1.084.000 en 200 u. (la auditoría ya lo avisa) |
| Lentes transparentes (255) | Pareado a «SKY 3000 IN OUT» $990 (61 % bajo lo costeado); confirmar que sirve como transparente. Antiparra clara $9.950 sin usar |
| Pantalón, polera, chaqueta, gorro polar | Tallas con un solo precio: cantidades correctas |

## 2. Formas de parear que ya existen
Una línea → un producto; una línea → varios productos (reparte cantidad, pareo global); precio más barato que cumple + alternativas; medidas, modelo, familia, capacidad, repuesto ≠ máquina; metro/kilo → rollo/caja; sets (pregunta); kits, adicionales, «incluido en otro»; flete; descuento, IVA, moneda; equivalencias por empresa y «Por decidir»; a mano: «Emparejar a mano», «Es su precio», «Sumar como agregado» / «+ Sumar», «Editar precio y agregados», «Cambiar producto», «Corregir pareo».

## 3. Lo que falta (en orden propuesto)
1. **Varias líneas → un producto, con cantidad y precio cada una** (tallas, colores, dos precios, dos lotes). `compras_cotizacion_item` tiene UNIQUE (cotización, producto) y no tiene cantidad. El pareo global deja una sola línea principal (`validarPareoGlobal`). El caso de los botines se resuelve con un adicional de texto que `lineasPorTramo` reconoce por expresión regular; si alguien lo edita a mano, la OC vuelve a una línea. Propuesta: tabla de tramos (ítem, línea, talla/variante, cantidad, precio); precio del producto = promedio ponderado; OC y auditoría leen los tramos.
2. **Cobertura de cantidad a la vista** («cubierto 100 de 150») en la oferta, la aprobación y la OC. Hoy se ve en «Emparejar a mano» y en «Cómo se leyó el documento».
3. **Una mesa de pareo por cotización**: todas las líneas a un lado, productos al otro; marcar varias líneas → un producto, partir una línea, mover, quitar; barra de cuadre (documento = asignado + sin usar + flete) y filtro «por revisar».
4. **Un cambio a mano no debe congelar toda la cotización**: hoy el pareo automático no la vuelve a tocar (`cotizacionesDeUnaPersona`). Bloquear por producto.
5. **Memoria por código de proveedor**: la línea leída no tiene campo de código (va pegado en la descripción) y «Emparejar a mano» no enseña nada. Guardar proveedor + código → producto/familia, por empresa-cliente.
6. **Excel y Word**: el servidor los lee, pero los selectores de archivo solo aceptan PDF, imagen (y .txt en uno).
7. **Pedir la cotización con nuestra planilla** (código de ítem, cantidad, talla) para que la respuesta paree sola. No encontré esa función en la app.
8. Parear tallas con mismo precio como una sola línea sumada, no como kit (parka).

## 4. Mercado (páginas públicas de los proveedores; nada probado)
- Comparadores del lado comprador: [EstimateHawk](https://estimatehawk.com/use-cases/supplier-quote-comparison/) (pareo por significado, marca faltantes y no comparables), [StableScore](https://stablescore.ai/en/solutions/procurement-intelligence/) (alternativos quedan abiertos hasta aprobación técnica), [PROCAI](https://www.procai.world/) (cuadro con toda celda editable, lee Excel/Word).
- Adjudicación partida de un ítem entre proveedores: [Fairmarkit](https://docs.fairmarkit.com/release-notes/release-notes/archive/2023) (notas de versión, vía buscador).
- Tallas: [Purchase Product Size Matrix para Odoo](https://apps.odoo.com/apps/modules/19.0/purchase_product_size_matrix_knk/) (grilla de cantidades por talla con precio extra; no parea cotizaciones).
- Lado distribuidor: [Morsa](https://morsa.ai/guides/ai-quoting-for-distributors) (líneas de baja confianza van a una persona).
- Patrón de pareo en cascada (código de barras → SKU → alias del proveedor → texto parecido, con puntaje y cola de revisión): [Scandiweb](https://scandiweb.com/blog/three-way-matching/) (conciliación de facturas, vía buscador).
- Ninguna de las páginas leídas describe un flujo completo de corrección (reasignar, partir, agrupar). No encontré un producto chileno que haga esto.

## 5. Diseño propuesto (3-dic, tras cotejar una propuesta externa que trajo el dueño; etapa 1 aprobada y programada el 3-dic, ver `docs/memoria/compras.md`)
La tabla de la etapa 1 quedó mínima (línea, cantidad, precio); código de proveedor, rol, «no usar» y confianza se agregan en sus etapas.
**Medido en el banco local** (154 cotizaciones, anterior al 296): 150 PDF y 4 imágenes; 589 líneas; mediana 1 línea por cotización, 90 % con 11 o menos, máximo 27; 37 líneas parten con código de proveedor; 8 cotizaciones con 3 o más líneas casi iguales (heurística).
**De la propuesta externa:** ya existen normalización, candidatos previos, tandas, confianza y motivo, controles por código y equivalencias. Falta: vínculo con varias líneas, filtro por confianza, ocultar líneas usadas, guardar «no usar» (hoy `ignoradas` vive solo en la vista). No se proponen librerías nuevas (zod, tanstack, dnd-kit, fuse.js) ni Python o embeddings por ahora.
**Datos:** tabla nueva `compras_cotizacion_vinculo` (cotización, n.º y texto de línea, código proveedor, producto o nulo, cantidad, precio neto, rol PRODUCTO/ADICIONAL/FLETE/NO_USAR, variante, origen AUTO/PERSONA, confianza, motivo). `compras_cotizacion_item` queda como resumen calculado (precio = promedio ponderado). La OC saca una línea por precio distinto. Cuelga de la cotización → negocio → cliente (multiempresa).
**Etapas:** 1) vínculos + aviso de cantidad cubierta; 2) mesa de pareo; 3) agrupar tallas solo y que la IA devuelva grupos de líneas (medir con el banco); 4) memoria por proveedor y código. Excel/Word en el selector puede ir en cualquier momento.
