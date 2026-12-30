import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { avisarJulia } from '../lib/julia.js';
import { crearClienteFalso, sembrarDemo } from '../lib/airtable-falso.js';
import { tablasDesdeEnv } from '../lib/reservas.js';
import { crearHandler as crearReservas } from '../api/reservas.js';
import { crearHandler as crearPagos } from '../api/pagos.js';
import { crearHandler as crearSincronizar } from '../api/sincronizar.js';
import { ENV, crearReq, crearRes, icsDe } from './ayudas.js';

const HOY = '2026-12-24';
const ahora = () => new Date(`${HOY}T15:00:00Z`);
const env = { ...ENV, PIN_GERENCIA: '654321', CRON_SECRET: 'cron', JULIA_URL: 'https://julia.test/api', JULIA_CLAVE: 'clave' };
const nueva = { huesped: 'Marta Ruiz', telefono: '3001112233', entrada: '2027-02-05', salida: '2027-02-07', habitaciones: ['La Elsa'], personas: 4, valorTotal: 480000, abono: { monto: 240000, medio: 'Nequi' } };
let cliente; let ids; let fetchImpl; let deps;
const foto = (n = 0) => JSON.parse(fetchImpl.mock.calls[n][1].body);

beforeEach(async () => {
  cliente = crearClienteFalso();
  ids = await sembrarDemo(cliente, HOY);
  fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
  deps = { cliente, env, ahora, fetchImpl };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('aviso a JulIA', () => {
  it('manda todas las reservas, completas, para el calendario de JulIA', async () => {
    await cliente.crear('Reservas', { 'Huésped': 'BLOQUEO pintura', 'Fecha entrada': '2027-03-01', 'Fecha salida': '2027-03-02', 'Habitaciones': ['FULL HOUSE'], 'Estado': 'Anticipo pendiente' });
    await cliente.crear('Reservas', { 'Huésped': 'a medias' });
    expect(await avisarJulia({ cliente, tablas: tablasDesdeEnv(env), env, fetchImpl, ahora: ahora() })).toEqual({ ok: true });
    const f = foto();
    expect(f.leidoEn).toBe(ahora().toISOString());
    expect(f.reservas).toHaveLength(4);
    expect(f.reservas.find((r) => r.id === ids.a)).toMatchObject({ estado: 'confirmada', bloqueo: false, valorTotal: 1060000, pagado: 530000, fuente: 'Directo' });
    expect(f.reservas.filter((r) => r.bloqueo)).toHaveLength(1);
    const a = f.reservas.find((r) => r.id === ids.a).detalle;
    expect(a.huesped).toBeTruthy();
    expect(a.telefono).toBeTruthy();
    expect(a.pagos.reduce((s, p) => s + p.monto, 0)).toBe(530000);
    expect(a.pagos[0]).toMatchObject({ id: expect.stringMatching(/^rec/), fecha: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), anulado: false });
    expect(f.reservas.find((r) => r.bloqueo).detalle.huesped).toBe('BLOQUEO pintura');
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer clave');
  });

  it('sin configurar no lee ni avisa', async () => {
    const listar = vi.spyOn(cliente, 'listar');
    expect(await avisarJulia({ cliente, tablas: tablasDesdeEnv(env), env: ENV, fetchImpl })).toMatchObject({ omitido: true });
    expect(listar).not.toHaveBeenCalled();
  });

  it('no manda una foto que podría venir cortada', async () => {
    cliente.listar = async () => Array(1000).fill({ id: 'x', fields: {} });
    expect((await avisarJulia({ cliente, tablas: tablasDesdeEnv(env), env, fetchImpl })).ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('se rinde a tiempo si JulIA no contesta', async () => {
    const r = await avisarJulia({ cliente, tablas: tablasDesdeEnv(env), env, fetchImpl: () => new Promise(() => {}), esperaMs: 20 });
    expect(r.ok).toBe(false);
  });

  it('crear, cancelar y abonar avisan con el dato ya guardado', async () => {
    let res = crearRes();
    await crearReservas(deps)(crearReq({ method: 'POST', body: nueva }), res);
    expect(res.statusCode).toBe(201);
    expect(foto(0).reservas.find((r) => r.id === res.body.id)).toMatchObject({ estado: 'confirmada', pagado: 240000 });

    res = crearRes();
    await crearPagos(deps)(crearReq({ method: 'POST', body: { reservaId: ids.b, monto: 500000, medio: 'Nequi', fecha: HOY } }), res);
    expect(res.statusCode).toBe(201);
    expect(foto(1).reservas.find((r) => r.id === ids.b)).toMatchObject({ estado: 'confirmada', pagado: 500000 });

    const req = crearReq({ method: 'PATCH', body: { id: ids.a, cancelar: { motivo: 'viaje' } } });
    req.headers['x-pin-gerencia'] = '654321';
    res = crearRes();
    await crearReservas(deps)(req, res);
    expect(res.statusCode).toBe(200);
    expect(foto(2).reservas.find((r) => r.id === ids.a).estado).toBe('cancelada');
  });

  it('una reserva rechazada no avisa, y si JulIA falla la reserva queda guardada', async () => {
    let res = crearRes();
    await crearReservas(deps)(crearReq({ method: 'POST', body: { ...nueva, habitaciones: [] } }), res);
    expect(res.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
    fetchImpl.mockRejectedValue(new Error('caída'));
    res = crearRes();
    await crearReservas(deps)(crearReq({ method: 'POST', body: nueva }), res);
    expect(res.statusCode).toBe(201);
  });

  it('el cron diario avisa siempre; la lectura normal, solo con novedades', async () => {
    const ics = icsDe([{ inicio: '2027-01-20', fin: '2027-01-22', uid: 'u1' }]);
    const avisos = [];
    deps.fetchImpl = async (url, opciones) => {
      if (url !== env.JULIA_URL) return { ok: true, status: 200, text: async () => ics };
      avisos.push(JSON.parse(opciones.body));
      return { ok: true, status: 200 };
    };
    const correr = async (headers = {}) => { const req = crearReq(); Object.assign(req.headers, headers); await crearSincronizar(deps)(req, crearRes()); };
    await correr();
    expect(avisos).toHaveLength(1);
    expect(avisos[0].reservas.some((r) => r.fuente === 'Airbnb')).toBe(true);
    await correr();
    expect(avisos).toHaveLength(1);
    await correr({ authorization: 'Bearer cron' });
    expect(avisos).toHaveLength(2);
  });
});
