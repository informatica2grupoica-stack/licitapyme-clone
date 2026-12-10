// Tipos compartidos entre el servidor y la pantalla (sin código de servidor).
export type EstadoPaso = 'pendiente' | 'en_curso' | 'listo' | 'error';
export interface AvanceViabilidad {
  documentos: { nombre: string; estado: EstadoPaso }[];
  partes: { nombre: string; estado: EstadoPaso }[];
}
