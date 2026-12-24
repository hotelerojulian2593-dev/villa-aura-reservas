import { responder, exigirPin, sinCache } from '../lib/http.js';
import { precioSugerido } from '../lib/julia.js';

// Precio sugerido para el formulario: lo calcula JulIA con las tarifas de cada noche. Es una ayuda:
// si no hay respuesta, la señora escribe el valor acordado como siempre.
export function crearHandler(deps = {}) {
  return async function handler(req, res) {
    sinCache(res);
    if (req.method !== 'GET') return responder(res, 405, { ok: false, error: 'Método no permitido.' });
    if (!(await exigirPin(req, res, deps))) return undefined;
    const { desde, hasta, habitaciones } = req.query ?? {};
    const precio = await precioSugerido({
      entrada: String(desde ?? ''), salida: String(hasta ?? ''), habitaciones: String(habitaciones ?? '').split(',').filter(Boolean),
      env: deps.env ?? process.env, fetchImpl: deps.fetchImpl ?? globalThis.fetch,
    });
    return responder(res, 200, { ok: true, precio });
  };
}

export default crearHandler();
