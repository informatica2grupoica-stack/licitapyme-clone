// app/lib/pdf-parse-seguro.ts
// ÚNICA puerta a `pdf-parse`: le pasa una COPIA propia de los bytes. Node guarda los archivos chicos (< 4 KB) en un bloque de memoria
// compartido y el pdf.js de pdf-parse lee el bloque entero, así que un PDF devolvía el texto de OTRO (prueba QA 2026-12-21: una
// cotización quedó con el proveedor y el precio de la anterior). No importar 'pdf-parse' directo.
import pdfParse from 'pdf-parse';

const leerCopia: typeof pdfParse = (datos, opciones) => pdfParse(new Uint8Array(datos) as Buffer, opciones);

export default leerCopia;
