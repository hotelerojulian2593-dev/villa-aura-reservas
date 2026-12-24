// Le manda a JulIA (revenue de Marketing Hotelero) la foto completa de las reservas.
// Siempre van todas: si un aviso se pierde, el siguiente lo corrige. Sin nombres,
// teléfonos ni notas. Nunca lanza: un problema con JulIA no puede dañar una reserva.
import { ESTADOS, FUENTES } from './reservas.js';

const CAMPOS = ['Huésped', 'Fecha entrada', 'Fecha salida', 'Habitaciones', 'Personas', 'Estado', 'Fuente', 'Valor total', 'Pagado'];
// lib/airtable.js deja de paginar en 1.000: con esa cantidad la foto podría venir cortada
// y JulIA daría por borradas las que faltan.
const TOPE = 1000;
// La señora espera este aviso antes de ver "guardada": mejor perderlo que demorarla.
const ESPERA_MS = 5000;
const ESTADO_JULIA = { [ESTADOS.confirmado]: 'confirmada', [ESTADOS.pendiente]: 'pendiente', [ESTADOS.cancelada]: 'cancelada' };

export function aReservaJulia(reg) {
  const f = reg.fields ?? {};
  return {
    id: reg.id,
    estado: ESTADO_JULIA[f['Estado']] ?? 'pendiente',
    bloqueo: /^\s*bloqueo/i.test(f['Huésped'] ?? ''),
    entrada: f['Fecha entrada'],
    salida: f['Fecha salida'],
    habitaciones: f['Habitaciones'] ?? [],
    personas: Number(f['Personas']) || 0,
    valorTotal: f['Valor total'] == null ? null : Number(f['Valor total']),
    pagado: Number(f['Pagado']) || 0,
    fuente: f['Fuente'] ?? FUENTES.directo,
    creada: reg.createdTime,
  };
}

// Una fila a medio llenar en Airtable (sin fechas o sin habitación) no ocupa nada.
const completa = (r) => Boolean(r.entrada && r.salida && r.salida > r.entrada && r.habitaciones.length);

async function enviar({ cliente, tablas, env, fetchImpl, ahora, signal }) {
  const leidoEn = ahora.toISOString(); // antes de leer: así JulIA sabe qué foto es más nueva
  const regs = await cliente.listar(tablas.reservas, { fields: CAMPOS });
  if (regs.length >= TOPE) throw new Error(`hay ${regs.length} reservas y la foto podría venir cortada`);
  if (signal.aborted) return { ok: false, error: 'sin tiempo' };
  const respuesta = await fetchImpl(env.JULIA_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.JULIA_CLAVE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 1, leidoEn, reservas: regs.map(aReservaJulia).filter(completa) }),
    signal,
  });
  if (!respuesta.ok) throw new Error(`JulIA respondió ${respuesta.status}`);
  return { ok: true };
}

export async function avisarJulia({ cliente, tablas, env = process.env, fetchImpl = globalThis.fetch, ahora = new Date(), esperaMs = ESPERA_MS }) {
  if (!env.JULIA_URL || !env.JULIA_CLAVE) return { ok: true, omitido: true };
  const control = new AbortController();
  let temporizador;
  const limite = new Promise((resolver) => {
    temporizador = setTimeout(() => { control.abort(); resolver({ ok: false, error: `JulIA no respondió en ${esperaMs / 1000} s` }); }, esperaMs);
  });
  const envio = enviar({ cliente, tablas, env, fetchImpl, ahora, signal: control.signal }).catch((e) => ({ ok: false, error: e.message }));
  const resultado = await Promise.race([envio, limite]);
  clearTimeout(temporizador);
  if (!resultado.ok) console.error('[julia]', resultado.error);
  return resultado;
}

// Corre una operación que escribe y, si salió bien, avisa a JulIA ANTES de responder:
// en Vercel la función puede congelarse apenas se envía la respuesta.
export async function conAviso(res, deps, contexto, operacion) {
  const captura = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await operacion(captura);
  if (captura.statusCode < 300) {
    await avisarJulia({ ...contexto, env: deps.env ?? process.env, fetchImpl: deps.fetchImpl ?? globalThis.fetch, ahora: deps.ahora ? deps.ahora() : new Date() });
  }
  res.status(captura.statusCode).json(captura.body);
  return captura.body;
}

const HABITACION_JULIA = {
  'FULL HOUSE': 'casa-completa', 'La Rosaura': 'la-rosaura', 'La Yaneth': 'la-yaneth', 'La Clara': 'la-clara', 'La Luis': 'la-luis', 'La Elsa': 'la-elsa',
};

// Precio directo de la estadía según JulIA: { total, casaCompleta, noches }, o null si no se pudo saber. Nunca lanza.
export async function precioSugerido({ entrada, salida, habitaciones, env = process.env, fetchImpl = globalThis.fetch, esperaMs = ESPERA_MS }) {
  if (!env.JULIA_URL || !env.JULIA_CLAVE) return null;
  const ids = habitaciones.map((h) => HABITACION_JULIA[h]);
  if (!ids.length || ids.includes(undefined)) return null;
  try {
    const url = new URL('precios', env.JULIA_URL); // …/api/villa-aura/reservas → …/api/villa-aura/precios
    url.search = new URLSearchParams({ entrada, salida, habitaciones: ids.join(',') });
    const respuesta = await fetchImpl(url.href, { headers: { Authorization: `Bearer ${env.JULIA_CLAVE}` }, signal: AbortSignal.timeout(esperaMs) });
    if (!respuesta.ok) return null;
    const { total, casaCompleta, noches } = await respuesta.json();
    return Number(total) > 0 ? { total: Number(total), casaCompleta: Boolean(casaCompleta), noches: Number(noches) } : null;
  } catch (e) {
    console.error('[julia] precio', e.message);
    return null;
  }
}
