// app/lib/compras-tarea-archivo-config.ts
// Qué tareas de Compras se cierran subiendo un archivo (boleta de fiel cumplimiento, contrato firmado) y cómo se llaman sus datos.
// Sin imports de servidor: lo usan la pantalla de tareas, la subida y el guardado del registro.
import type { TipoDocTarea } from '@/app/lib/compras-tarea-archivo-lectura';

export const TAREAS_CON_ARCHIVO: Record<string, { tipo: TipoDocTarea; siNo: string; nombre: string; boton: string }> = {
  boleta_fiel_cumplimiento: { tipo: 'boleta', siNo: 'entregada', nombre: 'Boleta de fiel cumplimiento', boton: 'Subir boleta' },
  firma_contrato: { tipo: 'contrato', siNo: 'firmado', nombre: 'Contrato firmado', boton: 'Subir contrato firmado' },
};

/** Claves del registro que escribe la subida. `archivo` y `archivo_nombre` solo las cambia una subida; el resto la persona puede corregirlo. */
export const CLAVES_ARCHIVO_FIJAS = ['archivo', 'archivo_nombre'] as const;
export const CLAVES_ARCHIVO_EDITABLES = ['fecha_documento', 'vencimiento', 'monto'] as const;

export const ETIQUETA_CLAVE_ARCHIVO: Record<string, string> = {
  archivo: 'Archivo', archivo_nombre: 'Nombre del archivo', fecha_documento: 'Fecha del documento', vencimiento: 'Vence', monto: 'Monto',
};
