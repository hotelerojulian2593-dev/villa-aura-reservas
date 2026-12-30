import { it, expect, beforeEach, vi } from 'vitest';
import reservasPorDefecto, { crearHandler as reservas } from '../api/reservas.js';
import { crearHandler as pagos } from '../api/pagos.js';
import { crearHandler as sincronizar } from '../api/sincronizar.js';
import { crearClienteFalso, sembrarDemo } from '../lib/airtable-falso.js';
import { reiniciarFallos } from '../lib/pin.js';
import { hoyBogota, sumarDias } from '../public/js/fechas.js';
import { crearReq, crearRes, ENV } from './ayudas.js';

const hoy = hoyBogota();
let deps;
beforeEach(async () => {
  reiniciarFallos();
  const cliente = crearClienteFalso();
  await sembrarDemo(cliente, hoy);
  for (const m of ['crear', 'actualizar']) cliente[m] = vi.fn();
  deps = { cliente, env: { ...ENV, SOLO_CONSULTA: '1', CRON_SECRET: 'c'.repeat(32), JULIA_URL: 'https://julia.test', JULIA_CLAVE: 'x' }, fetchImpl: vi.fn(), dormir: vi.fn(async () => {}) };
});
const llamar = async (crear, req) => { const res = crearRes(); await crear(deps)(req, res); return res; };

it('no crea ni cambia nada, y dice dónde se anota ahora', async () => {
  expect(reservasPorDefecto).toBeTypeOf('function');
  for (const [crear, method] of [[reservas, 'POST'], [reservas, 'PATCH'], [pagos, 'POST'], [pagos, 'PATCH']]) {
    const res = await llamar(crear, crearReq({ method, body: {} }));
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toContain('JulIA');
  }
  expect(deps.cliente.crear).not.toHaveBeenCalled();
  expect(deps.cliente.actualizar).not.toHaveBeenCalled();
});

it('el calendario se sigue viendo, y la lectura diaria no toca Airtable ni avisa a JulIA', async () => {
  expect((await llamar(reservas, crearReq({ query: { desde: hoy, hasta: sumarDias(hoy, 30) } }))).body.reservas.length).toBeGreaterThan(0);
  const req = crearReq({ pin: '' });
  req.headers.authorization = `Bearer ${'c'.repeat(32)}`;
  expect((await llamar(sincronizar, req)).body).toEqual({ ok: true, omitido: true, canales: [] });
  expect(deps.fetchImpl).not.toHaveBeenCalled();
});

it('el PIN se sigue pidiendo', async () => {
  expect((await llamar(reservas, crearReq({ method: 'POST', pin: '999999', body: {} }))).statusCode).toBe(401);
});
