import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Onda 3, R14-002 — Se il servizio di posta conserva anche le risposte d'errore, una promozione mai
 * partita non risulta spedita.
 *
 * Il vero lib/email/client.ts col vero SDK resend: finto è solo il servizio di posta (fetch), che qui
 * fa la cosa che il revisore non poteva escludere: sotto la chiave di idempotenza conserva QUALUNQUE
 * risposta, anche un errore, e la ripropone a chi torna con la stessa chiave e lo stesso corpo; con un
 * corpo diverso risponde 409 «invalid_idempotent_request».
 *
 * Prima il link di disiscrizione cambiava a ogni invio (vettore casuale): il giro dopo della coda
 * tornava con un corpo diverso, prendeva 409, e il client rispondeva «spedita» (ok: true). La riga
 * della coda si chiudeva con sent_at per una promozione che Resend aveva rifiutato.
 */

vi.mock('@/lib/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {}, spesa: () => {} } }));

type Conservata = { corpo: string; stato: number; risposta: Record<string, unknown> };
const perChiave = new Map<string, Conservata>();
const partite: string[] = [];
let prossimaRisposta: { stato: number; risposta: Record<string, unknown> } | null = null;

const servizioDiPosta = async (_url: unknown, init?: RequestInit): Promise<Response> => {
  const chiave = new Headers(init?.headers).get('idempotency-key');
  const corpo = String(init?.body ?? '');
  const prima = chiave ? perChiave.get(chiave) : undefined;
  if (prima) {
    if (prima.corpo !== corpo) {
      return new Response(JSON.stringify({ name: 'invalid_idempotent_request', message: 'stessa chiave, corpo diverso', statusCode: 409 }), { status: 409 });
    }
    return new Response(JSON.stringify(prima.risposta), { status: prima.stato });
  }
  const esito = prossimaRisposta ?? { stato: 200, risposta: { id: `msg-${partite.length + 1}` } };
  prossimaRisposta = null;
  if (esito.stato === 200) partite.push(corpo);
  if (chiave) perChiave.set(chiave, { corpo, ...esito });
  return new Response(JSON.stringify(esito.risposta), { status: esito.stato });
};

const promozione = () => ({
  to: 'giulia@example.it',
  subject: 'Uno sconto per il tuo primo ordine',
  html: '<p>Ciao Giulia, il 10% sul primo ordine.</p>',
  tipo: 'marketing' as const,
  idempotencyKey: 'email-queue/q1',
});

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', servizioDiPosta);
  perChiave.clear();
  partite.length = 0;
  prossimaRisposta = null;
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity.example');
  vi.stubEnv('RESEND_API_KEY', 're_prova');
  vi.stubEnv('RESEND_FROM', 'MyCity <ordini@mycity.example>');
  vi.stubEnv('UNSUBSCRIBE_SECRET', 'segreto-di-prova-abbastanza-lungo');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function invia() {
  const { sendEmail } = await import('@/lib/email/client');
  const p = sendEmail(promozione());
  await vi.advanceTimersByTimeAsync(1_000);
  return p;
}

describe('onda 3 · R14-002 — la promozione rifiutata da Resend non risulta spedita al giro dopo', () => {
  it('IL CASO CHE ROMPEVA — primo giro rifiutato (422 conservato), secondo giro con la stessa chiave: non è «spedita»', async () => {
    prossimaRisposta = { stato: 422, risposta: { name: 'validation_error', message: 'dominio non verificato', statusCode: 422 } };
    const primo = await invia();
    expect(primo.ok, 'il primo giro non doveva risultare spedito').toBe(false);

    const secondo = await invia();
    expect(partite, 'nessuna promozione è partita davvero').toHaveLength(0);
    expect(secondo.ok, 'la promozione mai partita risulta spedita (il 409 contato come consegna)').toBe(false);
  });

  it('lo stesso messaggio porta lo stesso link di disiscrizione a ogni invio (stesso corpo, stessa risposta di Resend)', async () => {
    const { linkDisiscrizione, verificaDisiscrizione } = await import('@/lib/email/unsubscribe');
    const a = linkDisiscrizione('Giulia@Example.it', 'marketing');
    const b = linkDisiscrizione('giulia@example.it', 'marketing');
    expect(a, 'il link cambia a ogni invio: il corpo non è mai lo stesso').toBe(b);
    const gettone = decodeURIComponent(a.split('token=')[1]);
    expect(verificaDisiscrizione(gettone)).toEqual({ email: 'giulia@example.it', ambito: 'marketing' });
    // Dati diversi, gettoni diversi: il vettore non si ripete su un testo diverso.
    expect(linkDisiscrizione('anna@example.it', 'marketing')).not.toBe(a);
    expect(linkDisiscrizione('giulia@example.it', 'newsletter')).not.toBe(a);
  });

  it('un 409 «corpo diverso» non è mai contato come spedita', async () => {
    // Un messaggio davvero cambiato fra due tentativi (un rilascio in mezzo): l'esito del primo è ignoto.
    perChiave.set('email-queue/q1', { corpo: 'un altro corpo', stato: 200, risposta: { id: 'msg-vecchio' } });
    const esito = await invia();
    expect(esito.ok).toBe(false);
  });

  it('controprova: primo giro partito, secondo giro con la stessa chiave — risponde l id di prima e non riparte', async () => {
    const primo = await invia();
    const secondo = await invia();
    expect(primo).toEqual({ ok: true, id: 'msg-1' });
    expect(secondo).toEqual({ ok: true, id: 'msg-1' });
    expect(partite).toHaveLength(1);
  });
});
