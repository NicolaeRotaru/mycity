import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 29/11/2026 — Nicola: «deve essere indirizzo nome.vercel.app per ogni cliente».
 * Il sito pronto prende un indirizzo tutto suo (raquel-cafe.vercel.app), aggiunto al progetto del marketplace su
 * Vercel e scritto in ordini_sdg.sito_dominio; il portiere mostra a quell'indirizzo solo il sito del cliente.
 * Queste prove diventano rosse se: un indirizzo del marketplace viene preso per quello di un cliente (o il contrario),
 * l'indirizzo di un cliente apre il resto del marketplace, la palestra o le anteprime rubano i nomi, un nome occupato
 * ferma il giro invece di passare al prossimo, una chiave sbagliata fa provare tutti i nomi, il sito sul suo
 * indirizzo resta nascosto a Google o ha i link all'indirizzo provvisorio.
 */

const SELLER = 'ffb27af9-ad17-42a5-8215-a7ad3dfe0224';

const { eUnHostDiUnSitoCliente, percorsoDelSitoSulSuoIndirizzo, candidatiDelDominio } = await import('@/lib/agenzia/sito-finito/dominio');

describe('quale indirizzo è di un cliente', () => {
  it('nome.vercel.app è di un cliente, anche scritto in maiuscolo o con la porta', () => {
    for (const h of ['raquel-cafe.vercel.app', 'RAQUEL-CAFE.vercel.app', 'raquel-cafe.vercel.app:443', 'sito-ffb27af9.vercel.app']) expect(eUnHostDiUnSitoCliente(h), h).toBe(true);
  });
  it('gli indirizzi del marketplace, delle anteprime e della palestra no', () => {
    for (const h of [
      'mycity-phi.vercel.app', 'mycity-palestra.vercel.app', 'mycity.vercel.app',
      'mycity-k3j2h1-nicolaerotarus-projects.vercel.app', 'mycity-git-main-nicolaerotarus-projects.vercel.app',
      // Nono collaudo (A-3): un altro progetto della stessa squadra su Vercel resta nostro anche senza «mycity» davanti.
      'pannello-git-main-nicolaerotarus-projects.vercel.app',
      'www.mycity-marketplace.com', 'mycity-marketplace.com', 'localhost:3000', 'localhost',
      'a.b.vercel.app', 'vercel.app', '.vercel.app', 'raquel-cafe.vercel.app.evil.com', '-x.vercel.app', '', null, undefined,
    ]) expect(eUnHostDiUnSitoCliente(h as string), String(h)).toBe(false);
  });
  it('sull’indirizzo del cliente passano la home e le pagine di un pezzo solo', () => {
    expect(percorsoDelSitoSulSuoIndirizzo('/')).toBe('/');
    expect(percorsoDelSitoSulSuoIndirizzo('/il-locale')).toBe('/il-locale');
    expect(percorsoDelSitoSulSuoIndirizzo('/Contatti/')).toBe('/contatti');
    for (const p of ['/store/abc', '/sito/raquel-cafe-ffb27af9', '/admin/x', '/%2e%2e', '/a_b', '//x']) expect(percorsoDelSitoSulSuoIndirizzo(p), p).toBeNull();
  });
});

describe('i nomi da provare', () => {
  it('prima il nome, poi «-piacenza», poi le 8 cifre', () => {
    expect(candidatiDelDominio(SELLER, 'Raquel 💗 Cafè')).toEqual(['raquel-cafe.vercel.app', 'raquel-cafe-piacenza.vercel.app', 'raquel-cafe-ffb27af9.vercel.app']);
  });
  it('un nome che comincia con «mycity» non si dà mai a un cliente', () => {
    const c = candidatiDelDominio(SELLER, 'MyCity Bar');
    expect(c.length).toBeGreaterThan(0);
    for (const d of c) expect(eUnHostDiUnSitoCliente(d), d).toBe(true);
    expect(c.some((d) => d.startsWith('mycity'))).toBe(false);
  });
  it('senza nome resta quello con le cifre; un id storto non dà nomi; un nome lungo sta nei 63 caratteri', () => {
    expect(candidatiDelDominio(SELLER, '')).toEqual(['sito-ffb27af9.vercel.app']);
    expect(candidatiDelDominio('non-un-id', 'Raquel')).toEqual([]);
    for (const d of candidatiDelDominio(SELLER, 'Antica Trattoria del Borgo Vecchio di San Giuseppe e Santa Maria')) {
      expect(d.replace('.vercel.app', '').length).toBeLessThanOrEqual(63);
      expect(eUnHostDiUnSitoCliente(d)).toBe(true);
    }
  });
});

// ———————————————————————————————— Vercel e il database, finti

const { configurazioneVercel, aggiungiAlProgetto, assegnaGliIndirizziMancanti, PROGETTO_MYCITY } = await import('@/lib/agenzia/sito-finito/indirizzo-vercel');

const ACCESA = { SITI_VERCEL_TOKEN: 'chiave-finta', VERCEL_ENV: 'production', VERCEL_PROJECT_ID: PROGETTO_MYCITY };
const conf = configurazioneVercel(ACCESA);

describe('quando il lavoro è acceso', () => {
  it('solo con la chiave, in produzione, sul progetto del marketplace', () => {
    expect('token' in conf).toBe(true);
    expect(configurazioneVercel({ ...ACCESA, SITI_VERCEL_TOKEN: '  ' })).toEqual({ spento: expect.stringContaining('SITI_VERCEL_TOKEN') });
    expect(configurazioneVercel({ ...ACCESA, VERCEL_ENV: 'preview' })).toHaveProperty('spento');
    // La palestra è un altro progetto: non deve prendere i nomi ai clienti veri.
    expect(configurazioneVercel({ ...ACCESA, VERCEL_PROJECT_ID: 'prj_palestra' })).toHaveProperty('spento');
  });
});

type Chiamata = { metodo: string; url: string; corpo: unknown };
/** Vercel finto: `risposte` dice lo stato per «METODO percorso-che-contiene». */
function fintoVercel(risposte: (metodo: string, url: string) => number) {
  const chiamate: Chiamata[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const metodo = init.method ?? 'GET';
    chiamate.push({ metodo, url, corpo: init.body ? JSON.parse(String(init.body)) : undefined });
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer chiave-finta');
    return new Response('{}', { status: risposte(metodo, url) });
  }) as unknown as typeof fetch;
  return { f, chiamate };
}

describe('aggiungere l’indirizzo al progetto', () => {
  if (!('token' in conf)) throw new Error('configurazione spenta');
  it('200 → ok, sul progetto e sulla squadra giusti', async () => {
    const v = fintoVercel(() => 200);
    expect(await aggiungiAlProgetto(conf, 'raquel-cafe.vercel.app', v.f)).toBe('ok');
    expect(v.chiamate[0].url).toContain(`/v10/projects/${PROGETTO_MYCITY}/domains?teamId=team_`);
    expect(v.chiamate[0].corpo).toEqual({ name: 'raquel-cafe.vercel.app' });
  });
  it('409 e il nome è già del progetto (un giro caduto a metà) → ok; di un altro → occupato', async () => {
    expect(await aggiungiAlProgetto(conf, 'x.vercel.app', fintoVercel((m) => (m === 'POST' ? 409 : 200)).f)).toBe('ok');
    expect(await aggiungiAlProgetto(conf, 'x.vercel.app', fintoVercel((m) => (m === 'POST' ? 409 : 404)).f)).toBe('occupato');
  });
  it('403 col progetto che si apre → il nome è di altri; col progetto che non si apre → la chiave', async () => {
    expect(await aggiungiAlProgetto(conf, 'x.vercel.app', fintoVercel((m) => (m === 'POST' ? 403 : 200)).f)).toBe('occupato');
    expect(await aggiungiAlProgetto(conf, 'x.vercel.app', fintoVercel(() => 403).f)).toBe('chiave');
  });
  it('Vercel giù o rete che cade → riprova', async () => {
    expect(await aggiungiAlProgetto(conf, 'x.vercel.app', fintoVercel(() => 503).f)).toBe('riprova');
    const cade = (async () => { throw new Error('rete'); }) as unknown as typeof fetch;
    expect(await aggiungiAlProgetto(conf, 'x.vercel.app', cade)).toBe('riprova');
  });
});

type Riga = Record<string, unknown>;
/** Un database finto con ordini_sdg e profiles, che capisce i filtri usati dal giro. */
function fintoDatabase(ordini: Riga[], profili: Riga[], { erroreLettura }: { erroreLettura?: string } = {}) {
  const scritture: { id: unknown; sito_dominio: unknown }[] = [];
  const from = (tabella: string) => {
    let righe = tabella === 'ordini_sdg' ? ordini : profili;
    let cambio: Riga | null = null;
    const q: Record<string, unknown> = {};
    const filtra = (fn: (r: Riga) => boolean) => { righe = righe.filter(fn); return q; };
    q.select = () => q;
    q.order = () => q;
    q.limit = () => q;
    q.eq = (c: string, v: unknown) => filtra((r) => r[c] === v);
    q.neq = (c: string, v: unknown) => filtra((r) => r[c] !== v);
    q.is = (c: string, v: unknown) => filtra((r) => (r[c] ?? null) === v);
    q.in = (c: string, v: unknown[]) => filtra((r) => v.includes(r[c]));
    q.update = (c: Riga) => { cambio = c; return q; };
    q.then = (ok: (r: unknown) => unknown) => {
      if (erroreLettura && tabella === 'ordini_sdg' && !cambio) return Promise.resolve({ data: null, error: { message: erroreLettura } }).then(ok);
      if (cambio) {
        for (const r of righe) { Object.assign(r, cambio); scritture.push({ id: r.id, sito_dominio: cambio.sito_dominio }); }
      }
      return Promise.resolve({ data: righe.map((r) => ({ ...r })), error: null }).then(ok);
    };
    return q;
  };
  return { admin: { from } as never, scritture, ordini };
}
const ordineProto = (piu: Riga = {}): Riga => ({ id: 'o1', seller_id: SELLER, nome_attivita: 'Raquel 💗 Cafè', dati_attivita: { servizi: ['sito_web'] }, sito_stato: 'pronto', sito_dominio: null, ...piu });

describe('il giro degli indirizzi', () => {
  if (!('token' in conf)) throw new Error('configurazione spenta');
  it('nome comune già di altri → passa al prossimo e scrive quello preso', async () => {
    const db = fintoDatabase([ordineProto()], [{ id: SELLER, approval_status: 'approved' }]);
    const v = fintoVercel((m, url) => (m === 'POST' && url && v.chiamate.at(-1)?.corpo && (v.chiamate.at(-1)!.corpo as { name: string }).name === 'raquel-cafe.vercel.app' ? 409 : m === 'GET' ? 404 : 200));
    const g = await assegnaGliIndirizziMancanti(db.admin, { conf, f: v.f });
    expect(g.assegnati).toEqual([{ ordine: 'o1', dominio: 'raquel-cafe-piacenza.vercel.app' }]);
    expect(db.scritture).toEqual([{ id: 'o1', sito_dominio: 'raquel-cafe-piacenza.vercel.app' }]);
  });
  it('la chiave rifiutata ferma il giro al primo nome, senza scrivere niente', async () => {
    const db = fintoDatabase([ordineProto(), ordineProto({ id: 'o2', seller_id: 'aaaaaaaa-ad17-42a5-8215-a7ad3dfe0224', nome_attivita: 'Bar Due' })], [{ id: SELLER, approval_status: 'approved' }, { id: 'aaaaaaaa-ad17-42a5-8215-a7ad3dfe0224', approval_status: 'approved' }]);
    const v = fintoVercel(() => 401);
    const g = await assegnaGliIndirizziMancanti(db.admin, { conf, f: v.f });
    expect(g.chiaveRifiutata).toBe(true);
    expect(db.scritture).toEqual([]);
    expect(v.chiamate.filter((c) => c.metodo === 'POST')).toHaveLength(1);
  });
  it('salta il negozio sospeso, quello senza «Gestione sito web» e quello che ha già l’indirizzo', async () => {
    const db = fintoDatabase(
      [ordineProto(), ordineProto({ id: 'o2', dati_attivita: { servizi: ['social'] } }), ordineProto({ id: 'o3', sito_dominio: 'gia.vercel.app' })],
      [{ id: SELLER, approval_status: 'suspended' }],
    );
    const v = fintoVercel(() => 200);
    const g = await assegnaGliIndirizziMancanti(db.admin, { conf, f: v.f });
    expect(g.assegnati).toEqual([]);
    expect(v.chiamate).toHaveLength(0);
  });
  it('29/11: un’attività di prova («PROVA - Raquel Cafè») non prende l’indirizzo pubblico', async () => {
    const v = fintoVercel(() => 200);
    const perNegozio = fintoDatabase([ordineProto()], [{ id: SELLER, approval_status: 'approved', store_name: 'PROVA - Raquel Cafè' }]);
    expect((await assegnaGliIndirizziMancanti(perNegozio.admin, { conf, f: v.f })).assegnati).toEqual([]);
    const perOrdine = fintoDatabase([ordineProto({ nome_attivita: 'PROVA SDG - attività finta' })], [{ id: SELLER, approval_status: 'approved', store_name: 'Bar' }]);
    expect((await assegnaGliIndirizziMancanti(perOrdine.admin, { conf, f: v.f })).assegnati).toEqual([]);
    expect(v.chiamate).toHaveLength(0);
    // «Provasco» o «La Prova» non sono prove: prendono l'indirizzo.
    const vero = fintoDatabase([ordineProto({ nome_attivita: 'Provasco Pizzeria' })], [{ id: SELLER, approval_status: 'approved', store_name: 'Provasco Pizzeria' }]);
    expect((await assegnaGliIndirizziMancanti(vero.admin, { conf, f: fintoVercel(() => 200).f })).assegnati).toEqual([{ ordine: 'o1', dominio: 'provasco-pizzeria.vercel.app' }]);
  });
  it('un nome già scritto su un altro ordine non si chiede nemmeno a Vercel', async () => {
    const db = fintoDatabase([ordineProto(), ordineProto({ id: 'o9', seller_id: 'bbbbbbbb-ad17-42a5-8215-a7ad3dfe0224', sito_stato: 'pronto', sito_dominio: 'raquel-cafe.vercel.app' })], [{ id: SELLER, approval_status: 'approved' }]);
    const v = fintoVercel(() => 200);
    const g = await assegnaGliIndirizziMancanti(db.admin, { conf, f: v.f });
    expect(g.assegnati).toEqual([{ ordine: 'o1', dominio: 'raquel-cafe-piacenza.vercel.app' }]);
    expect(v.chiamate.map((c) => (c.corpo as { name?: string } | undefined)?.name)).not.toContain('raquel-cafe.vercel.app');
  });
  it('senza chiave non chiama nessuno; senza la migrazione 999zh lo dice', async () => {
    const v = fintoVercel(() => 200);
    expect((await assegnaGliIndirizziMancanti(fintoDatabase([ordineProto()], []).admin, { conf: configurazioneVercel({}), f: v.f })).spento).toContain('SITI_VERCEL_TOKEN');
    expect(v.chiamate).toHaveLength(0);
    const senza = fintoDatabase([], [], { erroreLettura: 'column ordini_sdg.sito_dominio does not exist' });
    expect((await assegnaGliIndirizziMancanti(senza.admin, { conf, f: v.f })).spento).toBe('manca la migrazione 999zh');
  });
  it('collaudo 29/11: un errore su un’altra colonna non si spaccia per «manca la 999zh»', async () => {
    const altro = fintoDatabase([], [], { erroreLettura: 'column ordini_sdg.creato_il does not exist' });
    expect((await assegnaGliIndirizziMancanti(altro.admin, { conf, f: fintoVercel(() => 200).f })).spento).toBe('column ordini_sdg.creato_il does not exist');
  });
  it('collaudo 29/11: con Vercel appeso il giro sta nel suo tempo, anche dentro lo stesso nome', async () => {
    const appeso = ((_u: string, init: RequestInit) => new Promise((_ok, ko) => init.signal?.addEventListener('abort', () => ko(new Error('scaduto'))))) as unknown as typeof fetch;
    const db = fintoDatabase([ordineProto()], [{ id: SELLER, approval_status: 'approved' }]);
    const t0 = Date.now();
    const g = await assegnaGliIndirizziMancanti(db.admin, { conf, f: appeso, entroMs: 1_500 });
    expect(Date.now() - t0).toBeLessThan(2_500);
    expect(g.assegnati).toEqual([]);
    expect(g.daRiprovare).toBe(1);
  });
});

// ———————————————————————————————— il sito al suo indirizzo

const PAGINE = [
  { titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Benvenuti', testo: 'Un bar rosa nel cuore di Piacenza, in Piazza Duomo.', stato: 'da_confermare' as const }] },
  { titolo: 'Il locale', percorso: '/chi-siamo', sezioni: [{ titolo: 'Il nostro locale', testo: 'Una caffetteria rosa, accogliente e ben tenuta.', stato: 'da_confermare' as const }] },
  { titolo: 'Contatti', percorso: '/dove-siamo', sezioni: [{ titolo: 'Come raggiungerci', testo: 'Siamo in Piazza Duomo, 23, a Piacenza.', stato: 'da_confermare' as const }] },
];
const sito = { ordini: [] as Riga[], profilo: null as Riga | null, filtri: [] as string[], rigaTitolare: null as Riga | null, dominio: null as string | null };
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (t: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'gte', 'lte', 'limit']) q[m] = (...a: unknown[]) => { sito.filtri.push(`${t}.${m}(${a.join(',')})`); return q; };
      q.maybeSingle = async () => {
        if (t === 'profiles') return { data: sito.profilo, error: null };
        // La pagina del titolare: prima la riga dell'ordine, poi (in una lettura a parte) il suo indirizzo.
        const chiesto = sito.filtri.filter((f) => f.startsWith('ordini_sdg.select(')).at(-1) ?? '';
        return { data: chiesto.includes('sito_dominio') ? { sito_dominio: sito.dominio } : sito.rigaTitolare, error: null };
      };
      q.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: t === 'ordini_sdg' ? sito.ordini : null, error: null }).then(ok);
      return q;
    },
  }),
}));
const ordineDelSito = (piu: Riga = {}): Riga => ({ seller_id: SELLER, nome_attivita: 'Raquel 💗 Cafè', fascia: 'business', dati_attivita: { servizi: ['sito_web'], citta: 'Piacenza' }, sito: { fascia: 'business', sottotitolo: 'Caffetteria rosa', pagine: PAGINE }, piano: null, piano_origine: null, ...piu });
const profiloDelSito = (piu: Riga = {}): Riga => ({ id: SELLER, store_phone: null, store_address: 'Piazza Duomo, 23, 29121 Piacenza PC', store_logo: null, store_media: [], store_hours: null, store_customization: {}, is_approved: true, approval_status: 'approved', created_at: '2026-11-28T09:19:08Z', ...piu });

const { GET } = await import('@/app/sito-del-dominio/[[...pagina]]/route');
const chiedi = (host: string, pagina?: string[]) =>
  GET(new Request(`https://${host}/sito-del-dominio${pagina ? `/${pagina.join('/')}` : ''}`, { headers: { host } }), { params: Promise.resolve({ pagina }) });

describe('il sito al suo indirizzo', () => {
  beforeEach(() => { sito.ordini = [ordineDelSito()]; sito.profilo = profiloDelSito(); sito.filtri = []; vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://www.mycity-marketplace.com'); });
  it('raquel-cafe.vercel.app: 200, si trova dall’indirizzo, Google lo può mostrare, i link partono dalla radice', async () => {
    const r = await chiedi('raquel-cafe.vercel.app');
    expect(r.status).toBe(200);
    expect(r.headers.get('x-robots-tag')).toBeNull();
    const html = await r.text();
    expect(html).not.toContain('content="noindex"');
    expect(html).not.toContain('/sito/raquel-cafe-ffb27af9');
    expect(html).toContain('href="/il-locale"');
    expect(html).toContain('class="marchio" href="/"');
    // La vetrina è sul marketplace, non sull'indirizzo del cliente (lì il portiere la chiuderebbe).
    expect(html).toContain(`https://www.mycity-marketplace.com/store/${SELLER}`);
    expect(sito.filtri).toContain('ordini_sdg.eq(sito_dominio,raquel-cafe.vercel.app)');
    expect(sito.filtri).toContain('ordini_sdg.eq(sito_stato,pronto)');
  });
  it('le pagine vecchie portano a quelle nuove sullo stesso indirizzo; sul Base ai contatti della home', async () => {
    const r = await chiedi('raquel-cafe.vercel.app', ['chi-siamo']);
    expect(r.status).toBe(308);
    expect(r.headers.get('location')).toBe('https://raquel-cafe.vercel.app/il-locale');
    sito.ordini = [ordineDelSito({ fascia: 'base', sito: { fascia: 'base', sottotitolo: 'Caffetteria rosa', pagine: [PAGINE[0]] } })];
    expect((await chiedi('raquel-cafe.vercel.app', ['dove-siamo'])).headers.get('location')).toBe('https://raquel-cafe.vercel.app/#contatti');
    expect((await chiedi('raquel-cafe.vercel.app', ['chi-siamo'])).headers.get('location')).toBe('https://raquel-cafe.vercel.app/');
  });
  it('chiesta dal dominio del marketplace o da un indirizzo senza sito: non c’è', async () => {
    expect((await chiedi('www.mycity-marketplace.com')).status).toBe(404);
    expect((await chiedi('mycity-phi.vercel.app')).status).toBe(404);
    sito.ordini = [];
    expect((await chiedi('raquel-cafe.vercel.app')).status).toBe(404);
  });
  it('negozio sospeso → non c’è anche sul suo indirizzo', async () => {
    sito.profilo = profiloDelSito({ approval_status: 'suspended' });
    expect((await chiedi('raquel-cafe.vercel.app')).status).toBe(404);
  });
});

// ———————————————————————————————— il portiere

const { NextRequest } = await import('next/server');
const { portaDelSitoCliente } = await import('@/lib/agenzia/sito-finito/portiere');
const richiesta = (url: string) => new NextRequest(new URL(url), { headers: { host: new URL(url).host } });

describe('il portiere sull’indirizzo del cliente', () => {
  it('home e pagine vanno alla rotta del sito; i caratteri passano; il resto del marketplace non c’è', async () => {
    expect(portaDelSitoCliente(richiesta('https://raquel-cafe.vercel.app/')).headers.get('x-middleware-rewrite')).toBe('https://raquel-cafe.vercel.app/sito-del-dominio');
    expect(portaDelSitoCliente(richiesta('https://raquel-cafe.vercel.app/il-locale')).headers.get('x-middleware-rewrite')).toBe('https://raquel-cafe.vercel.app/sito-del-dominio/il-locale');
    expect(portaDelSitoCliente(richiesta('https://raquel-cafe.vercel.app/siti/caratteri/inter-latin-wght-normal.woff2')).headers.get('x-middleware-next')).toBe('1');
    for (const p of ['/store/abc', '/login/x', '/sito/raquel-cafe-ffb27af9', '/seller/servizi/sito']) {
      const r = portaDelSitoCliente(richiesta(`https://raquel-cafe.vercel.app${p}`));
      expect(r.status, p).toBe(404);
      expect(r.headers.get('x-middleware-rewrite'), p).toBeNull();
    }
  });
});

// ———————————————————————————————— collaudo 29/11: i buchi che le prove non vedevano

const { paginaDelSito } = await import('@/lib/agenzia/sito-finito/costruisci');
const { lavoroDallOrdine } = await import('@/lib/agenzia/lavoro-dell-ordine');

describe('collaudo 29/11: quello che le prove non vedevano', () => {
  const datiPagina = (piu: Record<string, unknown> = {}) => ({
    nome: 'Raquel Cafè', sottotitolo: 'Caffetteria rosa', fascia: 'business' as const, contenuto: null, citta: 'Piacenza', indirizzo: 'Piazza Duomo, 23',
    telefono: null, orari: null, social: [], logo: null, foto: [], colore: null, vetrina: null, nascita: '2026-11-28', pagine: PAGINE, eventi: [], base: '', ...piu,
  });
  it('sul suo indirizzo nessun link è vuoto e la home è «/»', () => {
    for (const percorso of ['/', '/il-locale', '/contatti']) {
      const html = paginaDelSito(datiPagina({ indicizza: true }), percorso);
      if (!html) continue;
      expect(html, percorso).not.toContain('href=""');
      expect(html, percorso).toContain('class="marchio" href="/"');
      // Le ancore della pagina (#contenuto, #contatti) vanno bene solo se l'elemento c'è.
      for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html, `${percorso} #${id}`).toContain(`id="${id}"`);
    }
  });
  it('l’indirizzo provvisorio porta il «noindex» anche nella pagina, non solo nell’intestazione', () => {
    expect(paginaDelSito(datiPagina({ base: '/sito/raquel-cafe-ffb27af9' }), '/')).toContain('<meta name="robots" content="noindex">');
    expect(paginaDelSito(datiPagina({ indicizza: true }), '/')).not.toContain('content="noindex"');
  });
  it('il titolare vede e manda l’indirizzo tutto suo, quando c’è; altrimenti il provvisorio', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://www.mycity-marketplace.com');
    sito.rigaTitolare = { seller_id: SELLER, nome_attivita: 'Raquel 💗 Cafè', fascia: 'business', dati_attivita: { servizi: ['sito_web'] }, piano: null, piano_completo_stato: 'pronto', sito: { pagine: PAGINE, note: [] }, sito_stato: 'pronto', analisi: null, analisi_stato: 'da_collegare' };
    sito.dominio = 'raquel-cafe.vercel.app';
    expect((await lavoroDallOrdine(SELLER))?.sito.indirizzo).toBe('https://raquel-cafe.vercel.app');
    sito.dominio = null;
    expect((await lavoroDallOrdine(SELLER))?.sito.indirizzo).toBe('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9');
    // Un valore che non è l'indirizzo di un cliente non si mostra mai.
    sito.dominio = 'mycity-phi.vercel.app';
    expect((await lavoroDallOrdine(SELLER))?.sito.indirizzo).toBe('https://www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9');
  });
});
