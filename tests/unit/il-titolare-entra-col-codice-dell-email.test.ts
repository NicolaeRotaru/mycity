import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * 27/11/2026 — IL TITOLARE CONFERMA COL CODICE DELL'EMAIL ED ENTRA.
 *
 * Nicola: «dopo il click entra nella sua pagina venditore con l'abbonamento che ha scelto», e «codice
 * dall'email». Due collaudi della sicurezza hanno bocciato le forme di prima: entrare senza provare l'email,
 * poi mettere l'email sull'utente del negozio già per mandare il codice. Ora il codice lo fa il sito
 * (lib/agenzia/codice-dal-link.ts, qui VERO, non finto) e il negozio non si tocca finché non torna giusto.
 * Casi (dato → atteso):
 *  · /codice → parte il codice all'email scritta, torna un gettone; l'utente del negozio NON si tocca, nessun
 *    link di Supabase, il preventivo resta aperto, nessun avviso. Stessa risposta per qualunque email;
 *  · /codice su un preventivo accettato o chiuso → rifiuto; email non partita → lo dice; il codice non sta
 *    nell'oggetto dell'email;
 *  · /accetta col codice giusto, browser vuoto → si accetta nella fascia confermata, si sblocca lì, l'email va
 *    sull'utente solo ora, la risposta porta i cookie ed `entra: /seller/abbonamento`; il gettone della sessione
 *    nasce prima del link dell'email;
 *  · codice sbagliato, codice di un'altra email, gettone ritoccato, codice scaduto, troppi tentativi, codice o
 *    gettone mancanti → niente si accetta e l'utente non si tocca;
 *  · un altro account già dentro → si accetta (l'email è provata) ma la sua sessione non si tocca: `entra` null;
 *  · da un altro sito, da Origin «null», con un corpo non JSON → rifiutate tutte e due le porte.
 *
 * 27/11/2026 verso le 17:40 — la visita di SDG scelta nella stessa pagina (lib/agenzia/visita-sdg.ts):
 *  · con un orario proposto → si salva sul preventivo con l'accettazione, e l'email al titolare dice il giorno;
 *  · un orario inventato o passato → 400 prima del codice, niente si accetta;
 *  · l'ora appena presa da un'altra attività (indice unico, 23505) → 409, niente si accetta, l'utente non si tocca;
 *  · senza la colonna (migrazione 999b non applicata) → si accetta lo stesso, senza la visita sul preventivo;
 *  · senza visita → si accetta (nessun giorno libero, o pagina vecchia).
 */

const GC = '0de1905e-7000-4000-8000-0000000000aa';
const CODICE = 'c'.repeat(64);

const db = vi.hoisted(() => ({
  preventivo: null as null | { seller_id: string; codice: string; stato: string; fascia_scelta: string | null; visita_il?: string | null; servizi_scelti?: string[] | null; profiles: { store_name: string } },
  /** 2/12 — Il profilo dell'attività: su MyCity sì o no (`su_mycity`, 999zm), come l'ha segnato il venditore. */
  profilo: { visibile_senza_abbonamento: false, su_mycity: null } as { visibile_senza_abbonamento: boolean; su_mycity: boolean | null },
  profiliScritti: [] as Array<Record<string, unknown>>,
  /** 2/12 (collaudo) — Il database senza la colonna della 999zm, o la lettura del profilo che cade. */
  senzaColonnaMyCity: false,
  profiloRotto: false,
  /** L'errore che il database dà a una scrittura con la visita: ora già presa, o colonna che non c'è. */
  erroreVisita: null as null | { code: string; message: string },
  posta: [] as Array<Record<string, unknown>>,
  link: [] as Array<Record<string, unknown>>,
  utente: [] as Array<Record<string, unknown>>,
  erroreUtente: null as null | { message: string; code?: string },
  /** 28/11 — La riapertura del preventivo non riesce (doppio guasto). */
  riaperturaRotta: false,
  postaRotta: false,
  sblocchi: [] as string[],
  avvisi: [] as string[],
  testiAvvisi: [] as string[],
  ordine: [] as string[],
  contatori: new Map<string, number>(),
  sessione: null as null | {
    altro: boolean;
    gettoni: string[];
    scritti: Array<{ name: string; value: string; options: Record<string, unknown> }>;
  },
}));

// 2/12/2026 — Il giorno dell'appuntamento è obbligatorio finché ce n'è uno libero (app/api/preventivo/[codice]/accetta).
// Qui il calendario è pieno, come chi non lo sceglie perché non può: resta la prova di prima. Libero solo dove si dice.
const calendario = vi.hoisted(() => ({ pieno: true }));
vi.mock('@/lib/agenzia/orari-presi', async () => {
  const { giorniDellaVisita } = await import('@/lib/agenzia/visita-sdg');
  return { orariGiaPresi: async () => (calendario.pieno ? giorniDellaVisita(new Date()).flatMap((g) => g.orari.map((o) => o.id)) : []) };
});
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
// Il tetto vero, contato in memoria: serve alla prova dei troppi tentativi.
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async (o: { key: string; max: number }) => {
    const n = (db.contatori.get(o.key) ?? 0) + 1;
    db.contatori.set(o.key, n);
    return { allowed: n <= o.max, remaining: Math.max(0, o.max - n), retryAfterSec: 60, limit: o.max };
  }),
  getClientIp: () => '1.2.3.4',
}));
vi.mock('@/lib/stripe/client', () => ({ isStripeConfigured: () => false }));
vi.mock('@/lib/email/client', () => ({
  sendEmail: vi.fn(async (m: Record<string, unknown>) => {
    if (db.postaRotta) return { ok: false };
    db.ordine.push('email');
    db.posta.push(m);
    return { ok: true, id: 'e1' };
  }),
}));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async (titolo: string, testo: string) => { db.avvisi.push(titolo); db.testiAvvisi.push(testo); }) }));
vi.mock('@/lib/agenzia/abbonamento-contanti', () => ({
  sbloccaInContanti: vi.fn(async (_admin: unknown, _id: string, fascia: string) => { db.sblocchi.push(fascia); return { esito: 'sbloccata', fascia }; }),
  sbloccoRiuscito: () => true,
}));
vi.mock('@/lib/agenzia/entra-dal-link', () => ({
  sessioneDalLink: () => {
    const s = db.sessione;
    if (!s) return null;
    return {
      scritti: s.scritti,
      dentroUnAltro: async () => s.altro,
      entra: async (gettone: string) => {
        db.ordine.push(`sessione:${gettone}`);
        s.gettoni.push(gettone);
        s.scritti.push({ name: 'sb-test-auth-token', value: 'base64-sessione', options: { path: '/', sameSite: 'lax' } });
        return true;
      },
    };
  },
}));
vi.mock('@/lib/supabase/server', () => {
  const tabellaPreventivi = () => ({
    select: () => ({ eq: (_c: string, codice: string) => ({ maybeSingle: async () => ({ data: db.preventivo && db.preventivo.codice === codice ? db.preventivo : null, error: null }) }) }),
    update: (valori: Record<string, unknown>) => {
      const filtri: Record<string, unknown> = {};
      const catena = {
        eq: (c: string, v: unknown) => { filtri[c] = v; return catena; },
        select: async () => {
          if (db.erroreVisita && 'visita_il' in valori) return { data: null, error: db.erroreVisita };
          const p = db.preventivo;
          if (p && p.codice === filtri.codice && (filtri.stato === undefined || p.stato === filtri.stato)) {
            Object.assign(p, valori);
            return { data: [{ seller_id: p.seller_id }], error: null };
          }
          return { data: [], error: null };
        },
        then: (res: (v: unknown) => unknown) => {
          if (db.riaperturaRotta && valori.stato === 'aperto') return res({ error: { message: 'database giù' } });
          const p = db.preventivo;
          if (p && p.codice === filtri.codice) Object.assign(p, valori);
          return res({ error: null });
        },
      };
      return catena;
    },
  });
  return {
    getAdminSupabase: () => ({
      from: (t: string) => {
        if (t === 'preventivi_con_codice') return tabellaPreventivi();
        if (t === 'schede_clienti') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
        if (t === 'profiles') return {
          update: (v: Record<string, unknown>) => { db.profiliScritti.push(v); return { eq: async () => ({ error: null }) }; },
          select: (colonne: string) => ({ eq: () => ({ maybeSingle: async () => {
            if (colonne.includes('su_mycity') && db.senzaColonnaMyCity) return { data: null, error: { code: '42703', message: 'column profiles.su_mycity does not exist' } };
            if (colonne.includes('su_mycity') && db.profiloRotto) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
            return { data: { ...db.profilo }, error: null };
          } }) }),
        };
        // Se scheda e pagella sono aperte (lib/agenzia/scheda-dopo-abbonamento.ts): nessun abbonamento.
        if (t === 'abbonamenti_servizi') return { select: () => ({ eq: () => ({ in: () => ({ limit: async () => ({ data: [], error: null }) }), limit: async () => ({ data: [], error: null }) }) }) };
        throw new Error(`tabella inattesa ${t}`);
      },
      auth: {
        admin: {
          updateUserById: async (id: string, v: Record<string, unknown>) => {
            if (db.erroreUtente) return { data: null, error: db.erroreUtente };
            db.utente.push({ id, ...v });
            return { data: { user: { id } }, error: null };
          },
          generateLink: async (a: Record<string, unknown>) => {
            const n = db.link.length + 1;
            db.link.push(a);
            db.ordine.push(`link${n}`);
            return { data: { properties: { action_link: `https://supabase.test/verify?token=t${n}`, hashed_token: `hash-${n}`, email_otp: '123456' } }, error: null };
          },
        },
      },
    }),
  };
});

async function porta(percorso: 'codice' | 'accetta', corpo: Record<string, unknown>, intestazioni: Record<string, string> = {}) {
  const { POST } = percorso === 'codice'
    ? await import('@/app/api/preventivo/[codice]/codice/route')
    : await import('@/app/api/preventivo/[codice]/accetta/route');
  return POST(
    new Request(`https://mycity.example/api/preventivo/${CODICE}/${percorso}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...intestazioni },
      body: JSON.stringify(corpo),
    }),
    { params: Promise.resolve({ codice: CODICE }) },
  );
}

const EMAIL = { email: 'titolare@grida.it', abbonamento: 'premium' };

/** Chiede il codice e lo legge dall'email, come il titolare. */
async function chiediCodice(email = EMAIL.email): Promise<{ codice: string; gettone: string }> {
  const r = await porta('codice', { ...EMAIL, email });
  const corpo = await r.json();
  const html = String(db.posta.at(-1)?.html ?? '');
  const codice = /letter-spacing:8px[^>]*>(\d{6})</.exec(html)?.[1] ?? '';
  return { codice, gettone: corpo.data?.gettone ?? '' };
}

const conferma = (c: { codice: string; gettone: string }, altro: Record<string, unknown> = {}) =>
  porta('accetta', { ...EMAIL, accettoCondizioni: true, ...c, ...altro });

beforeEach(() => {
  vi.resetModules();
  process.env.CODICE_PREVENTIVO_SECRET = 'segreto-delle-prove-lungo-almeno-32-caratteri';
  // 2/12/2026 — Qui il venditore non ha segnato l'abbonamento: lo sceglie il titolare (il Premium di EMAIL). Quello che il
  // venditore segna non si cambia più dal link: lo provano le prove del 2/12 in fondo.
  db.preventivo = { seller_id: GC, codice: CODICE, stato: 'aperto', fascia_scelta: null, profiles: { store_name: 'Grida Caffè' } };
  db.profilo = { visibile_senza_abbonamento: false, su_mycity: null };
  db.profiliScritti = [];
  db.senzaColonnaMyCity = false;
  db.profiloRotto = false;
  db.posta = [];
  db.link = [];
  db.utente = [];
  db.erroreUtente = null;
  db.riaperturaRotta = false;
  db.erroreVisita = null;
  db.postaRotta = false;
  db.sblocchi = [];
  db.avvisi = [];
  db.testiAvvisi = [];
  db.ordine = [];
  db.contatori = new Map();
  db.sessione = { altro: false, gettoni: [], scritti: [] };
  calendario.pieno = true;
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.CODICE_PREVENTIVO_SECRET;
});

describe('il codice parte, e il negozio non si tocca', () => {
  it('parte all email scritta, torna un gettone, e niente cambia: utente, preventivo, avvisi', async () => {
    const r = await porta('codice', EMAIL);
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(typeof corpo.data.gettone).toBe('string');
    expect(db.posta).toHaveLength(1);
    expect(db.posta[0].to).toBe('titolare@grida.it');
    const codice = /letter-spacing:8px[^>]*>(\d{6})</.exec(String(db.posta[0].html))?.[1];
    expect(codice).toMatch(/^\d{6}$/);
    // Il codice non si legge sulle notifiche (oggetto) e non torna al browser (gettone).
    expect(String(db.posta[0].subject)).not.toContain(codice!);
    expect(Buffer.from(corpo.data.gettone, 'base64url').toString()).not.toContain(codice!);
    expect(String(db.posta[0].html)).toContain('Premium');
    expect(db.utente).toEqual([]);
    expect(db.link).toEqual([]);
    expect(db.preventivo?.stato).toBe('aperto');
    expect(db.sblocchi).toEqual([]);
    expect(db.avvisi).toEqual([]);
  });

  it('stessa risposta per qualunque email: da qui non si scopre chi è iscritto', async () => {
    db.erroreUtente = { message: 'already registered', code: 'email_exists' };
    expect((await porta('codice', { ...EMAIL, email: 'gia@iscritta.it' })).status).toBe(200);
    expect((await porta('codice', { ...EMAIL, email: 'nuova@libera.it' })).status).toBe(200);
  });

  it('su un preventivo accettato o chiuso non parte niente', async () => {
    db.preventivo!.stato = 'accettato';
    expect((await porta('codice', EMAIL)).status).toBe(409);
    db.preventivo!.stato = 'chiuso';
    expect((await porta('codice', EMAIL)).status).toBe(409);
    expect(db.posta).toEqual([]);
  });

  it('se l email non parte, lo dice', async () => {
    db.postaRotta = true;
    const r = await porta('codice', EMAIL);
    expect(r.status).toBe(503);
    expect((await r.json()).error.message).toContain('Non sono riuscito a mandarti il codice');
  });
});

describe('col codice giusto si accetta e si entra', () => {
  it('browser vuoto: accetta nella fascia confermata, l email va sull utente solo ora, e la risposta apre la sessione', async () => {
    const c = await chiediCodice();
    db.ordine = [];
    const r = await conferma(c);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, data: { url: null, accessoInviato: true, entra: '/seller/abbonamento' } });
    expect(r.headers.get('set-cookie') ?? '').toContain('sb-test-auth-token=base64-sessione');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(db.utente).toEqual([{ id: GC, email: 'titolare@grida.it', email_confirm: true, ban_duration: 'none' }]);
    expect(db.preventivo?.stato).toBe('accettato');
    expect(db.preventivo?.fascia_scelta).toBe('premium');
    expect(db.sblocchi).toEqual(['premium']);
    expect(db.avvisi).toHaveLength(1);
    // Il gettone della sessione nasce prima del link dell'email per rientrare, così quello resta buono.
    expect(db.ordine).toEqual(['link1', 'sessione:hash-1', 'link2', 'email']);
  });

  it('con un altro account già dentro: si accetta, ma la sua sessione non si tocca', async () => {
    const c = await chiediCodice();
    db.sessione!.altro = true;
    const r = await conferma(c);
    const corpo = await r.json();
    expect(corpo.ok).toBe(true);
    expect(corpo.data.entra).toBeNull();
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(db.sessione!.gettoni).toEqual([]);
    expect(db.preventivo?.stato).toBe('accettato');
  });
});

describe('senza il codice giusto niente si accetta e il negozio non si tocca', () => {
  const nienteCambia = () => {
    expect(db.utente).toEqual([]);
    expect(db.preventivo?.stato).toBe('aperto');
    expect(db.sblocchi).toEqual([]);
    expect(db.avvisi).toEqual([]);
  };

  it('1/12: «Solo MyCity» su un link dove l agente non l ha scelto → rifiutato, niente cambia', async () => {
    const c = await chiediCodice();
    const r = await conferma(c, { abbonamento: 'gratis' });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('non prevede l’ingresso gratis');
    expect(r.headers.get('set-cookie')).toBeNull();
    nienteCambia();
  });

  it('un codice sbagliato', async () => {
    const c = await chiediCodice();
    const sbagliato = c.codice === '000000' ? '111111' : '000000';
    const r = await conferma({ ...c, codice: sbagliato });
    expect(r.status).toBe(400);
    expect((await r.json()).error.message).toContain('Il codice non è giusto');
    expect(r.headers.get('set-cookie')).toBeNull();
    nienteCambia();
  });

  it('il codice arrivato a un altra email, usato con l email vera del titolare (la falla dei collaudi)', async () => {
    const delVenditore = await chiediCodice('venditore@esempio.it');
    const r = await conferma(delVenditore, { email: 'titolare@grida.it' });
    expect(r.status).toBe(400);
    nienteCambia();
  });

  it('un gettone ritoccato per cambiare l email', async () => {
    const c = await chiediCodice('venditore@esempio.it');
    const dentro = JSON.parse(Buffer.from(c.gettone, 'base64url').toString());
    const ritoccato = Buffer.from(JSON.stringify({ ...dentro, e: 'titolare@grida.it' })).toString('base64url');
    const r = await conferma({ codice: c.codice, gettone: ritoccato });
    expect(r.status).toBe(400);
    nienteCambia();
  });

  it('un codice scaduto (dopo 10 minuti)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-27T16:00:00Z'));
    const c = await chiediCodice();
    vi.setSystemTime(new Date('2026-11-27T16:10:01Z'));
    const r = await conferma(c);
    expect(r.status).toBe(400);
    expect((await r.json()).error.message).toContain('scaduto');
    nienteCambia();
  });

  it('al sesto tentativo sullo stesso gettone serve un codice nuovo, anche se quello scritto è giusto', async () => {
    const c = await chiediCodice();
    const sbagliato = c.codice === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) expect((await conferma({ ...c, codice: sbagliato })).status).toBe(400);
    const r = await conferma(c);
    expect(r.status).toBe(400);
    expect((await r.json()).error.message).toContain('troppe volte');
    nienteCambia();
  });

  it('un gettone con un carattere in più in fondo conta come lo stesso: il sesto tentativo è fermo (collaudo M1)', async () => {
    const c = await chiediCodice();
    const sbagliato = c.codice === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) expect((await conferma({ codice: sbagliato, gettone: `${c.gettone}${'='.repeat(i % 2)}` })).status).toBe(400);
    const r = await conferma({ codice: c.codice, gettone: `${c.gettone}=` });
    expect((await r.json()).error.message).toContain('troppe volte');
    nienteCambia();
  });

  it('il gettone di un altro link non vale qui', async () => {
    const c = await chiediCodice();
    const { POST } = await import('@/app/api/preventivo/[codice]/accetta/route');
    const altroLink = 'd'.repeat(64);
    db.preventivo!.codice = altroLink;
    const r = await POST(
      new Request(`https://mycity.example/api/preventivo/${altroLink}/accetta`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...EMAIL, accettoCondizioni: true, ...c }),
      }),
      { params: Promise.resolve({ codice: altroLink }) },
    );
    expect(r.status).toBe(400);
    nienteCambia();
  });

  it('un gettone già usato, dopo l accettazione, non accetta una seconda volta', async () => {
    const c = await chiediCodice();
    expect((await conferma(c)).status).toBe(200);
    db.utente = [];
    const r = await conferma(c);
    expect(r.status).toBe(409);
    expect(db.utente).toEqual([]);
  });

  it('un segreto troppo corto non si usa', async () => {
    process.env.CODICE_PREVENTIVO_SECRET = 'corto';
    vi.resetModules();
    expect((await porta('codice', EMAIL)).status).toBe(503);
    nienteCambia();
  });

  it('senza codice o senza gettone', async () => {
    const c = await chiediCodice();
    expect((await porta('accetta', { ...EMAIL, accettoCondizioni: true, gettone: c.gettone })).status).toBe(400);
    expect((await porta('accetta', { ...EMAIL, accettoCondizioni: true, codice: c.codice })).status).toBe(400);
    nienteCambia();
  });

  it('senza il segreto sul server non parte nessun codice e non si accetta niente', async () => {
    const c = await chiediCodice();
    delete process.env.CODICE_PREVENTIVO_SECRET;
    vi.resetModules();
    expect((await porta('codice', EMAIL)).status).toBe(503);
    expect((await conferma(c)).status).toBe(400);
    nienteCambia();
  });
});

describe('le porte accettano solo JSON partito dal sito', () => {
  for (const percorso of ['codice', 'accetta'] as const) {
    it(`${percorso}: da un altro sito, da Origin «null» o con un corpo non JSON → rifiutata`, async () => {
      const corpo = percorso === 'codice' ? EMAIL : { ...EMAIL, accettoCondizioni: true, codice: '123456', gettone: 'x'.repeat(20) };
      expect((await porta(percorso, corpo, { origin: 'https://altro-sito.example' })).status).toBe(403);
      expect((await porta(percorso, corpo, { origin: 'null' })).status).toBe(403);
      expect((await porta(percorso, corpo, { 'content-type': 'text/plain' })).status).toBe(400);
      expect(db.posta).toEqual([]);
      expect(db.preventivo?.stato).toBe('aperto');
    });
  }
  it('dal sito stesso passa', async () => {
    expect((await porta('codice', EMAIL, { origin: 'https://mycity.example' })).status).toBe(200);
  });
});

describe('la visita di SDG scelta nel link', () => {
  /** Il secondo orario del primo giorno che il server propone adesso. */
  const orarioProposto = async () => (await import('@/lib/agenzia/visita-sdg')).giorniDellaVisita(new Date())[0].orari[1].id;

  it('un orario proposto si salva col preventivo, e l email al titolare dice il giorno', async () => {
    const visita = await orarioProposto();
    const { scriviVisita } = await import('@/lib/agenzia/visita-sdg');
    const c = await chiediCodice();
    const r = await conferma(c, { visita });
    expect(r.status).toBe(200);
    expect(db.preventivo?.stato).toBe('accettato');
    expect(db.preventivo?.visita_il).toBe(visita);
    const html = String(db.posta.at(-1)?.html ?? '');
    expect(html).toContain(`Ci vediamo ${scriviVisita(visita)}.`);
    expect(html).not.toContain('ti contattiamo noi per fissare l');
    // E Nicola nell'avviso legge quando SDG deve passare.
    expect(db.testiAvvisi[0]).toContain(`Il team di SDG passa da lui ${scriviVisita(visita)} (piano editoriale, foto e video).`);
  });

  it('un orario inventato o passato: 400 prima del codice, niente si accetta', async () => {
    const c = await chiediCodice();
    for (const visita of ['2020-01-06T09:00:00.000Z', 'domani alle dieci']) {
      const r = await conferma(c, { visita });
      expect(r.status, visita).toBe(400);
      expect((await r.json()).error.message).toContain('scegli un altro giorno per la visita');
    }
    expect(db.preventivo?.stato).toBe('aperto');
    expect(db.utente).toEqual([]);
    // Il codice non si è consumato: con un orario giusto entra.
    const r = await conferma(c, { visita: await orarioProposto() });
    expect(r.status).toBe(200);
  });

  it('l ora appena presa da un altra attività: 409, niente si accetta e l utente non si tocca', async () => {
    db.erroreVisita = { code: '23505', message: 'duplicate key value violates unique constraint "preventivi_con_codice_una_visita_per_ora"' };
    const c = await chiediCodice();
    const r = await conferma(c, { visita: await orarioProposto() });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('Quell’orario l’ha appena preso un’altra attività');
    expect(db.preventivo?.stato).toBe('aperto');
    expect(db.utente).toEqual([]);
    expect(db.avvisi).toEqual([]);
  });

  it('senza la colonna nel database (999b non applicata): si accetta lo stesso, senza la visita sul preventivo', async () => {
    db.erroreVisita = { code: 'PGRST204', message: "Could not find the 'visita_il' column of 'preventivi_con_codice' in the schema cache" };
    const c = await chiediCodice();
    const r = await conferma(c, { visita: await orarioProposto() });
    expect(r.status).toBe(200);
    expect(db.preventivo?.stato).toBe('accettato');
    expect(db.preventivo?.visita_il).toBeUndefined();
    expect(db.avvisi).toHaveLength(1);
    expect(db.testiAvvisi[0]).toContain('il giorno NON è salvato nel database (manca la migrazione 999b)');
    // Il titolare il giorno lo legge lo stesso nell'email.
    expect(String(db.posta.at(-1)?.html ?? '')).toContain('Ci vediamo');
  });

  it('un altro errore del database sulla scrittura con la visita non si ritenta: niente si accetta', async () => {
    db.erroreVisita = { code: '57P01', message: 'terminating connection due to administrator command' };
    const c = await chiediCodice();
    const r = await conferma(c, { visita: await orarioProposto() });
    expect(r.status).toBe(503);
    expect(db.preventivo?.stato).toBe('aperto');
    expect(db.utente).toEqual([]);
  });

  it('il ritentativo senza colonna prende il preventivo solo se è ancora aperto (due conferme insieme)', async () => {
    db.erroreVisita = { code: 'PGRST204', message: "Could not find the 'visita_il' column of 'preventivi_con_codice' in the schema cache" };
    const c = await chiediCodice();
    // Un'altra conferma è arrivata prima: il preventivo è già accettato quando parte il ritentativo.
    const { leggiPreventivoColCodice } = await import('@/lib/agenzia/preventivo-col-codice');
    const letto = await leggiPreventivoColCodice(CODICE);
    db.preventivo!.stato = 'accettato';
    const { accettaPreventivoColCodice } = await import('@/lib/agenzia/preventivo-col-codice');
    const esito = await accettaPreventivoColCodice({ preventivo: letto!, codice: CODICE, email: 'titolare@grida.it', fascia: 'premium', visita: await orarioProposto() });
    expect(esito).toMatchObject({ ok: false, motivo: 'GIA_ACCETTATO' });
    expect(db.utente).toEqual([]);
    expect(c.codice).toHaveLength(6);
  });

  it('senza visita si accetta (nessun giorno libero, o pagina aperta prima): l email dice che lo chiamiamo', async () => {
    const c = await chiediCodice();
    const r = await conferma(c);
    expect(r.status).toBe(200);
    expect(db.preventivo?.visita_il).toBeUndefined();
    expect(String(db.posta.at(-1)?.html ?? '')).toContain('ti contattiamo noi per fissare l');
    expect(db.testiAvvisi[0]).toContain('Non ha scelto il giorno della visita di SDG: chiamalo per fissarlo.');
  });

  // 2/12/2026 — Nicola: «prima ancora per poter accedere deve anche selezionare il giorno dell'appuntamento».
  it('col calendario libero, senza giorno non si entra: 400 prima del codice, niente si accetta', async () => {
    calendario.pieno = false;
    const c = await chiediCodice();
    const r = await conferma(c);
    expect(r.status).toBe(400);
    const { GIORNO_DA_SCEGLIERE } = await import('@/lib/agenzia/visita-sdg');
    expect((await r.json()).error?.message).toBe(GIORNO_DA_SCEGLIERE);
    expect(db.preventivo?.stato).toBe('aperto');
    expect(db.utente).toHaveLength(0);
    // Il codice non si è consumato: col giorno scelto si entra con lo stesso codice.
    const r2 = await conferma(c, { visita: await orarioProposto() });
    expect(r2.status).toBe(200);
    expect(db.preventivo?.visita_il).toBe(await orarioProposto());
  });
});

/**
 * 28/11/2026 verso le 13:30 — Nicola, iscrivendo un bar dal telefono: il pulsante dell'email vale una volta sola,
 * poi «Accedi» chiede email e password, e il titolare una password non l'aveva mai scelta. Casi (dato → atteso):
 *  · con la password → va sull'utente del negozio insieme all'email, e l'email dice «con la password che hai scelto»;
 *  · 7 caratteri, 73, o 40 «è» (40 caratteri ma 80 byte: Supabase conta i byte) → 400 prima del codice, niente
 *    si accetta, l'utente non si tocca;
 *  · la password non compare mai in avvisi a Nicola, email (html e testo) e registri;
 *  · senza password (pagina aperta prima di oggi) → si accetta come prima, e l'email dice «Password dimenticata?»;
 *  · Supabase la rifiuta (weak_password, 422) → 409 col messaggio della password, il preventivo torna aperto,
 *    nessun avviso «email già usata»;
 *  · un errore che nomina la password ma non è weak_password → resta il percorso dell'email.
 */
describe('la password scelta nel link', () => {
  const PASSWORD = 'pane-e-caffe-26';

  it('va sull utente del negozio insieme all email, e l email per entrare lo dice', async () => {
    const c = await chiediCodice();
    const r = await conferma(c, { password: PASSWORD });
    expect(r.status).toBe(200);
    expect(db.utente).toEqual([{ id: GC, email: 'titolare@grida.it', email_confirm: true, ban_duration: 'none', password: PASSWORD }]);
    expect(db.preventivo?.stato).toBe('accettato');
    const accesso = db.posta.at(-1)!;
    expect(String(accesso.html)).toContain('la password che hai scelto');
    expect(String(accesso.text)).toContain('la password che hai scelto');
    expect(String(accesso.html)).not.toContain(PASSWORD);
  });

  it('non compare mai in avvisi a Nicola, email e registri, nemmeno quando Supabase la rifiuta', async () => {
    const c = await chiediCodice();
    db.erroreUtente = { message: 'Password is known to be weak', code: 'weak_password' };
    await conferma(c, { password: PASSWORD });
    db.erroreUtente = null;
    const ok = await conferma(c, { password: PASSWORD });
    expect(ok.status).toBe(200);
    const { logger } = await import('@/lib/logger');
    const registri = JSON.stringify([vi.mocked(logger.error).mock.calls, vi.mocked(logger.warn).mock.calls, vi.mocked(logger.info).mock.calls]);
    expect(registri).toContain('password rifiutata');
    expect(registri).not.toContain(PASSWORD);
    expect(db.testiAvvisi.length).toBeGreaterThan(0);
    expect(JSON.stringify([db.avvisi, db.testiAvvisi])).not.toContain(PASSWORD);
    expect(JSON.stringify(db.posta)).not.toContain(PASSWORD);
  });

  it.each([['7 caratteri', '1234567'], ['73 caratteri', 'a'.repeat(73)], ['40 «è», 80 byte', 'è'.repeat(40)]])('%s: 400 prima del codice, niente si accetta', async (_n, password) => {
    const c = await chiediCodice();
    const r = await conferma(c, { password });
    expect(r.status).toBe(400);
    expect((await r.json()).error.message).toMatch(/password/i);
    expect(db.utente).toEqual([]);
    expect(db.preventivo?.stato).toBe('aperto');
    // La password corta non ha consumato il codice: con quella giusta si accetta.
    const ok = await conferma(c, { password: PASSWORD });
    expect(ok.status).toBe(200);
  });

  it('senza password (pagina aperta prima di oggi): si accetta come prima, e l email indica «Password dimenticata?»', async () => {
    const c = await chiediCodice();
    const r = await conferma(c);
    expect(r.status).toBe(200);
    expect(db.utente[0]).not.toHaveProperty('password');
    expect(String(db.posta.at(-1)!.html)).toContain('Password dimenticata?');
  });

  it('Supabase la trova troppo semplice: 409 col motivo, il preventivo torna aperto, nessun avviso', async () => {
    const { PASSWORD_SEMPLICE } = await import('@/lib/auth/errori-nuova-password');
    const c = await chiediCodice();
    db.erroreUtente = { message: 'Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, 0123456789', code: 'weak_password' };
    const r = await conferma(c, { password: 'abcdefgh' });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toBe(PASSWORD_SEMPLICE);
    expect(db.preventivo?.stato).toBe('aperto');
    expect(db.avvisi).toEqual([]);
  });

  // Collaudo del 28/11: con la classe vera di Supabase, e il motivo che manda. Una password lunga ma rubata non
  // deve sentirsi dire «aggiungi numeri»: girerebbe in tondo, un codice nuovo a ogni giro.
  it('la classe vera di Supabase con motivo «pwned»: il titolare legge che è una password rubata', async () => {
    const { AuthWeakPasswordError } = await import('@supabase/supabase-js');
    const { PASSWORD_RUBATA } = await import('@/lib/auth/errori-nuova-password');
    const c = await chiediCodice();
    db.erroreUtente = new AuthWeakPasswordError('Password is known to be weak and easy to guess, please choose a different one.', 422, ['pwned']) as unknown as { message: string; code?: string };
    const r = await conferma(c, { password: 'Juventus-1897-campioni' });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toBe(PASSWORD_RUBATA);
    expect(db.preventivo?.stato).toBe('aperto');
  });

  it('password rifiutata e preventivo che non si riapre: «scrivici» al titolare e un avviso a Nicola', async () => {
    const c = await chiediCodice();
    db.erroreUtente = { message: 'Password should be at least 10 characters.', code: 'weak_password' };
    db.riaperturaRotta = true;
    const r = await conferma(c, { password: PASSWORD });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('Scrivici');
    expect(db.avvisi).toHaveLength(1);
    expect(db.testiAvvisi[0]).toContain('riaprilo a mano');
    expect(db.testiAvvisi[0]).not.toContain(PASSWORD);
  });

  it('un errore che nomina la password ma non è weak_password resta il percorso dell email', async () => {
    const c = await chiediCodice();
    db.erroreUtente = { message: 'Error updating user password', code: 'unexpected_failure' };
    const r = await conferma(c, { password: PASSWORD });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).not.toContain('troppo facile');
    expect(db.preventivo?.stato).toBe('aperto');
  });
});

describe('2/12: quello che ha segnato il venditore, il titolare lo vede e non lo cambia', () => {
  // Nicola, 2/12: «il venditore non deve poter cambiare ciò che scelto il venditore, puo solo vedere» (il titolare);
  // e «se il venditore non ha selezionato i servizi il cliente deve poterli selezionare».
  const nienteCambia = () => {
    expect(db.utente).toEqual([]);
    expect(db.preventivo?.stato).toBe('aperto');
    expect(db.sblocchi).toEqual([]);
    expect(db.avvisi).toEqual([]);
    expect(db.profiliScritti).toEqual([]);
  };

  it('il Business del venditore: un altro abbonamento si ferma già al codice e alla conferma; il Business passa', async () => {
    db.preventivo!.fascia_scelta = 'business';
    const r = await porta('codice', { email: EMAIL.email, abbonamento: 'premium' });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('col nostro venditore');
    expect(db.posta).toEqual([]);
    const c = await chiediCodiceCon({ abbonamento: 'business' });
    const rifiutata = await conferma(c, { abbonamento: 'premium' });
    expect(rifiutata.status).toBe(409);
    expect((await rifiutata.json()).error.message).toContain('L’abbonamento l’hai scelto col nostro venditore');
    nienteCambia();
    const ok = await conferma(c, { abbonamento: 'business' });
    expect(ok.status).toBe(200);
    expect(db.preventivo?.fascia_scelta).toBe('business');
  });

  it('su MyCity sì dal venditore, senza abbonamento: togliere MyCity si ferma; entra gratis e il segno resta sì', async () => {
    db.profilo = { visibile_senza_abbonamento: true, su_mycity: true };
    const r = await porta('codice', { email: EMAIL.email, abbonamento: 'gratis', mycity: false });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('Se stare su MyCity è già deciso');
    const c = await chiediCodiceCon({ abbonamento: 'gratis', mycity: true });
    const rifiutata = await conferma(c, { abbonamento: 'gratis', mycity: false });
    expect(rifiutata.status).toBe(409);
    nienteCambia();
    const ok = await conferma(c, { abbonamento: 'gratis', mycity: true });
    expect(ok.status).toBe(200);
    expect(db.profiliScritti).toContainEqual({ su_mycity: true, visibile_senza_abbonamento: true });
    expect(db.sblocchi).toEqual([]);
  });

  // 3/12/2026 verso le 08:30 — Nicola: «il cliente non può cambiare ciò che aveva selezionato il venditore». Prima qui il
  // titolare aggiungeva il Base e i servizi al «Solo MyCity» del venditore; ora si ferma al codice e alla conferma.
  it('«Solo MyCity» dal venditore: un abbonamento aggiunto dal titolare si ferma al codice e alla conferma', async () => {
    db.profilo = { visibile_senza_abbonamento: true, su_mycity: true };
    const alCodice = await porta('codice', { email: EMAIL.email, abbonamento: 'base', mycity: true });
    expect(alCodice.status).toBe(409);
    expect((await alCodice.json()).error.message).toContain('Col nostro venditore hai scelto MyCity senza abbonamento');
    const c = await chiediCodiceCon({ abbonamento: 'gratis', mycity: true });
    const rifiutata = await conferma(c, { abbonamento: 'base', mycity: true, servizi: ['social'] });
    expect(rifiutata.status).toBe(409);
    expect((await rifiutata.json()).error.message).toContain('Col nostro venditore hai scelto MyCity senza abbonamento');
    nienteCambia();
    expect(db.preventivo?.fascia_scelta ?? null).toBeNull();
    expect(db.sblocchi).toEqual([]);
  });

  it('i servizi del venditore: altri servizi si fermano alla conferma; gli stessi passano', async () => {
    db.preventivo!.fascia_scelta = 'base';
    db.preventivo!.servizi_scelti = ['sito_web'];
    const c = await chiediCodiceCon({ abbonamento: 'base' });
    const rifiutata = await conferma(c, { abbonamento: 'base', servizi: ['sito_web', 'social'] });
    expect(rifiutata.status).toBe(409);
    expect((await rifiutata.json()).error.message).toContain('I servizi li hai scelti col nostro venditore');
    nienteCambia();
    const ok = await conferma(c, { abbonamento: 'base', servizi: ['sito_web'] });
    expect(ok.status).toBe(200);
  });

  it('solo i servizi dal venditore (MyCity no): rimettere MyCity si ferma; confermato, il segno «fuori» si scrive', async () => {
    db.preventivo!.fascia_scelta = 'base';
    db.profilo = { visibile_senza_abbonamento: false, su_mycity: false };
    const c = await chiediCodiceCon({ abbonamento: 'base', mycity: false });
    const rifiutata = await conferma(c, { abbonamento: 'base', mycity: true, servizi: ['sito_web'] });
    expect(rifiutata.status).toBe(409);
    nienteCambia();
    const ok = await conferma(c, { abbonamento: 'base', mycity: false, servizi: ['sito_web'] });
    expect(ok.status).toBe(200);
    expect(db.profiliScritti).toContainEqual({ su_mycity: false, visibile_senza_abbonamento: false });
    expect(db.testiAvvisi.join(' ')).toContain('NON va sul marketplace');
  });

  it('niente segnato dal venditore (modulo 12): il titolare toglie MyCity e tiene l abbonamento; senza abbonamento no', async () => {
    const gratis = await porta('codice', { email: EMAIL.email, abbonamento: 'gratis', mycity: true });
    expect(gratis.status).toBe(409);
    expect((await gratis.json()).error.message).toContain('non prevede l’ingresso gratis');
    const c = await chiediCodiceCon({ abbonamento: 'business', mycity: false });
    const ok = await conferma(c, { abbonamento: 'business', mycity: false, servizi: ['analisi'] });
    expect(ok.status).toBe(200);
    expect(db.profiliScritti).toContainEqual({ su_mycity: false, visibile_senza_abbonamento: false });
  });

  it('niente segnato e il titolare tiene MyCity con un abbonamento: solo il segno, scheda e pagella restano chiuse', async () => {
    const c = await chiediCodiceCon({ abbonamento: 'business', mycity: true });
    const ok = await conferma(c, { abbonamento: 'business', mycity: true, servizi: ['analisi'] });
    expect(ok.status).toBe(200);
    expect(db.profiliScritti).toContainEqual({ su_mycity: true });
    expect(db.profiliScritti.some((v) => v.visibile_senza_abbonamento === true)).toBe(false);
  });

  // Collaudo del 2/12, difetto 1: i doppioni passavano il controllo, e SDG riceveva un servizio solo.
  it('i servizi del venditore: i doppioni non li sostituiscono; lo stesso insieme, in un altro ordine, passa', async () => {
    db.preventivo!.fascia_scelta = 'base';
    db.preventivo!.servizi_scelti = ['sito_web', 'social'];
    const c = await chiediCodiceCon({ abbonamento: 'base' });
    const doppi = await conferma(c, { abbonamento: 'base', servizi: ['social', 'social'] });
    expect(doppi.status).toBe(409);
    expect((await doppi.json()).error.message).toContain('I servizi li hai scelti col nostro venditore');
    nienteCambia();
    const ok = await conferma(c, { abbonamento: 'base', servizi: ['social', 'sito_web', 'social'] });
    expect(ok.status).toBe(200);
  });

  // Difetto 2: senza la 999zm il «no» non si scrive. Il server lo rifiuta invece di mettere il negozio in vetrina.
  it('senza la colonna della 999zm: togliere MyCity si ferma già al codice; tenerlo passa', async () => {
    db.senzaColonnaMyCity = true;
    const r = await porta('codice', { email: EMAIL.email, abbonamento: 'business', mycity: false });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('Per ora MyCity non si può togliere da qui');
    expect(db.posta).toEqual([]);
    const c = await chiediCodiceCon({ abbonamento: 'business', mycity: true });
    const ok = await conferma(c, { abbonamento: 'business', mycity: true, servizi: ['analisi'] });
    expect(ok.status).toBe(200);
  });

  // Difetto 10: una lettura caduta valeva «lo sceglie il titolare».
  it('se il profilo non si legge, una scelta su MyCity non si prende: 503, e niente cambia', async () => {
    const c = await chiediCodiceCon({ abbonamento: 'business', mycity: true });
    db.profiloRotto = true;
    const r = await conferma(c, { abbonamento: 'business', mycity: false, servizi: ['analisi'] });
    expect(r.status).toBe(503);
    expect((await r.json()).error.message).toContain('riprova');
    nienteCambia();
  });

  // Collaudo del 3/12: col profilo non letto il «Solo MyCity» del venditore non si vede, e senza `mycity` nel corpo il
  // controllo di prima non scattava: un abbonamento mandato a mano passava, sbloccato in contanti.
  it('3/12: profilo non letto e nessun abbonamento del venditore: un abbonamento mandato senza mycity aspetta (503)', async () => {
    db.profilo = { visibile_senza_abbonamento: true, su_mycity: true };
    const c = await chiediCodiceCon({ abbonamento: 'gratis', mycity: true });
    db.profiloRotto = true;
    const r = await conferma(c, { abbonamento: 'business', servizi: ['social'] });
    expect(r.status).toBe(503);
    expect((await r.json()).error.message).toContain('riprova');
    nienteCambia();
    expect(db.sblocchi).toEqual([]);
  });

  it('una pagina aperta prima di oggi (niente mycity) su un preventivo vecchio: si accetta e il profilo non si tocca', async () => {
    const c = await chiediCodice();
    const ok = await conferma(c);
    expect(ok.status).toBe(200);
    expect(db.profiliScritti.some((v) => 'su_mycity' in v)).toBe(false);
  });
});

/** Chiede il codice con altre scelte (abbonamento, MyCity) e lo legge dall'email. */
async function chiediCodiceCon(scelte: Record<string, unknown>): Promise<{ codice: string; gettone: string }> {
  const r = await porta('codice', { email: EMAIL.email, ...scelte });
  expect(r.status).toBe(200);
  const corpo = await r.json();
  const html = String(db.posta.at(-1)?.html ?? '');
  const codice = /letter-spacing:8px[^>]*>(\d{6})</.exec(html)?.[1] ?? '';
  db.posta = [];
  return { codice, gettone: corpo.data?.gettone ?? '' };
}
