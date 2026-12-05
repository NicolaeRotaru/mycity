import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R19-002 — Il modulo contatti e la porta «Cancella account» giudicano SUPPORT_EMAIL allo stesso modo.
 *
 * La porta (lib/legal/titolare.ts, ilModuloArrivaSenzaDatabase) dice «il modulo arriva» solo con la casella
 * del supporto sul dominio dei contatti (o un suo sottodominio). Il modulo (app/api/contact/route.ts,
 * inoltraSenzaDatabase) inoltrava invece a qualunque indirizzo: con SUPPORT_EMAIL su un altro dominio la
 * porta diceva «nessun canale» e il modulo spediva lo stesso. Qui, per ogni valore di SUPPORT_EMAIL, la
 * risposta della porta e quello che fa il modulo senza database devono coincidere.
 * Dati finti: nessuna persona vera.
 */

const stato: { email: Array<Record<string, unknown>> } = { email: [] };

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    throw new Error('Service role Supabase non configurato');
  },
  getCurrentUser: async () => null,
}));
vi.mock('@/lib/email/client', () => ({
  sendEmail: async (l: Record<string, unknown>) => {
    stato.email.push(l);
    return { ok: true, id: 'finta' };
  },
}));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: () => {} }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { POST } from '@/app/api/contact/route';
import { ilModuloArrivaSenzaDatabase } from '@/lib/legal/titolare';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const VARIABILI = [
  'SUPPORT_EMAIL',
  'RESEND_API_KEY',
  'RESEND_FROM',
  'NEXT_PUBLIC_CONTATTI_DOMINIO',
  'NEXT_PUBLIC_TITOLARE_EMAIL_PRIVACY',
  'TURNSTILE_SECRET_KEY',
] as const;
const prima: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const v of VARIABILI) prima[v] = process.env[v];
  delete process.env.SUPPORT_EMAIL;
  delete process.env.NEXT_PUBLIC_CONTATTI_DOMINIO;
  delete process.env.NEXT_PUBLIC_TITOLARE_EMAIL_PRIVACY;
  delete process.env.TURNSTILE_SECRET_KEY;
  // La posta è accesa e in regola: l'unica cosa che cambia fra un caso e l'altro è SUPPORT_EMAIL.
  process.env.RESEND_API_KEY = 're_di_prova';
  process.env.RESEND_FROM = 'MyCity <no-reply@mycity-marketplace.com>';
  stato.email = [];
  __resetRateLimitBuckets();
});

afterEach(() => {
  for (const v of VARIABILI) {
    if (prima[v] === undefined) delete process.env[v];
    else process.env[v] = prima[v];
  }
});

let ip = 0;
function scriviSenzaDatabase() {
  ip += 1;
  return POST(
    new Request('http://localhost/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.19.${Math.floor(ip / 250)}.${ip % 250}` },
      body: JSON.stringify({
        name: 'Maria Rossi',
        email: 'maria@example.com',
        subject: 'Privacy',
        message: 'Vorrei cancellare il mio account, grazie.',
      }),
    }),
  );
}

describe('R19-002 · SUPPORT_EMAIL giudicata allo stesso modo dalla porta e dal modulo', () => {
  it('su un dominio altrui la porta dice «nessun canale» e il modulo non inoltra', async () => {
    process.env.SUPPORT_EMAIL = 'assistenza@altro-dominio.it';
    expect(ilModuloArrivaSenzaDatabase()).toBe(false);
    const res = await scriviSenzaDatabase();
    expect(stato.email, 'il modulo ha spedito a una casella che la porta non riconosce').toHaveLength(0);
    expect(res.status).toBe(503);
  });

  it('sul dominio dei contatti la porta dice sì e il modulo inoltra davvero, alla casella senza spazi', async () => {
    process.env.SUPPORT_EMAIL = '  supporto@mycity-marketplace.com  ';
    expect(ilModuloArrivaSenzaDatabase()).toBe(true);
    const res = await scriviSenzaDatabase();
    expect(res.status).toBe(200);
    expect(stato.email).toHaveLength(1);
    expect(stato.email[0].to).toBe('supporto@mycity-marketplace.com');
  });

  it.each([
    ['sul dominio dei contatti', 'supporto@mycity-marketplace.com'],
    ['su un sottodominio nostro', 'aiuto@assistenza.mycity-marketplace.com'],
    ['sul dominio dell esempio', 'support@mycity.it'],
    ['su un dominio che finisce con le stesse lettere', 'supporto@nomycity-marketplace.com'],
    ['su un dominio altrui', 'nicola@posta-qualunque.com'],
    ['vuota', '   '],
    ['assente', undefined],
  ])('SUPPORT_EMAIL %s: quello che dice la porta è quello che fa il modulo', async (_nome, valore) => {
    if (valore === undefined) delete process.env.SUPPORT_EMAIL;
    else process.env.SUPPORT_EMAIL = valore;
    const porta = ilModuloArrivaSenzaDatabase();
    const res = await scriviSenzaDatabase();
    const inoltrato = res.status === 200 && stato.email.length === 1;
    expect(inoltrato, `la porta dice ${porta ? 'sì' : 'no'}, il modulo ${inoltrato ? 'inoltra' : 'non inoltra'}`).toBe(porta);
  });

  it('cambiando il dominio dei contatti cambia il giudizio di tutte e due, insieme', async () => {
    process.env.NEXT_PUBLIC_CONTATTI_DOMINIO = 'altro-dominio.it';
    process.env.RESEND_FROM = 'MyCity <no-reply@altro-dominio.it>';
    process.env.SUPPORT_EMAIL = 'assistenza@altro-dominio.it';
    expect(ilModuloArrivaSenzaDatabase()).toBe(true);
    expect((await scriviSenzaDatabase()).status).toBe(200);
    expect(stato.email).toHaveLength(1);
  });
});
