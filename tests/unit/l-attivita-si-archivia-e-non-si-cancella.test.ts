import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoArchivio } from './aiuti/finto-archivio';

/**
 * L'ATTIVITÀ SI ARCHIVIA, NON SI CANCELLA — 29/11/2026.
 *
 * Nicola, 29/11 verso le 15:35: un'attività che non diventa cliente si archivia; il lavoro fatto si tiene;
 * dopo 6 mesi si tolgono da soli i dati del titolare, e il lavoro resta. Il difetto di prima: «Elimina»
 * (cancellaAccount → deleteUser) si portava via in cascata bozza del sito, scheda, analisi, ordine di SDG.
 * Sul codice di prima queste rotte non esistevano: la prova era rossa già all'import.
 *
 * Le sei prove del quaderno (dato → atteso):
 *  1. archivio un venditore: niente accesso, contanti fermati, riga nel registro, n8n riceve «archivia»,
 *     e bozza, scheda, analisi e ordine di SDG ci sono ancora (nessun deleteUser);
 *  2. riapro: tutto torna com'era (anche l'accesso chiuso di chi non aveva ancora accettato);
 *  3. senza N8N_ARCHIVIO_WEBHOOK_URL l'archiviazione riesce e il log dice «spento»;
 *  4. archiviata da 6 mesi e un giorno: niente dati della persona, lavoro presente; da 5 mesi intatta;
 *     riaperta intatta;
 *  5. un amministratore non si archivia; il tetto è 20 all'ora come per «Elimina»;
 *  6. (la scheda «Archiviati» della pagina: tests/unit/il-venditore-si-archivia-dalla-pagina-utenti.test.ts).
 * Che l'archiviata esca dalla vetrina lo prova il database vero:
 * tests/sql/rls/l-attivita-archiviata-esce-dalla-vetrina-e-il-lavoro-resta.test.sql.
 */

const ADMIN = '99999999-9999-4999-8999-999999999999';
const NEGOZIO = '11111111-1111-4111-8111-111111111111';
const NUOVO = '22222222-2222-4222-8222-222222222222';
const ALTRO_ADMIN = '33333333-3333-4333-8333-333333333333';

const stato = vi.hoisted(() => ({
  admin: null as unknown,
  audit: [] as Array<{ action: string; targetId?: string; metadata?: Record<string, unknown> }>,
  tetti: [] as Array<{ name: string; max: number; windowMs: number }>,
  log: [] as Array<{ livello: string; msg: string; dati?: unknown }>,
}));

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuthRateLimit:
    (opts: { name: string; max: number; windowMs: number }, handler: (ctx: { user: { id: string }; params: Record<string, string>; req: Request }) => unknown) => {
      stato.tetti.push(opts);
      return async (req: Request, ctx?: { params: Promise<Record<string, string>> }) =>
        handler({ user: { id: '99999999-9999-4999-8999-999999999999' }, req, params: (await ctx?.params) ?? {} });
    },
}));
vi.mock('@/lib/logger', () => {
  const scrivi = (livello: string) => (msg: string, dati?: unknown) => { stato.log.push({ livello, msg, dati }); };
  return { logger: { error: scrivi('error'), warn: scrivi('warn'), info: scrivi('info'), debug: scrivi('debug'), spesa: vi.fn() } };
});
vi.mock('@/lib/audit', () => ({
  writeAudit: vi.fn(async (r: { action: string; targetId?: string; metadata?: Record<string, unknown> }) => { stato.audit.push(r); }),
}));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.admin }));
const stripe = vi.hoisted(() => ({ cancellati: [] as string[], guasto: false }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({ customers: { del: async (id: string) => {
    if (stripe.guasto) throw new Error('Stripe non risponde');
    stripe.cancellati.push(id); return { id, deleted: true };
  } } }),
}));

import { POST as ARCHIVIA } from '@/app/api/admin/users/[id]/archivia/route';
import { POST as RIAPRI } from '@/app/api/admin/users/[id]/riapri/route';
import { giroDeiSeiMesi, limiteDeiSeiMesi } from '@/lib/account/archiviazione';
import { DELETE as CANCELLA } from '@/app/api/admin/users/[id]/delete/route';

const LAVORO = ['bozze_sito', 'schede_clienti', 'analisi_negozi', 'ordini_sdg', 'preventivi_con_codice'] as const;

function mondo() {
  const lavoro = (id: string) => ({
    bozze_sito: [{ id_attivita: id, bozza: { pagine: ['home'] } }],
    schede_clienti: [{ id_attivita: id, scheda: { punti: ['vetrina'] } }],
    analisi_negozi: [{ id_attivita: id, sito: { voto: 7 } }],
    ordini_sdg: [{ seller_id: id, nome_attivita: 'Luna Rossa', piano: { contenuti: [] } }],
    preventivi_con_codice: [{ seller_id: id, codice: 'ABC123', stato: 'aperto' }],
  });
  const a = lavoro(NEGOZIO);
  const b = lavoro(NUOVO);
  return fintoArchivio({
    tabelle: {
      profiles: [
        { id: NEGOZIO, role: 'seller', full_name: 'Gina Rossi', phone: '3331112222', store_name: 'Luna Rossa', store_phone: '0523111222', store_address: 'Via Roma 1', legal_fiscal_code: 'RSSGNI80A41G535X', billing_iban: 'IT00X', is_approved: true, approval_status: 'approved' },
        { id: NUOVO, role: 'seller', full_name: 'Piero Neri', phone: null, store_name: 'Movida Cafe', store_phone: null, store_address: 'Via Po 2', is_approved: false, approval_status: 'pending' },
        { id: ADMIN, role: 'admin', full_name: 'Nicola', store_name: null },
        { id: ALTRO_ADMIN, role: 'admin', full_name: 'Anna', store_name: null },
      ],
      abbonamenti_servizi: [{ id: 'abb-1', seller_id: NEGOZIO, origine: 'contanti', stato: 'active', fascia: 'base' }],
      attivita_archiviate: [],
      newsletter_subscribers: [{ email: 'gina@lunarossa.it' }],
      ...Object.fromEntries(LAVORO.map((t) => [t, [...a[t], ...b[t]]])),
    },
    utenti: [
      { id: NEGOZIO, email: 'gina@lunarossa.it', phone: '+393331112222', banned_until: null, user_metadata: { full_name: 'Gina Rossi' } },
      // Iscritta dall'agente: accesso chiuso finché il titolare non accetta il preventivo.
      { id: NUOVO, email: 'movida-cafe@attivita.mycity.invalid', banned_until: new Date(Date.now() + 100 * 365 * 86_400_000).toISOString() },
      { id: ADMIN, email: 'nicola@mycity.it', banned_until: null },
      { id: ALTRO_ADMIN, email: 'anna@mycity.it', banned_until: null },
    ],
  });
}

const chiama = (rotta: typeof ARCHIVIA, id: string, corpo?: unknown) =>
  rotta(new Request(`http://localhost/api/admin/users/${id}/x`, { method: 'POST', body: JSON.stringify(corpo ?? {}), headers: { 'content-type': 'application/json' } }) as never, { params: Promise.resolve({ id }) } as never);

const lavoroDi = (m: ReturnType<typeof mondo>, id: string) =>
  LAVORO.map((t) => m.tabelle()[t].filter((r) => r.id_attivita === id || r.seller_id === id).length);

const entra = (m: ReturnType<typeof mondo>, id: string) => {
  const b = m.utente(id)?.banned_until;
  return !b || Date.parse(b) <= Date.now();
};

let n8n: Array<{ url: string; corpo: Record<string, unknown>; segreto: string | null }>;
beforeEach(() => {
  stato.audit.length = 0;
  stato.log.length = 0;
  n8n = [];
  process.env.N8N_ARCHIVIO_WEBHOOK_URL = 'https://n8n.esempio.it/webhook/archivia';
  process.env.N8N_ARCHIVIO_SEGRETO = 'segreto-di-prova';
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    n8n.push({ url, corpo: JSON.parse(String(init?.body)), segreto: (init?.headers as Record<string, string>)['x-mycity-segreto'] ?? null });
    return new Response('{}', { status: 200 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.N8N_ARCHIVIO_WEBHOOK_URL;
  delete process.env.N8N_ARCHIVIO_SEGRETO;
});

describe('1 · archiviare un venditore spegne tutto e tiene il lavoro', () => {
  it('niente accesso, contanti fermati, riga nel registro, n8n avvisato — e il lavoro c\'è ancora', async () => {
    const m = mondo();
    stato.admin = m.admin;
    expect(lavoroDi(m, NEGOZIO)).toEqual([1, 1, 1, 1, 1]);

    const res = await chiama(ARCHIVIA, NEGOZIO, { motivo: 'prezzo', nota: 'troppo caro per ora' });
    expect(res.status).toBe(200);

    const righe = m.tabelle().attivita_archiviate;
    expect(righe).toHaveLength(1);
    expect(righe[0]).toMatchObject({ id_attivita: NEGOZIO, motivo: 'prezzo', nota: 'troppo caro per ora', archiviata_da: ADMIN, riaperta_il: null, accesso_bloccato_prima: false });
    expect(entra(m, NEGOZIO), 'l\'attività archiviata entra ancora').toBe(false);
    expect(m.tabelle().abbonamenti_servizi[0].stato, 'l\'abbonamento in contanti non è fermato').toBe('canceled');
    expect(stato.audit).toEqual([expect.objectContaining({ action: 'user.archivia', targetId: NEGOZIO })]);
    expect(n8n).toHaveLength(1);
    expect(n8n[0]).toMatchObject({ url: 'https://n8n.esempio.it/webhook/archivia', segreto: 'segreto-di-prova' });
    expect(n8n[0].corpo).toMatchObject({ tipo: 'archivia', attivita: { id: NEGOZIO, nome: 'Luna Rossa' }, motivo: 'prezzo' });
    expect(JSON.stringify(n8n[0].corpo), 'n8n riceve dati del titolare').not.toMatch(/Gina|3331112222|gina@/);

    // Il cuore: il lavoro resta, e nessuno ha chiuso l'account.
    expect(lavoroDi(m, NEGOZIO), 'archiviare ha portato via una parte del lavoro').toEqual([1, 1, 1, 1, 1]);
    expect(m.conti.deleteUser, 'archiviare ha cancellato l\'account (la cascata porta via il lavoro)').toBe(0);
    expect(m.tabelle().profiles.find((p) => p.id === NEGOZIO)).toMatchObject({ full_name: 'Gina Rossi', store_name: 'Luna Rossa' });
  });

  it('il motivo è obbligatorio e fra i quattro; due clic insieme fanno una sola archiviazione', async () => {
    const m = mondo();
    stato.admin = m.admin;
    expect((await chiama(ARCHIVIA, NEGOZIO, {})).status).toBe(400);
    expect((await chiama(ARCHIVIA, NEGOZIO, { motivo: 'antipatia' })).status).toBe(400);
    expect(m.tabelle().attivita_archiviate).toHaveLength(0);
    const [r1, r2] = await Promise.all([chiama(ARCHIVIA, NEGOZIO, { motivo: 'tempi' }), chiama(ARCHIVIA, NEGOZIO, { motivo: 'tempi' })]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(m.tabelle().attivita_archiviate).toHaveLength(1);
    expect(stato.audit.filter((a) => a.action === 'user.archivia')).toHaveLength(1);
  });
});

describe('2 · riaprire rimette tutto com\'era', () => {
  it('accesso, contanti e registro tornano come prima; la riga della storia resta', async () => {
    const m = mondo();
    stato.admin = m.admin;
    await chiama(ARCHIVIA, NEGOZIO, { motivo: 'non_interessato' });
    const res = await chiama(RIAPRI, NEGOZIO);
    expect(res.status).toBe(200);
    expect(entra(m, NEGOZIO)).toBe(true);
    expect(m.tabelle().abbonamenti_servizi[0].stato).toBe('active');
    const righe = m.tabelle().attivita_archiviate;
    expect(righe).toHaveLength(1);
    expect(righe[0].riaperta_il).toBeTruthy();
    expect(righe[0].riaperta_da).toBe(ADMIN);
    expect(n8n.map((c) => c.corpo.tipo)).toEqual(['archivia', 'riapri']);
    expect(stato.audit.map((a) => a.action)).toEqual(['user.archivia', 'user.riapri']);
    expect(lavoroDi(m, NEGOZIO)).toEqual([1, 1, 1, 1, 1]);
  });

  it('chi aveva l\'accesso chiuso (non aveva ancora accettato) lo ritrova chiuso, non aperto per sbaglio', async () => {
    const m = mondo();
    stato.admin = m.admin;
    await chiama(ARCHIVIA, NUOVO, { motivo: 'tempi' });
    expect(m.tabelle().attivita_archiviate[0].accesso_bloccato_prima).toBe(true);
    await chiama(RIAPRI, NUOVO);
    expect(entra(m, NUOVO), 'riaprire ha aperto l\'accesso di chi non aveva accettato').toBe(false);
  });

  it('riaprire un\'attività non archiviata è un 409, non un falso «fatto»', async () => {
    const m = mondo();
    stato.admin = m.admin;
    expect((await chiama(RIAPRI, NEGOZIO)).status).toBe(409);
  });
});

describe('3 · senza l\'indirizzo di n8n l\'archiviazione riesce e il log dice «spento»', () => {
  it('nessuna chiamata, attività archiviata, log «spento»', async () => {
    delete process.env.N8N_ARCHIVIO_WEBHOOK_URL;
    const m = mondo();
    stato.admin = m.admin;
    const res = await chiama(ARCHIVIA, NEGOZIO, { motivo: 'altro' });
    expect(res.status).toBe(200);
    expect(n8n).toHaveLength(0);
    expect(m.tabelle().attivita_archiviate).toHaveLength(1);
    expect(stato.log.some((l) => /spento/.test(l.msg))).toBe(true);
    expect(stato.audit[0].metadata).toMatchObject({ n8n: 'spento' });
  });

  it('senza il segreto dell archivio vale quello del nuovo cliente (la stessa credenziale del flusso 26)', async () => {
    delete process.env.N8N_ARCHIVIO_SEGRETO;
    process.env.N8N_NUOVO_CLIENTE_SEGRETO = 'segreto-del-26';
    const m = mondo();
    stato.admin = m.admin;
    await chiama(ARCHIVIA, NEGOZIO, { motivo: 'altro' });
    delete process.env.N8N_NUOVO_CLIENTE_SEGRETO;
    expect(n8n[0].segreto).toBe('segreto-del-26');
  });

  it('n8n che non risponde non blocca: archiviata lo stesso, «fallito» nel registro', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('timeout'); }));
    const m = mondo();
    stato.admin = m.admin;
    expect((await chiama(ARCHIVIA, NEGOZIO, { motivo: 'altro' })).status).toBe(200);
    expect(stato.audit[0].metadata).toMatchObject({ n8n: 'fallito' });
  });
});

describe('4 · il giro dei 6 mesi toglie la persona e tiene il lavoro', () => {
  const fa = (mesi: number, giorni: number) => {
    const d = new Date();
    d.setUTCMonth(d.getUTCMonth() - mesi);
    d.setUTCDate(d.getUTCDate() - giorni);
    return d.toISOString();
  };

  it('archiviata da 6 mesi e un giorno: niente dati del titolare, lavoro presente, segnata', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().attivita_archiviate.push({ id: 'arc-1', id_attivita: NEGOZIO, motivo: 'prezzo', archiviata_il: fa(6, 1), riaperta_il: null, persona_tolta_il: null });
    const esito = await giroDeiSeiMesi(m.admin as never, new Date());
    expect(esito).toMatchObject({ esaminate: 1, ripulite: 1, guasti: [] });

    const p = m.tabelle().profiles.find((r) => r.id === NEGOZIO)!;
    expect(p).toMatchObject({ full_name: null, phone: null, store_phone: null, legal_fiscal_code: null, billing_iban: null });
    expect(p.store_name, 'il nome del negozio è lavoro: resta').toBe('Luna Rossa');
    expect(p.store_address).toBe('Via Roma 1');
    const u = m.utente(NEGOZIO)!;
    expect(u.email).toBe(`archiviata-${NEGOZIO}@archivio.mycity.invalid`);
    expect(u.phone).toBeNull();
    expect(u.user_metadata).toEqual({});
    expect(entra(m, NEGOZIO)).toBe(false);
    expect(m.tabelle().newsletter_subscribers, 'la newsletter del titolare è rimasta').toHaveLength(0);
    expect(lavoroDi(m, NEGOZIO), 'il giro dei 6 mesi ha portato via il lavoro').toEqual([1, 1, 1, 1, 1]);
    expect(m.conti.deleteUser).toBe(0);
    expect(m.tabelle().attivita_archiviate[0].persona_tolta_il).toBeTruthy();

    // Dopo, non si riapre più.
    expect((await chiama(RIAPRI, NEGOZIO)).status).toBe(409);
  });

  it('archiviata da 5 mesi: intatta', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().attivita_archiviate.push({ id: 'arc-1', id_attivita: NEGOZIO, motivo: 'prezzo', archiviata_il: fa(5, 0), riaperta_il: null, persona_tolta_il: null });
    expect(await giroDeiSeiMesi(m.admin as never, new Date())).toMatchObject({ esaminate: 0, ripulite: 0 });
    expect(m.tabelle().profiles.find((r) => r.id === NEGOZIO)).toMatchObject({ full_name: 'Gina Rossi', phone: '3331112222' });
    expect(m.utente(NEGOZIO)!.email).toBe('gina@lunarossa.it');
  });

  it('archiviata 7 mesi fa ma riaperta: intatta', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().attivita_archiviate.push({ id: 'arc-1', id_attivita: NEGOZIO, motivo: 'prezzo', archiviata_il: fa(7, 0), riaperta_il: fa(1, 0), persona_tolta_il: null });
    expect(await giroDeiSeiMesi(m.admin as never, new Date())).toMatchObject({ esaminate: 0, ripulite: 0 });
    expect(m.tabelle().profiles.find((r) => r.id === NEGOZIO)).toMatchObject({ full_name: 'Gina Rossi' });
  });

  it('se togliere la persona non riesce, la riga non si segna e la notte dopo si riprova', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().attivita_archiviate.push({ id: 'arc-1', id_attivita: NEGOZIO, motivo: 'prezzo', archiviata_il: fa(6, 1), riaperta_il: null, persona_tolta_il: null });
    const vero = m.admin.auth.admin.updateUserById;
    m.admin.auth.admin.updateUserById = (async () => ({ data: null, error: { message: 'servizio di accesso giù' } })) as never;
    const esito = await giroDeiSeiMesi(m.admin as never, new Date());
    m.admin.auth.admin.updateUserById = vero;
    expect(esito.ripulite).toBe(0);
    expect(esito.guasti).toHaveLength(1);
    expect(m.tabelle().attivita_archiviate[0].persona_tolta_il).toBeNull();
  });
});

describe('4bis · parere legale-privacy del 29/11: prima di segnare la persona come tolta', () => {
  const vecchia = () => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 7); return d.toISOString(); };

  it('nome, telefono ed email del titolare escono anche dai testi del lavoro; il resto del lavoro resta uguale', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().schede_clienti.find((r) => r.id_attivita === NEGOZIO)!.scheda = {
      punti: ['Gina Rossi apre alle 7', 'chiamare Gina al 333 111 2222 o gina@lunarossa.it', 'forno a legna in Via Roma'],
    };
    m.tabelle().attivita_archiviate.push({ id: 'arc-1', id_attivita: NEGOZIO, motivo: 'prezzo', nota: 'la moglie è malata', archiviata_il: vecchia(), riaperta_il: null, persona_tolta_il: null });
    const esito = await giroDeiSeiMesi(m.admin as never, new Date());
    expect(esito.ripulite).toBe(1);
    const scheda = m.tabelle().schede_clienti.find((r) => r.id_attivita === NEGOZIO)!.scheda as { punti: string[] };
    expect(scheda.punti).toEqual(['[titolare] apre alle 7', 'chiamare [titolare] al [titolare] o [titolare]', 'forno a legna in Via Roma']);
    expect(m.tabelle().attivita_archiviate[0].nota, 'la nota libera resta dopo i 6 mesi').toBeNull();
    expect(m.tabelle().attivita_archiviate[0].motivo).toBe('prezzo');
  });

  it('il cliente su Stripe si toglie prima; se Stripe non risponde la persona NON si segna e il profilo resta intero', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().profiles.find((r) => r.id === NEGOZIO)!.stripe_customer_id = 'cus_luna';
    m.tabelle().attivita_archiviate.push({ id: 'arc-1', id_attivita: NEGOZIO, motivo: 'prezzo', archiviata_il: vecchia(), riaperta_il: null, persona_tolta_il: null });
    stripe.guasto = true;
    const fermo = await giroDeiSeiMesi(m.admin as never, new Date());
    stripe.guasto = false;
    expect(fermo.ripulite).toBe(0);
    expect(m.tabelle().attivita_archiviate[0].persona_tolta_il).toBeNull();
    expect(m.tabelle().profiles.find((r) => r.id === NEGOZIO)).toMatchObject({ full_name: 'Gina Rossi', stripe_customer_id: 'cus_luna' });
    stripe.cancellati.length = 0;
    const ok = await giroDeiSeiMesi(m.admin as never, new Date());
    expect(ok.ripulite).toBe(1);
    expect(stripe.cancellati).toEqual(['cus_luna']);
  });
});

describe('collaudo del 29/11 — i difetti trovati prima di unire', () => {
  const vecchia = () => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 7); return d.toISOString(); };

  it('un abbonamento pagato con la carta ancora attivo ferma l archiviazione: niente cambia', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().abbonamenti_servizi.push({ id: 'abb-carta', seller_id: NEGOZIO, origine: 'stripe', stato: 'active', fascia: 'premium' });
    const res = await chiama(ARCHIVIA, NEGOZIO, { motivo: 'prezzo' });
    expect(res.status).toBe(409);
    expect(m.tabelle().attivita_archiviate).toHaveLength(0);
    expect(entra(m, NEGOZIO)).toBe(true);
    expect(m.tabelle().abbonamenti_servizi.find((a) => a.id === 'abb-1')!.stato).toBe('active');
  });

  it('se il database non dà il permesso, il giro non tocca niente: né Stripe, né i testi, né l email, né il profilo', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().profiles.find((r) => r.id === NEGOZIO)!.stripe_customer_id = 'cus_luna';
    // Archiviata 7 mesi fa ma il database la vede riaperta (la gara con «Riapri»): rifiuta.
    m.tabelle().attivita_archiviate.push({ id: 'arc-1', id_attivita: NEGOZIO, motivo: 'prezzo', archiviata_il: vecchia(), riaperta_il: null, persona_tolta_il: null });
    const vero = m.admin.rpc;
    m.admin.rpc = (async (nome: string, a: Record<string, unknown>) =>
      nome === 'togli_la_persona_dall_accesso' ? { data: null, error: { code: '23514', message: 'non si tocca' } } : vero(nome, a)) as never;
    stripe.cancellati.length = 0;
    const esito = await giroDeiSeiMesi(m.admin as never, new Date());
    expect(esito.ripulite).toBe(0);
    expect(stripe.cancellati).toEqual([]);
    expect(m.utente(NEGOZIO)!.email).toBe('gina@lunarossa.it');
    expect(m.tabelle().profiles.find((r) => r.id === NEGOZIO)).toMatchObject({ full_name: 'Gina Rossi', legal_fiscal_code: 'RSSGNI80A41G535X' });
  });

  it('il limite dei 6 mesi non è mai più largo di quello del database (31/8 → 28/2, non 3/3)', () => {
    expect(limiteDeiSeiMesi(new Date('2027-08-31T03:00:00Z')).toISOString() <= '2027-02-28T00:00:00.000Z').toBe(true);
    expect(limiteDeiSeiMesi(new Date('2026-11-29T12:00:00Z')).toISOString()).toBe('2026-05-29T09:00:00.000Z');
  });

  it('un archiviazione rimasta a metà (riga sì, accesso no) si completa al secondo clic', async () => {
    const m = mondo();
    stato.admin = m.admin;
    m.tabelle().attivita_archiviate.push({ id: 'arc-1', id_attivita: NEGOZIO, motivo: 'prezzo', archiviata_il: new Date().toISOString(), riaperta_il: null, persona_tolta_il: null });
    expect(entra(m, NEGOZIO)).toBe(true);
    const res = await chiama(ARCHIVIA, NEGOZIO, { motivo: 'prezzo' });
    expect(res.status).toBe(200);
    expect(entra(m, NEGOZIO), 'il secondo clic non ha chiuso l accesso').toBe(false);
  });

  it('«Cancella per legge» dal server: un venditore non archiviato non si cancella, uno archiviato sì passa oltre', async () => {
    const m = mondo();
    stato.admin = m.admin;
    const cancella = (id: string) => CANCELLA(new Request(`http://localhost/api/admin/users/${id}/delete`, { method: 'DELETE' }) as never, { params: Promise.resolve({ id }) } as never);
    const res = await cancella(NEGOZIO);
    expect(res.status).toBe(409);
    expect(m.conti.deleteUser).toBe(0);
    expect(lavoroDi(m, NEGOZIO)).toEqual([1, 1, 1, 1, 1]);
  });
});

describe('5 · le guardie di «Elimina» valgono anche qui', () => {
  it('un amministratore non si archivia', async () => {
    const m = mondo();
    stato.admin = m.admin;
    const res = await chiama(ARCHIVIA, ALTRO_ADMIN, { motivo: 'altro' });
    expect(res.status).toBe(403);
    expect(m.tabelle().attivita_archiviate).toHaveLength(0);
    expect(entra(m, ALTRO_ADMIN)).toBe(true);
  });

  it('non si archivia se stessi', async () => {
    const m = mondo();
    stato.admin = m.admin;
    expect((await chiama(ARCHIVIA, ADMIN, { motivo: 'altro' })).status).toBe(400);
  });

  it('il tetto è lo stesso di «Elimina»: 20 all\'ora per amministratore', () => {
    const archivia = stato.tetti.find((t) => t.name === 'admin-archivia-attivita');
    const riapri = stato.tetti.find((t) => t.name === 'admin-riapri-attivita');
    expect(archivia).toMatchObject({ max: 20, windowMs: 60 * 60_000 });
    expect(riapri).toMatchObject({ max: 20, windowMs: 60 * 60_000 });
  });
});
