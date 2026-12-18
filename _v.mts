import fs from 'node:fs';
for (const l of fs.readFileSync('.env.local','utf8').split('\n')) { const m=l.match(/^([A-Z_0-9]+)=([^#\r]*)/); if(m) process.env[m[1]]??=m[2].trim(); }
const { extraerDatosCotizacionDeDocumento } = await import('./app/lib/compras-cotizacion-ocr');
const { default: pool } = await import('./app/lib/db');
const dir='scripts/banco-lectura/datos/pruebas-compras-2428-42';
const esp=JSON.parse(fs.readFileSync(dir+'/esperado.json','utf8'));
const mime:any={pdf:'application/pdf',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xls:'application/vnd.ms-excel',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',jpg:'image/jpeg',png:'image/png',txt:'text/plain'};
await Promise.all(Object.keys(esp).map(async f=>{ try {
  const x:any=await extraerDatosCotizacionDeDocumento('https://local/'+f, fs.readFileSync(`${dir}/${f}`), mime[f.split('.').pop()!]);
  const e=esp[f].lineas; const falt=e.filter((l:any)=>!x.lineas.some((y:any)=>Math.abs((y.precioUnitario??0)-l.unit)<=1)).map((l:any)=>`${l.d.slice(0,25)}=${l.unit}`);
  console.log(`${f}: ${e.length-falt.length}/${e.length} precios, ${x.lineas.length} líneas, prov=${x.proveedorNombre}, flete=${x.fleteMonto}, dcto=${x.descuentoPct}, iva=${x.ivaIncluido}, cuadra=${x.lineasCuadran}${falt.length?'\n   faltan '+falt.join('; ')+'\n   leído '+x.lineas.map((y:any)=>y.precioUnitario).join(','):''}`);
} catch(err){ console.log(f,'FALLÓ',String(err).slice(0,200)); } }));
await pool.end(); process.exit(0);
