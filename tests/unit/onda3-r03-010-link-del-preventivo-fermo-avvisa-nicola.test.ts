import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Onda 3, R03-010 — Il link del preventivo che si ferma per troppi codici sbagliati avvisa Nicola.
 *
 * La conferma dal link (app/api/preventivo/[codice]/accetta) ha un tetto di 30 tentativi al giorno per
 * link: è quello che ferma chi prova a indovinare il codice dell'email. Arrivati al tetto il link si
 * fermava fino a domani, ma nessuno lo sapeva. Adesso al primo rifiuto per il tetto del giorno parte un
 * avviso agli amministratori, e nella stessa giornata non se ne scrivono altri (la chiave «una volta per»
 * porta il link e il giorno). Il codice intero non entra nel testo: è la chiave del link.
 */

const CODICE = 'ab12cd'.padEnd(64, 'e');

const stato = vi.hoisted(() => ({
  contatori: new Map<string, number>(),
  avvisi: [] as Array<{ titolo: string; testo: string; link: string; chiave: string | undefined }>,
  chiaviScritte: new Set<string>(),
}));

// 2/12/2026 — Il giorno dell'appuntamento è obbligatorio finché ce n'è uno libero (app/api/preventivo/[codice]/accetta).
// Qui il calendario è pieno, come chi non lo sceglie perché non può: resta la prova di prima. Libero solo dove si dice.
const calendario = vi.hoisted(() => ({ pieno: true }));
vi.mock('@/lib/agenzia/orari-presi', async () => {
  const { giorniDellaVisita } = await import('@/lib/agenzia/visita-sdg');
  return { orariGiaPresi: async () => (calendario.pieno ? giorniDellaVisita(new Date()).flatMap((g) => g.orari.map((o) => o.id)) : []) };
});
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async (o: { key: string; max: number }) => {
    const n = (stato.contatori.get(o.key) ?? 0) + 1;
    stato.contatori.set(o.key, n);
    return { allowed: n <= o.max, remaining: Math.max(0, o.max - n), retryAfterSec: 3600, limit: o.max };
  }),
  getClientIp: () => '1.2.3.4',
}));
vi.mock('@/lib/agenzia/richiesta-dal-sito', () => ({ richiestaDalSito: () => null }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({}), getServerSupabase: async () => ({}) }));
vi.mock('@/lib/stripe/client', () => ({ isStripeConfigured: () => false }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'e1' })) }));
// `notifyAdmins` come il vero sulla chiave «una volta per»: la seconda volta non scrive niente.
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: vi.fn(async (titolo: string, testo: string, link: string, o: { unaVoltaPer?: string } = {}) => {
    if (o.unaVoltaPer && stato.chiaviScritte.has(o.unaVoltaPer)) return 'gia-mandato';
    if (o.unaVoltaPer) stato.chiaviScritte.add(o.unaVoltaPer);
    stato.avvisi.push({ titolo, testo, link, chiave: o.unaVoltaPer });
    return 'scritto';
  }),
}));

import { POST } from '@/app/api/preventivo/[codice]/accetta/route';

const conferma = () =>
  POST(
    new Request(`http://localhost/api/preventivo/${CODICE}/accetta`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ email: 'titolare@forno.it', abbonamento: 'base', accettoCondizioni: true, codice: '123456', gettone: 'x'.repeat(20) }),
    }),
    { params: Promise.resolve({ codice: CODICE }) },
  );

beforeEach(() => {
  stato.contatori.clear();
  stato.avvisi = [];
  stato.chiaviScritte.clear();
});

describe('onda 3 · R03-010 — il link fermo per troppi tentativi avvisa Nicola', () => {
  it('IL CASO CHE ROMPEVA — al primo rifiuto per il tetto del giorno parte un avviso, e uno solo nella giornata', async () => {
    // 30 tentativi già fatti oggi su questo link (da indirizzi diversi): il trentunesimo si ferma.
    stato.contatori.set(`preventivo-codice-link-giorno:${CODICE}`, 30);

    const primo = await conferma();
    expect(primo.status).toBe(429);
    expect(stato.avvisi, 'il link si ferma e nessuno lo sa').toHaveLength(1);
    expect(stato.avvisi[0].titolo).toMatch(/fermo/i);
    expect(stato.avvisi[0].testo).toContain('ab12cd');
    expect(stato.avvisi[0].testo, 'il codice intero (la chiave del link) finisce nell avviso').not.toContain(CODICE);
    expect(stato.avvisi[0].link).toBe('/admin/preventivi');

    for (let i = 0; i < 3; i++) expect((await conferma()).status).toBe(429);
    expect(stato.avvisi, 'un avviso per ogni rifiuto').toHaveLength(1);
  });

  it('controprova: sotto il tetto del giorno nessun avviso', async () => {
    stato.contatori.set(`preventivo-codice-link-giorno:${CODICE}`, 5);
    const r = await conferma();
    expect(r.status).not.toBe(429);
    expect(stato.avvisi).toHaveLength(0);
  });
});
