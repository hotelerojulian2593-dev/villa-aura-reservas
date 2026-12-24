import { describe, it, expect, vi, afterEach } from 'vitest';
import { crearHandler } from '../api/precio.js';
import { ENV, crearReq, crearRes } from './ayudas.js';

const env = { ...ENV, JULIA_URL: 'https://julia.test/api/villa-aura/reservas', JULIA_CLAVE: 'clave' };
const query = { desde: '2027-02-12', hasta: '2027-02-14', habitaciones: 'La Clara,La Luis' };
const pedir = async (deps, extra = {}) => {
  const res = crearRes();
  await crearHandler({ env, dormir: async () => {}, ...deps })(crearReq({ method: 'GET', query, ...extra }), res);
  return res;
};
afterEach(() => vi.restoreAllMocks());

describe('GET /api/precio', () => {
  it('pregunta a JulIA y devuelve solo el precio', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ total: 960000, casaCompleta: false, noches: 2, otro: 1 }) }));
    const res = await pedir({ fetchImpl });
    expect(res.body).toEqual({ ok: true, precio: { total: 960000, casaCompleta: false, noches: 2 } });
    const [url, opciones] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://julia.test/api/villa-aura/precios?entrada=2027-02-12&salida=2027-02-14&habitaciones=la-clara%2Cla-luis');
    expect(opciones.headers.Authorization).toBe('Bearer clave');
  });

  it('exige el PIN', async () => {
    const fetchImpl = vi.fn();
    const res = await pedir({ fetchImpl }, { pin: '000000' });
    expect(res.statusCode).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('si JulIA falla, no está configurada o la habitación no existe, no hay precio y no hay error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await pedir({ fetchImpl: async () => { throw new Error('caída'); } })).body).toEqual({ ok: true, precio: null });
    expect((await pedir({ fetchImpl: async () => ({ ok: false, status: 404 }) })).body.precio).toBeNull();
    const fetchImpl = vi.fn();
    expect((await pedir({ fetchImpl, env: ENV })).body.precio).toBeNull();
    expect((await pedir({ fetchImpl }, { query: { ...query, habitaciones: 'Otra' } })).body.precio).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
