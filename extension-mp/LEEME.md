# LICITANK para Mercado Público (extensión de Chrome, versión 0.1)

Rellena el formulario **«Realizar Oferta»** de Mercado Público con el paquete que prepara LICITANK. **No firma la declaración jurada ni envía la oferta**: avanzar de paso, firmar y «Confirmar e ingresar» los hace siempre una persona.

## Instalar (prueba, sin Chrome Web Store)
1. En Chrome: `chrome://extensions` → activar **Modo de desarrollador** → **Cargar descomprimida** → elegir la carpeta `extension-mp`.
2. Entrar a LICITANK (la sesión abierta es la que usa la extensión) y a Mercado Público con la Clave Única de la representante.

## Usar
1. En LICITANK: negocio → pestaña **Postulación** → **Revisar paquete** (muestra qué falta).
2. En Mercado Público: Licitaciones → Búsqueda → la licitación → **Ofertar** → **Ingresar Nueva Oferta**.
3. Aparece el panel «LICITANK · postulación asistida» abajo a la derecha:
   - **Traer paquete** (toma el código del formulario).
   - **Rellenar paso 1** (nombre y descripción) → la persona pulsa Siguiente.
   - **Rellenar paso 2** (Sí/No oferto, especificación y precio unitario neto = total de la línea ÷ cantidad del formulario) → **Verificar lo escrito** → Siguiente.
   - **Subir anexos** (paso 3, en la caja Administrativos/Técnicos/Económicos según el paquete).
4. La persona sube a mano los «Documentos solicitados para contratar», firma la declaración jurada y confirma el envío.

## Cómo está hecho (para quien la mantenga)
- El formulario es un marco del mismo origen: `#fraDetalle`; los archivos van en `…_IFrameAttachment` (`browse_local_admin_file`, `_tec_`, `_eco_`).
- Campos del paso 1: `ctl00_mpcphFormWizardFields_txtBIDName` y el editor `wysiwyg…EditZone`. Paso 2: `rptBids_ctlNN_rblBids_0/1` (Sí/No), `_TxtSupplierComment`, `_TxtUnitNetPriceN`, cantidad del comprador en `_LblRBICuantityNumber`.
- Habla con `GET /api/postulacion/<código>/paquete` de LICITANK (sesión de la persona; solo administradores; separado por cliente).
- La prueba `app/lib/__tests__/extension-mp-segura.test.mts` falla si el código llega a usar los botones Siguiente/Volver/Guardar/Salir, la declaración o el envío.
- Mercado Público puede cambiar sus ids: si algo no se escribe, el panel lo dice línea por línea.
