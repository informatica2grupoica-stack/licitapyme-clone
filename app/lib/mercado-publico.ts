import { fetchRapido } from '@/app/lib/fetch-timeout';
import {
  Licitacion,
  LicitacionItem,
  LicitacionAPI,
  LicitacionAPIResponse,
  OrdenCompraAPI,
  OrdenCompraAPIResponse,
  ESTADO_CODIGOS,
  TIPO_LICITACION_MAP,
  MODALIDAD_PAGO_MAP,
} from '@/app/types/mercado-publico.types';
import pool from '@/app/lib/db';
import { ahoraChileSQL, minutosHastaMedianocheChile } from '@/app/lib/tz';
import { registrarConsultaMpCliente, verificarTopeMP } from '@/app/lib/medidor-cliente';
import { ticketMpPropio } from '@/app/lib/integraciones-cliente';

const API_BASE = 'https://api.mercadopublico.cl/servicios/v1/publico';

/** Respuesta cruda de la API por licitación normalizada (WeakMap: no se serializa ni retiene memoria de más). */
const RESPUESTA_CRUDA = new WeakMap<object, unknown>();
export function respuestaCrudaDe(lic: object): unknown | undefined { return RESPUESTA_CRUDA.get(lic); }

// ── GOBERNADOR DE CUOTA DIARIA (mismo patrón que compras_agente_uso_diario, migration-115) ──
// Caso real 2026-09-15: el ticket agotó sus 10.000 consultas/día por primera vez — los crons de
// 5 min (estados-asignadas + procesar-postuladas) venían creciendo con el volumen de negocios/
// postuladas vivos, sin ningún freno proactivo (solo el rate-limit por RÁFAGA, que es un
// mecanismo distinto — ver PAUSA_ENTRE_CONSULTAS_MS en procesar-postuladas.ts). Este contador
// (mp_api_uso_diario, migration-118) lleva la cuenta de consultas de HOY (hora Chile) y
// `presupuestoPorCorrida` reparte lo que queda entre las corridas restantes hasta medianoche,
// para que la cuota alcance todo el día en vez de agotarse a media tarde.
const CUOTA_POR_TICKET = Math.max(1, Number(process.env.MERCADO_PUBLICO_CUOTA_DIARIA) || 10_000);
// Margen de seguridad: nuestro contador puede subestimar levemente el consumo real de MP
// (ej. una llamada que se cae antes de llegar a contarse). Gobernar contra el 92% evita llegar
// al 203 real por ese desfase, en vez de intentar contar con precisión perfecta.
const MARGEN_SEGURIDAD = 0.92;

function hoyChile(): string { return ahoraChileSQL().slice(0, 10); }

export async function consultasHoyMP(): Promise<number> {
  try {
    const [rows] = await pool.query(
      `SELECT consultas FROM mp_api_uso_diario WHERE fecha = ?`, [hoyChile()],
    ) as any[];
    return Number((rows as any[])[0]?.consultas ?? 0);
  } catch (e) {
    console.error('[MP API] no se pudo leer el contador de uso diario:', String(e));
    return 0; // best-effort: si la tabla aún no existe (migration-118 no aplicada), no bloquear
  }
}

// propio = la consulta salió con el ticket propio de la empresa-cliente: no gasta la cuota del ticket compartido (mp_api_uso_diario),
// pero igual se anota a la empresa.
async function registrarConsultaMP(propio = false): Promise<void> {
  if (propio) { void registrarConsultaMpCliente(); return; }
  try {
    await pool.query(
      `INSERT INTO mp_api_uso_diario (fecha, consultas, actualizado_at) VALUES (?, 1, NOW())
       ON DUPLICATE KEY UPDATE consultas = consultas + 1, actualizado_at = NOW()`,
      [hoyChile()],
    );
  } catch (e) { console.error('[MP API] no se pudo registrar el contador de uso diario:', String(e)); }
  void registrarConsultaMpCliente(); // multiempresa: la misma consulta, anotada a la empresa-cliente que la pidió
}

// Cuánto queda del presupuesto diario TOTAL (todos los tickets configurados, con margen de
// seguridad), y cuánto le toca a la corrida que está por arrancar si faltan `corridasRestantes`
// hasta medianoche (por defecto, calculado a partir de la cadencia del cron que llama).
export async function presupuestoPorCorrida(
  minutosCadencia: number,
  numTickets: number,
): Promise<{ disponibleHoy: number; porCorrida: number }> {
  const cuotaTotal = Math.floor(CUOTA_POR_TICKET * Math.max(1, numTickets) * MARGEN_SEGURIDAD);
  const usadas = await consultasHoyMP();
  const disponibleHoy = Math.max(0, cuotaTotal - usadas);
  const corridasRestantes = Math.max(1, Math.floor(minutosHastaMedianocheChile() / minutosCadencia));
  return { disponibleHoy, porCorrida: Math.floor(disponibleHoy / corridasRestantes) };
}

export class MercadoPublicoClient {
  // Uno o más tickets. Cuando MP corta uno por cuota diaria (Código 203, "Ticket superó la
  // cuota diaria asignada") se rota automáticamente al siguiente — ver rotarTicketSiCuotaSuperada.
  // Caso real 2026-09-15: un único ticket agotó su cuota (crons de postuladas/asignadas cada 5 min,
  // volumen de licitaciones vivas creciendo) y toda consulta por código empezó a devolver "no
  // encontrada" en vez de avisar que era un problema de cuota.
  private tickets: string[];
  private ticketIndex = 0;

  constructor(tickets: string | string[]) {
    this.tickets = Array.isArray(tickets) ? tickets : [tickets];
  }

  private get ticket(): string {
    return this.tickets[this.ticketIndex];
  }

  get cantidadTickets(): number {
    return this.tickets.length;
  }

  // true si logró rotar a un ticket siguiente que no se había probado todavía.
  private rotarTicket(): boolean {
    if (this.ticketIndex >= this.tickets.length - 1) return false;
    this.ticketIndex++;
    console.warn(`[MP API] cuota diaria superada, rotando a ticket de respaldo #${this.ticketIndex + 1}/${this.tickets.length}`);
    return true;
  }

  // Código 203 = "Ticket superó la cuota diaria asignada" (confirmado en vivo el 2026-09-15).
  // A diferencia del 429/10500 (rate-limit por ráfaga, se resuelve esperando), esto NO se
  // arregla reintentando con el mismo ticket — solo rotando a otro o esperando al día siguiente.
  private esCuotaSuperada(data: any): boolean {
    return data?.Codigo === 203;
  }

  // Reemplaza el parámetro ticket= de una URL ya construida por el ticket ACTUAL (post-rotación).
  // Así los métodos que arman la URL con `${this.ticket}` en el momento de la llamada no quedan
  // pegados al ticket viejo si se rota a mitad de sus propios reintentos.
  /** Con el ticket propio de la empresa-cliente si lo tiene; si no, con el compartido de turno. */
  private conTicket(url: string, propio: string | null): string {
    if (!propio) return this.conTicketActual(url);
    const u = new URL(url);
    u.searchParams.set('ticket', propio);
    return u.toString();
  }

  /** Ticket propio de la empresa-cliente de este trabajo, o null. Sin ticket propio, se aplica el tope diario del ticket compartido
   *  (lanza TopeClienteError). Con ticket propio no hay tope de LICITANK: la cuota es de la empresa. */
  private async prepararTicket(): Promise<string | null> {
    const propio = await ticketMpPropio();
    if (!propio) await verificarTopeMP();
    return propio;
  }

  private conTicketActual(url: string): string {
    const u = new URL(url);
    u.searchParams.set('ticket', this.ticket);
    return u.toString();
  }

  // =============================================
  // LICITACIONES
  // =============================================

  async obtenerPorCodigo(codigo: string): Promise<Licitacion | null> {
    try {
      const url = `${API_BASE}/licitaciones.json?codigo=${encodeURIComponent(codigo)}&ticket=${this.ticket}`;
      const data: LicitacionAPIResponse = await this.fetch(url);
      if (!data.Listado?.length) return null;
      return this.normalizar(data.Listado[0]);
    } catch {
      return null;
    }
  }

  /**
   * Versión con timeout explícito — usar en el cron para enrichment masivo.
   * Si tras los reintentos sigue fallando, retorna null sin lanzar excepción.
   *
   * REINTENTA CON BACKOFF ante el RATE-LIMIT de la API (HTTP 429 / cuerpo con Código 10500,
   * "Hemos detectado que existen peticiones simultáneas"). Antes devolvía null en silencio ante
   * cualquier fallo, y para quien llama eso es indistinguible de "no está adjudicada".
   *
   * Caso real 1114-12-LE26 (24-ago-2026): el barrido de las ~58 postuladas disparaba las consultas
   * de a 4 en paralelo, MP respondía 429 a buena parte del lote, y esas licitaciones se daban por
   * no adjudicadas. Esta ganó $40.378.376 y el aviso nunca salió. Verificado en vivo: el mismo
   * código consultado solo responde correcto, en lote devuelve 429.
   */
  async obtenerPorCodigoRapido(
    codigo: string,
    timeoutMs = 8_000,
    intentos = 3,
    // Se avisa al llamador POR QUÉ se rindió. Sin esto, un barrido no puede distinguir "esta
    // licitación no existe" de "MP me está frenando" y sigue golpeando de balde — que es
    // justamente lo que hay que evitar (ver el freno en procesar-postuladas.ts).
    onFallo?: (motivo: 'rate-limit' | 'red' | 'http') => void,
  ): Promise<Licitacion | null> {
    let propio: string | null;
    try { propio = await this.prepararTicket(); } catch { onFallo?.('rate-limit'); return null; } // empresa-cliente sin cupo de MP hoy
    const url = `${API_BASE}/licitaciones.json?codigo=${encodeURIComponent(codigo)}&ticket=${this.ticket}`;
    let ultimoMotivo = 'sin respuesta';
    let clase: 'rate-limit' | 'red' | 'http' = 'red';
    for (let i = 0; i < intentos; i++) {
      // Backoff creciente: 0 · 1.2s · 2.4s. El rate-limit de MP es por ráfaga, no por cuota
      // diaria, así que esperar un momento suele bastar para que la siguiente pase.
      if (i > 0) await new Promise(r => setTimeout(r, 1200 * i));
      try {
        const res = await globalThis.fetch(this.conTicket(url, propio), {
          headers: { Accept: 'application/json' },
          signal:  AbortSignal.timeout(timeoutMs),
        });
        if (res.status === 429) { ultimoMotivo = 'rate-limit (HTTP 429)'; clase = 'rate-limit'; continue; }
        if (!res.ok) { ultimoMotivo = `HTTP ${res.status}`; clase = 'http'; continue; }
        registrarConsultaMP(!!propio); // fire-and-forget: cuenta contra la cuota diaria del ticket actual
        const data: LicitacionAPIResponse & { Codigo?: number } = await res.json();
        // Cuota diaria agotada: rotar a ticket de respaldo si hay y reintentar de inmediato (el ticket propio no rota).
        if (this.esCuotaSuperada(data)) {
          if (!propio && this.rotarTicket()) { i--; continue; }
          ultimoMotivo = 'cuota diaria superada (sin ticket de respaldo)'; clase = 'rate-limit'; continue;
        }
        // 200 con cuerpo de error: 10500 = rate-limit, reintentable.
        if (data.Codigo === 10500) { ultimoMotivo = 'rate-limit (Código 10500)'; clase = 'rate-limit'; continue; }
        // Listado vacío SIN señal de rate-limit sí es "no existe": no tiene sentido reintentar.
        if (!data.Listado?.length) return null;
        return this.normalizar(data.Listado[0]);
      } catch {
        ultimoMotivo = 'timeout o error de red';
        clase = 'red';
      }
    }
    console.warn(`[MP API] "${codigo}": ${ultimoMotivo} tras ${intentos} intentos — NO se pudo determinar el estado.`);
    onFallo?.(clase);
    return null;
  }

  /**
   * Versión que reporta el estado HTTP — necesaria para el enriquecimiento con
   * throttle: distingue 429 (rate-limit → backoff) de un error real o "no existe".
   * status 429 = la API pide bajar el ritmo; status 0 = timeout/red.
   */
  async obtenerDetalleConEstado(
    codigo: string,
    timeoutMs = 8_000,
  ): Promise<{ lic: Licitacion | null; status: number }> {
    let propio: string | null;
    try { propio = await this.prepararTicket(); } catch { return { lic: null, status: 429 }; } // empresa-cliente sin cupo de MP hoy
    try {
      const url = `${API_BASE}/licitaciones.json?codigo=${encodeURIComponent(codigo)}&ticket=${this.ticket}`;
      const res = await globalThis.fetch(this.conTicket(url, propio), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429) return { lic: null, status: 429 };
      if (!res.ok) return { lic: null, status: res.status };
      registrarConsultaMP(!!propio); // fire-and-forget: cuenta contra la cuota diaria del ticket actual
      const data: LicitacionAPIResponse & { Codigo?: number } = await res.json();
      // Cuota diaria agotada: rotar a ticket de respaldo si hay y reintentar esta misma llamada (el ticket propio no rota).
      if (this.esCuotaSuperada(data)) {
        if (!propio && this.rotarTicket()) return this.obtenerDetalleConEstado(codigo, timeoutMs);
        return { lic: null, status: 429 };
      }
      // La API a veces devuelve 200 con un cuerpo de error (Codigo 10500 = rate-limit)
      if ((data as any).Codigo === 10500) return { lic: null, status: 429 };
      if (!data.Listado?.length) return { lic: null, status: res.status };
      return { lic: this.normalizar(data.Listado[0]), status: 200 };
    } catch {
      return { lic: null, status: 0 }; // timeout o error de red
    }
  }

  async obtenerHoy(): Promise<Licitacion[]> {
    try {
      const url = `${API_BASE}/licitaciones.json?ticket=${this.ticket}`;
      const data: LicitacionAPIResponse = await this.fetch(url);
      return (data.Listado || []).map(i => this.normalizar(i));
    } catch {
      return [];
    }
  }

  async obtenerActivasHoy(): Promise<Licitacion[]> {
    try {
      const url = `${API_BASE}/licitaciones.json?estado=activas&ticket=${this.ticket}`;
      const data: LicitacionAPIResponse = await this.fetch(url);
      return (data.Listado || []).map(i => this.normalizar(i));
    } catch {
      return [];
    }
  }

  async obtenerPorFecha(fecha: string): Promise<Licitacion[]> {
    // fecha en formato DDMMYYYY — la usamos como fallback de FechaPublicacion porque
    // el endpoint batch no incluye el objeto Fechas con FechaPublicacion
    const d = fecha.slice(0, 2), m = fecha.slice(2, 4), y = fecha.slice(4, 8);
    const fechaISOFallback = `${y}-${m}-${d}T00:00:00`;
    try {
      const url = `${API_BASE}/licitaciones.json?fecha=${fecha}&ticket=${this.ticket}`;
      const data: LicitacionAPIResponse = await this.fetch(url);
      return (data.Listado || []).map(i => this.normalizar(i, fechaISOFallback));
    } catch {
      return [];
    }
  }

  async obtenerPorEstado(estado: string): Promise<Licitacion[]> {
    try {
      const url = `${API_BASE}/licitaciones.json?estado=${encodeURIComponent(estado)}&ticket=${this.ticket}`;
      const data: LicitacionAPIResponse = await this.fetch(url);
      return (data.Listado || []).map(i => this.normalizar(i));
    } catch {
      return [];
    }
  }

  async obtenerPorEstadoYFecha(estado: string, fecha: string): Promise<Licitacion[]> {
    try {
      const url = `${API_BASE}/licitaciones.json?estado=${encodeURIComponent(estado)}&fecha=${fecha}&ticket=${this.ticket}`;
      const data: LicitacionAPIResponse = await this.fetch(url);
      return (data.Listado || []).map(i => this.normalizar(i));
    } catch {
      return [];
    }
  }

  async obtenerPorOrganismo(codigoOrganismo: string, fecha?: string): Promise<Licitacion[]> {
    try {
      const fechaParam = fecha ? `&fecha=${fecha}` : '';
      const url = `${API_BASE}/licitaciones.json?CodigoOrganismo=${codigoOrganismo}${fechaParam}&ticket=${this.ticket}`;
      const data: LicitacionAPIResponse = await this.fetch(url);
      return (data.Listado || []).map(i => this.normalizar(i));
    } catch {
      return [];
    }
  }

  // Como obtenerPorOrganismo, pero el error sube: la captura de organismos observados debe distinguir «no publicó» de «falló».
  async listarPorOrganismo(codigoOrganismo: string, fecha: string): Promise<Licitacion[]> {
    const url = `${API_BASE}/licitaciones.json?CodigoOrganismo=${codigoOrganismo}&fecha=${fecha}&ticket=${this.ticket}`;
    const data: LicitacionAPIResponse = await this.fetch(url);
    const publicada = `${fecha.slice(4, 8)}-${fecha.slice(2, 4)}-${fecha.slice(0, 2)}T00:00:00`;
    return (data.Listado || []).map(i => this.normalizar(i, publicada));
  }

  async obtenerPorProveedor(codigoProveedor: string, fecha?: string): Promise<Licitacion[]> {
    try {
      const fechaParam = fecha ? `&fecha=${fecha}` : '';
      const url = `${API_BASE}/licitaciones.json?CodigoProveedor=${codigoProveedor}${fechaParam}&ticket=${this.ticket}`;
      const data: LicitacionAPIResponse = await this.fetch(url);
      return (data.Listado || []).map(i => this.normalizar(i));
    } catch {
      return [];
    }
  }

  async obtenerUltimosDias(dias: number = 3): Promise<Licitacion[]> {
    // Construir lista de fechas
    const fechas: string[] = [];
    for (let i = 0; i < dias; i++) {
      const fecha = new Date();
      fecha.setDate(fecha.getDate() - i);
      fechas.push(this.formatFecha(fecha));
    }

    // Llamadas en PARALELO — elimina los ~150ms × días de demora artificial
    const resultados = await Promise.all(
      fechas.map(fechaStr => this.obtenerPorFecha(fechaStr))
    );

    const unicos = new Map<string, Licitacion>();
    for (const lista of resultados) {
      for (const lic of lista) {
        if (!unicos.has(lic.Codigo)) unicos.set(lic.Codigo, lic);
      }
    }

    return Array.from(unicos.values());
  }

  // =============================================
  // ÓRDENES DE COMPRA
  // =============================================

  // Detalle COMPLETO de una orden: código de la licitación de origen, montos, comprador,
  // proveedor e ítems. Es la única llamada que entrega algo más que el código y el estado.
  //
  // El endpoint es `ordenesdecompra.json`, el mismo del listado. Antes acá decía `OrdenCompra.json`
  // —que responde 404, verificado contra la API real— y por eso este método nunca funcionó; como
  // tampoco lo llamaba nadie, el error nunca se notó.
  async obtenerOrdenCompra(codigo: string): Promise<OrdenCompraAPI | null> {
    try {
      const url = `${API_BASE}/ordenesdecompra.json?codigo=${encodeURIComponent(codigo)}&ticket=${this.ticket}`;
      const data: OrdenCompraAPIResponse = await this.fetch(url);
      return data.Listado?.[0] || null;
    } catch {
      return null;
    }
  }

  // Todas las órdenes con movimiento en UN día, de todo Chile (~16.000 en día hábil, ~800 el fin
  // de semana). Cada item trae SOLO { Codigo, Nombre, CodigoEstado } — ni proveedor ni licitación.
  //
  // Es un listado de MOVIMIENTOS, no de creaciones: una misma orden reaparece el día que cambia de
  // estado. Eso es lo que permite detectar "pasó a Aceptada" además de "se emitió".
  async listarOrdenesCompraDelDia(fecha: Date, estado = 'todos'): Promise<OrdenCompraAPI[]> {
    const url = `${API_BASE}/ordenesdecompra.json?fecha=${this.formatFecha(fecha)}&estado=${encodeURIComponent(estado)}&ticket=${this.ticket}`;
    const data: OrdenCompraAPIResponse = await this.fetch(url);
    return data.Listado || [];
  }

  // Órdenes de UN proveedor (código interno de Mercado Público, NO el RUT — verificado: con el RUT
  // en cualquier formato la API devuelve 0 resultados). Sin fecha devuelve las del día actual.
  // Mucho más barato que el listado completo, pero exige conocer ese código: se descubre solo desde
  // la primera orden nuestra que aparezca (ver descubrirCodigoProveedor en ordenes-compra.ts).
  async listarOrdenesCompraPorProveedor(codigoProveedor: string, fecha?: Date): Promise<OrdenCompraAPI[]> {
    const fechaParam = fecha ? `fecha=${this.formatFecha(fecha)}&` : '';
    const url = `${API_BASE}/ordenesdecompra.json?${fechaParam}CodigoProveedor=${encodeURIComponent(codigoProveedor)}&ticket=${this.ticket}`;
    const data: OrdenCompraAPIResponse = await this.fetch(url);
    return data.Listado || [];
  }

  private compradores: { lista: Array<{ codigo: string; nombre: string }>; hasta: number } | null = null;

  /** Todos los organismos compradores (código = CodigoOrganismo). La lista casi no cambia: se guarda 24 h. */
  async listarCompradores(): Promise<Array<{ codigo: string; nombre: string }>> {
    if (this.compradores && this.compradores.hasta > Date.now()) return this.compradores.lista;
    const res = await fetch(`${API_BASE}/Empresas/BuscarComprador?ticket=${this.ticket}`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Mercado Público respondió ${res.status}`);
    const j = await res.json() as { listaEmpresas?: Array<{ CodigoEmpresa: string | number; NombreEmpresa: string }> };
    const lista = (j.listaEmpresas ?? []).map(e => ({ codigo: String(e.CodigoEmpresa), nombre: String(e.NombreEmpresa).trim() }));
    if (lista.length) this.compradores = { lista, hasta: Date.now() + 86_400_000 };
    return lista;
  }

  // RUT → código interno de proveedor (el que exigen los listados por CodigoProveedor). Verificado:
  // el RUT con puntos y guion ("78.388.175-6") responde { listaEmpresas: [{ CodigoEmpresa, NombreEmpresa }] }.
  async buscarProveedorPorRut(rut: string): Promise<{ codigo: string; nombre: string } | null> {
    const url = `https://api.mercadopublico.cl/servicios/v1/Publico/Empresas/BuscarProveedor?rutempresaproveedor=${encodeURIComponent(rut)}&ticket=${this.ticket}`;
    const data: any = await this.fetch(url);
    const e = data?.listaEmpresas?.[0];
    return e?.CodigoEmpresa ? { codigo: String(e.CodigoEmpresa), nombre: String(e.NombreEmpresa || '') } : null;
  }

  // =============================================
  // UTILIDADES
  // =============================================

  async probarConexion(): Promise<boolean> {
    try {
      const lics = await this.obtenerActivasHoy();
      return lics.length >= 0;
    } catch {
      return false;
    }
  }

  // =============================================
  // NORMALIZACIÓN COMPLETA
  // =============================================

  normalizar(item: LicitacionAPI, fechaPublicacionFallback?: string): Licitacion {
    const lic = this.normalizarSinRaw(item, fechaPublicacionFallback);
    RESPUESTA_CRUDA.set(lic, item); // para guardarla completa en licitaciones_cache.raw_json (no viaja en el JSON de las rutas)
    return lic;
  }

  private normalizarSinRaw(item: LicitacionAPI, fechaPublicacionFallback?: string): Licitacion {
    const comprador = item.Comprador;
    const fechas = item.Fechas;
    const estado = String(item.CodigoEstado || 5);

    const itemsNorm: LicitacionItem[] = (item.Items?.Listado || []).map(it => ({
      Correlativo: it.Correlativo,
      CodigoProducto: String(it.CodigoProducto || ''),
      NombreProducto: it.NombreProducto || '',
      Descripcion: it.Descripcion,
      Categoria: it.Categoria,
      UnidadMedida: it.UnidadMedida,
      Cantidad: it.Cantidad || 0,
      Unidad: it.UnidadMedida || 'Unidad',
      MontoUnitario: it.Adjudicacion?.MontoUnitario,
      RutProveedorAdjudicado: it.Adjudicacion?.RutProveedor,
      NombreProveedorAdjudicado: it.Adjudicacion?.NombreProveedor,
      // La API entrega la cantidad adjudicada en Adjudicacion.Cantidad (a veces como string).
      CantidadAdjudicada: it.Adjudicacion?.Cantidad != null
        ? Number(it.Adjudicacion.Cantidad) || undefined
        : undefined,
    }));

    return {
      Codigo: item.CodigoExterno || '',
      Nombre: item.Nombre || '',
      Descripcion: item.Descripcion || '',

      Estado: estado,
      EstadoNombre: ESTADO_CODIGOS[item.CodigoEstado] || item.Estado || '',
      CodigoEstado: item.CodigoEstado,

      // Prioridad: 1) campo Fechas del API  2) fallback pasado por el caller (fecha de consulta)  3) vacío
      FechaPublicacion: fechas?.FechaPublicacion || fechaPublicacionFallback || '',
      FechaCierre: item.FechaCierre || fechas?.FechaCierre || '',
      FechaCreacion: fechas?.FechaCreacion,
      FechaAdjudicacion: fechas?.FechaAdjudicacion,
      FechaInicioPreguntas: fechas?.FechaInicio,
      FechaFinPreguntas: fechas?.FechaFinal,
      FechaPublicacionRespuestas: fechas?.FechaPubRespuestas,
      FechaAperturaTecnica: fechas?.FechaActoAperturaTecnica,
      FechaAperturaEconomica: fechas?.FechaActoAperturaEconomica,
      FechaEstimadaAdjudicacion: fechas?.FechaEstimadaAdjudicacion,
      FechaVisitaTerreno: fechas?.FechaVisitaTerreno,
      FechaEntregaAntecedentes: fechas?.FechaEntregaAntecedentes,

      Organismo: comprador?.NombreOrganismo || '',
      CodigoOrganismo: comprador?.CodigoOrganismo || '',
      RutOrganismo: comprador?.RutUnidad,
      NombreUnidad: comprador?.NombreUnidad,
      DireccionUnidad: comprador?.DireccionUnidad,
      ComunaUnidad: comprador?.ComunaUnidad,
      Region: comprador?.RegionUnidad || '',
      NombreUsuario: comprador?.NombreUsuario,
      CargoUsuario: comprador?.CargoUsuario,

      MontoEstimado: item.MontoEstimado,
      MontoTotal: item.MontoEstimado,
      // La API de Mercado Público devuelve los flags numéricos como strings ("1"/"0"),
      // por eso comparamos con Number(...) y no con === 1 (que fallaría siempre).
      VisibilidadMonto: Number(item.VisibilidadMonto) === 1,
      Moneda: item.Moneda || 'CLP',
      Estimacion: item.Estimacion,

      Tipo: item.Tipo,
      CodigoTipo: item.CodigoTipo,
      TipoConvocatoria: Number(item.TipoConvocatoria) === 1 ? 'Abierto' : 'Cerrado',
      DiasCierreLicitacion: item.DiasCierreLicitacion,

      Modalidad: item.Modalidad,
      TipoPago: item.TipoPago,
      SubContratacion: Number(item.SubContratacion) === 1,
      EsRenovable: Number(item.EsRenovable) === 1,
      TomaRazon: Number(item.TomaRazon) === 1,
      TiempoDuracionContrato: Number(item.TiempoDuracionContrato) || undefined,
      TipoDuracionContrato: item.TipoDuracionContrato?.trim() || undefined,
      UnidadTiempoDuracionContrato: item.UnidadTiempoDuracionContrato,
      ValorTiempoRenovacion: Number(item.ValorTiempoRenovacion) || undefined,
      PeriodoTiempoRenovacion: item.PeriodoTiempoRenovacion?.trim() || undefined,

      // Características extendidas
      Etapas: item.Etapas,
      RequiereContrato: Number(item.Contrato) === 1,
      ContratoCodigo: Number(item.Contrato) || undefined,
      EstadoPublicidadOfertas: item.EstadoPublicidadOfertas,
      JustificacionPublicidad: item.JustificacionPublicidad?.trim() || undefined,
      ProhibicionContratacion: item.ProhibicionContratacion?.trim() || undefined,
      ObservacionContrato: (item as any).ObservacionContract?.trim() || undefined,
      FuenteFinanciamiento: item.FuenteFinanciamiento != null ? String(item.FuenteFinanciamiento).trim() || undefined : undefined,
      DireccionVisita: item.DireccionVisita?.trim() || undefined,
      DireccionEntrega: item.DireccionEntrega?.trim() || undefined,
      CantidadReclamos: item.CantidadReclamos,
      ExtensionPlazo: Number(item.ExtensionPlazo) === 1,
      EsObras: Number(item.Obras) === 1,
      CodigoBIP: item.CodigoBIP?.trim() || undefined,
      UnidadTiempoEvaluacion: item.UnidadTiempoEvaluacion,

      NombreResponsableContrato: item.NombreResponsableContrato,
      EmailResponsableContrato: item.EmailResponsableContrato,
      FonoResponsableContrato: item.FonoResponsableContrato,
      NombreResponsablePago: item.NombreResponsablePago?.trim() || undefined,
      EmailResponsablePago: item.EmailResponsablePago?.trim() || undefined,

      Adjudicacion: item.Adjudicacion
        ? {
            Tipo: item.Adjudicacion.Tipo,
            Fecha: item.Adjudicacion.Fecha,
            Numero: item.Adjudicacion.Numero,
            NumeroOferentes: item.Adjudicacion.NumeroOferentes,
            UrlActa: item.Adjudicacion.UrlActa,
          }
        : undefined,

      Items: itemsNorm,

      // Ficha pública de la licitación. Details.aspx?qs= espera un querystring ENCRIPTADO
      // (no el código), así que ese formato lleva a una página vacía/errónea. El acceso directo
      // por código es DetailsAcquisition.aspx?idlicitacion=<CodigoExterno>.
      Url: `https://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=${encodeURIComponent(item.CodigoExterno)}`,
    };
  }

  // Reintenta ante 429 (rate-limit) y 502/503/504 (el borde de la API se degrada de forma
  // intermitente, mismo patrón verificado en fetchMPConReintentos para el portal HTML). Sin
  // esto, un hipo transitorio de la API tumbaba en silencio TODA la tarjeta de datos de
  // Mercado Público en el resumen (el front no distinguía "no existe" de "falló una vez").
  private async fetch<T>(url: string, intentos = 3): Promise<T> {
    const propio = await this.prepararTicket(); // lanza TopeClienteError si la empresa-cliente (sin ticket propio) ya gastó su cupo diario
    let ultimoError: Error = new Error('Error desconocido consultando la API de Mercado Público');
    for (let i = 0; i < intentos; i++) {
      if (i > 0) await new Promise(r => setTimeout(r, 1500 * i)); // espera 1.5s, luego 3s

      let res: Response;
      try {
        res = await fetchRapido(this.conTicket(url, propio), {
          headers: { Accept: 'application/json' },
          next: { revalidate: 300 },
        });
      } catch (e) {
        ultimoError = e instanceof Error ? e : new Error(String(e));
        console.warn(`[MP API] error de red (intento ${i + 1}/${intentos}) en ${url.slice(0, 90)}: ${ultimoError.message}`);
        continue;
      }

      if ([429, 502, 503, 504].includes(res.status)) {
        ultimoError = new Error(`API error ${res.status}`);
        console.warn(`[MP API] HTTP ${res.status} (intento ${i + 1}/${intentos}) en ${url.slice(0, 90)} — reintentando…`);
        continue;
      }
      if (!res.ok) throw new Error(`API error ${res.status}`);
      registrarConsultaMP(!!propio); // fire-and-forget: cuenta contra la cuota diaria del ticket actual

      const data = await res.json();
      // Cuota diaria del ticket agotada: rotar a un ticket de respaldo si hay, y reintentar
      // ya mismo (no es rate-limit por ráfaga, esperar no sirve de nada).
      if (this.esCuotaSuperada(data)) {
        ultimoError = new Error(`API: ${data.Mensaje || 'cuota diaria superada'}`);
        if (!propio && this.rotarTicket()) { i--; continue; }
        throw ultimoError;
      }
      // La API a veces responde 200 con un cuerpo de error: Código 10500 = rate-limit
      // (reintentable); otros códigos (p.ej. 10000) son error real, no se reintentan.
      if (data.Codigo === 10500) {
        ultimoError = new Error(`API: ${data.Mensaje || 'rate-limit'}`);
        console.warn(`[MP API] rate-limit (Código 10500, intento ${i + 1}/${intentos}) — reintentando…`);
        continue;
      }
      if (data.Codigo === 10000) throw new Error(`API: ${data.Mensaje}`);

      return data as T;
    }
    throw ultimoError;
  }

  private formatFecha(date: Date): string {
    const d = date.getDate().toString().padStart(2, '0');
    const m = (date.getMonth() + 1).toString().padStart(2, '0');
    const y = date.getFullYear();
    return `${d}${m}${y}`;
  }
}

let clientInstance: MercadoPublicoClient | null = null;

export function getMercadoPublicoClient(): MercadoPublicoClient {
  if (!clientInstance) {
    const ticket = process.env.MERCADO_PUBLICO_TICKET;
    if (!ticket) throw new Error('MERCADO_PUBLICO_TICKET no configurado en .env.local');
    // Tickets de respaldo opcionales: MERCADO_PUBLICO_TICKET_2, _3, etc. Se usan solo si el
    // anterior devuelve Código 203 (cuota diaria superada) — ver rotarTicket en la clase.
    const tickets = [ticket];
    for (let n = 2; ; n++) {
      const extra = process.env[`MERCADO_PUBLICO_TICKET_${n}`];
      if (!extra) break;
      tickets.push(extra);
    }
    clientInstance = new MercadoPublicoClient(tickets);
  }
  return clientInstance;
}
