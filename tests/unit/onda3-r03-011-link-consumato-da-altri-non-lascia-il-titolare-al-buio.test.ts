import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Onda 3, R03-011 — Chi ha il link può esaurire i tentativi e bloccare per un giorno il titolare vero.
 *
 * I tetti per link (15 codici e 30 conferme al giorno) valgono per chiunque abbia il link: sono quelli che
 * fermano chi prova a indovinare il codice, ma fermano anche il titolare. Come riaprire il link prima (un
 * tasto per Nicola, o un tetto per email) lo decide Nicola. Qui la parte che non dipende da quella scelta:
 *  · il titolare bloccato non legge più «Troppe richieste. Riprova tra 86400s.», ma che il link si riapre
 *    domani e a chi scrivere se gli serve prima;
 *  · Nicola riceve l'avviso del link fermo anche per i codici (una volta al giorno), non solo per le conferme.
 */

const CODICE = 'fe98dc'.padEnd(64, 'a');

const stato = vi.hoisted(() => ({
  contatori: new Map<string, number>(),
  avvisi: [] as Array<{ titolo: string; testo: string; chiave: string | undefined }>,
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
    return { allowed: n <= o.max, remaining: Math.max(0, o.max - n), retryAfterSec: 86400, limit: o.max };
  }),
  getClientIp: () => '5.6.7.8',
}));
vi.mock('@/lib/agenzia/richiesta-dal-sito', () => ({ richiestaDalSito: () => null }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({}), getServerSupabase: async () => ({}) }));
vi.mock('@/lib/stripe/client', () => ({ isStripeConfigured: () => false }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'e1' })) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: vi.fn(async (titolo: string, testo: string, _link: string, o: { unaVoltaPer?: string } = {}) => {
    if (o.unaVoltaPer && stato.chiaviScritte.has(o.unaVoltaPer)) return 'gia-mandato';
    if (o.unaVoltaPer) stato.chiaviScritte.add(o.unaVoltaPer);
    stato.avvisi.push({ titolo, testo, chiave: o.unaVoltaPer });
    return 'scritto';
  }),
}));

import { POST as chiediIlCodice } from '@/app/api/preventivo/[codice]/codice/route';
import { POST as conferma } from '@/app/api/preventivo/[codice]/accetta/route';

const richiesta = (dove: string, corpo: unknown) =>
  new Request(`http://localhost/api/preventivo/${CODICE}/${dove}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify(corpo),
  });
const ctx = { params: Promise.resolve({ codice: CODICE }) };

beforeEach(() => {
  stato.contatori.clear();
  stato.avvisi = [];
  stato.chiaviScritte.clear();
});

describe('onda 3 · R03-011 — il link consumato da altri non lascia il titolare al buio', () => {
  it('IL CASO CHE ROMPEVA — 15 codici già chiesti oggi da chi ha il link: il titolare legge che si riapre domani e a chi scrivere', async () => {
    stato.contatori.set(`preventivo-codice-email-link-giorno:${CODICE}`, 15);
    const r = await chiediIlCodice(richiesta('codice', { email: 'titolare@forno.it', abbonamento: 'base' }), ctx);
    expect(r.status).toBe(429);
    const messaggio = String(((await r.json()) as { error?: { message?: string } }).error?.message);
    expect(messaggio, 'il titolare legge solo «troppe richieste»').toContain('si riapre domani');
    expect(messaggio).toMatch(/scrivici a \S+@\S+/);
    expect(stato.avvisi, 'Nicola non sa che il link è fermo per i codici').toHaveLength(1);
    expect(stato.avvisi[0].chiave).toContain('codici');

    await chiediIlCodice(richiesta('codice', { email: 'titolare@forno.it', abbonamento: 'base' }), ctx);
    expect(stato.avvisi).toHaveLength(1);
  });

  it('IL CASO CHE ROMPEVA — 30 conferme già tentate oggi: anche la conferma dice quando si riapre', async () => {
    stato.contatori.set(`preventivo-codice-link-giorno:${CODICE}`, 30);
    const r = await conferma(
      richiesta('accetta', { email: 'titolare@forno.it', abbonamento: 'base', accettoCondizioni: true, codice: '123456', gettone: 'x'.repeat(20) }),
      ctx,
    );
    expect(r.status).toBe(429);
    const messaggio = String(((await r.json()) as { error?: { message?: string } }).error?.message);
    expect(messaggio).toContain('si riapre domani');
  });

  it('controprova: i tetti del quarto d ora restano quelli di prima, col loro messaggio', async () => {
    stato.contatori.set('preventivo-codice-email:5.6.7.8', 5);
    const r = await chiediIlCodice(richiesta('codice', { email: 'titolare@forno.it', abbonamento: 'base' }), ctx);
    expect(r.status).toBe(429);
    expect(String(((await r.json()) as { error?: { message?: string } }).error?.message)).toMatch(/Troppe richieste/);
    expect(stato.avvisi).toHaveLength(0);
  });
});
