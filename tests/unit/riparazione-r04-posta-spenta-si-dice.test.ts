import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R04 — Sul sito vero manca la chiave della posta: il negozio non riceve «Nuovo ordine» e il cliente
 * nessuna conferma. Le variabili le mette Nicola su Vercel; il codice deve dirlo forte:
 *  · lib/email/client.ts, sul sito vero, scrive un ERRORE quando manca RESEND_API_KEY (conta per
 *    l'allarme ERRORI_DEL_SITO e va a Sentry se c'è), non più un avviso che non guarda nessuno;
 *  · /api/health ha una riga «posta» che dice che la posta è spenta, cosa non arriva, che manca la
 *    casella degli allarmi (SUPPORT_EMAIL) e come si riaccende.
 */

const finti = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: finti.error, warn: finti.warn, info: vi.fn(), spesa: vi.fn() } }));

/** Un database finto che risponde «niente» a ogni lettura. */
function tavola(): unknown {
  const c: unknown = new Proxy({}, {
    get(_b, k) {
      if (k === 'then') return (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok, ko);
      return () => c;
    },
  });
  return c;
}
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({ from: () => tavola() }) }));

import { GET as salute } from '@/app/api/health/route';
import { sendEmail } from '@/lib/email/client';

const salvato = { ...process.env };
const POSTA = ['RESEND_API_KEY', 'RESEND_FROM', 'SUPPORT_EMAIL', 'VERCEL_ENV'];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T09:00:00Z'));
  for (const v of POSTA) delete process.env[v];
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.test';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-finta';
  process.env.NEXT_PUBLIC_APP_URL = 'https://mycity.test';
  finti.error.mockClear();
  finti.warn.mockClear();
});
afterEach(() => {
  process.env = { ...salvato };
  vi.useRealTimers();
});

async function rigaDellaPosta(): Promise<{ ok?: boolean; stato?: string; error?: string } | undefined> {
  const res = await salute(new Request('https://mycity.test/api/health'));
  const corpo = (await res.json()) as { checks?: Record<string, { ok?: boolean; stato?: string; error?: string }> };
  return corpo.checks?.posta;
}

describe('R04 · il semaforo dice col suo nome che la posta è spenta', () => {
  it('senza chiave, mittente e casella: posta spenta, cosa non arriva, come si riaccende', async () => {
    const posta = await rigaDellaPosta();
    expect(posta?.ok).toBe(false);
    expect(posta?.stato).toBe('spenta');
    expect(posta?.error).toMatch(/RESEND_API_KEY e RESEND_FROM/);
    expect(posta?.error).toMatch(/«Nuovo ordine» al negozio/);
    expect(posta?.error).toMatch(/conferma al cliente/);
    expect(posta?.error).toMatch(/SUPPORT_EMAIL manca/);
    expect(posta?.error).toMatch(/Vercel/);
  });

  it('con la chiave ma senza mittente resta spenta, e dice quale manca', async () => {
    process.env.RESEND_API_KEY = 're_finta';
    process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
    const posta = await rigaDellaPosta();
    expect(posta?.stato).toBe('spenta');
    expect(posta?.error).toMatch(/manca RESEND_FROM\)/);
    expect(posta?.error).not.toMatch(/SUPPORT_EMAIL manca/);
  });

  it('accesa ma senza casella degli allarmi: lo dice', async () => {
    process.env.RESEND_API_KEY = 're_finta';
    process.env.RESEND_FROM = 'MyCity <ordini@mycity.test>';
    const posta = await rigaDellaPosta();
    expect(posta?.ok).toBe(false);
    expect(posta?.error).toMatch(/SUPPORT_EMAIL manca/);
  });

  it('tutto al suo posto: verde', async () => {
    process.env.RESEND_API_KEY = 're_finta';
    process.env.RESEND_FROM = 'MyCity <ordini@mycity.test>';
    process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
    expect(await rigaDellaPosta()).toEqual({ ok: true, stato: 'accesa' });
  });
});

describe('R04 · sul sito vero la chiave della posta mancante è un errore', () => {
  it('in produzione: errore, non avviso', async () => {
    process.env.VERCEL_ENV = 'production';
    const esito = await sendEmail({ to: 'negozio@mycity.test', subject: 'Nuovo ordine — 7,00 €', html: '<p>x</p>' });
    expect(esito).toEqual({ ok: false, skipped: true, reason: 'RESEND_API_KEY non configurata' });
    expect(finti.error).toHaveBeenCalledTimes(1);
    expect(String(finti.error.mock.calls[0][0])).toMatch(/posta spenta: RESEND_API_KEY/);
    expect(finti.warn).not.toHaveBeenCalledWith(expect.stringMatching(/RESEND_API_KEY/), expect.anything());
  });

  it('in anteprima e in locale resta un avviso: la posta può mancare apposta', async () => {
    process.env.VERCEL_ENV = 'preview';
    await sendEmail({ to: 'negozio@mycity.test', subject: 'Nuovo ordine — 7,00 €', html: '<p>x</p>' });
    expect(finti.error).not.toHaveBeenCalled();
    expect(finti.warn).toHaveBeenCalledWith(expect.stringMatching(/RESEND_API_KEY/), expect.anything());
  });
});
