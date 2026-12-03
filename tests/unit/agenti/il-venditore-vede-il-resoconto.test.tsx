/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { nuovoDb, supabaseFinto, type DbFinto } from '../agenzia/_supabase-finto';

/**
 * IL VENDITORE VEDE IL RESOCONTO DELL'ISCRIZIONE — 3/12/2026.
 *
 * Nicola: «una volta che il cliente si è iscritto tramite il link, il venditore vede il resoconto: inscritto, i
 * servizi selezionati ed il giorno e ora dell'appuntamento». Casi (dato → atteso):
 *  · abbonamento Business, servizi confermati nell'ordine di SDG, visita giovedì 3/12 alle 10 → il server li dà, la
 *    pagina «Adesso tocca a SDG» li mostra in cima, prima dei passi di SDG;
 *  · senza ordine di SDG i servizi si leggono dal preventivo; senza la colonna (999h) `null` = «tutti e quattro»;
 *  · senza abbonamento leggibile (lettura del segno «gratis» caduta) i servizi «non si leggono», mai «tutti e quattro»;
 *  · «Solo MyCity» → gratis, nessun servizio, l'appuntamento sì; la pagina non aspetta un ordine che non nasce;
 *  · nel riquadro dove l'agente ha creato il link, con «Solo MyCity» il resoconto si legge lì e non si cambia pagina;
 *    se dal link il titolare ha scelto un abbonamento, decide il server e si passa a «Adesso tocca a SDG»;
 *  · una conferma «Solo MyCity» che torna «aperto» 3 secondi dopo (conferma fallita a metà) non mostra il resoconto.
 */

const SELLER = '0de1905e-7000-4000-8000-0000000000aa';
const LAVORO = '11111111-2222-4333-8444-555555555555';
const VISITA = '2026-12-03T09:00:00.000Z'; // giovedì 3 dicembre alle 10:00 a Piacenza
const ISCRITTO = '2026-12-01T16:25:00.000Z'; // martedì 1 dicembre alle 17:25

const stato = vi.hoisted(() => ({ db: null as unknown as DbFinto, chi: { email: 'anna@esempio.it', role: 'seller', id: 'u-anna' } }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => supabaseFinto(stato.db) }));
vi.mock('@/lib/agenti/rotta', () => ({
  conAgente: (_f: unknown, gestore: (c: Record<string, unknown>) => unknown) => (req: Request) =>
    gestore({ req, email: stato.chi.email, profile: { role: stato.chi.role }, user: { id: stato.chi.id } }),
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...resto }: { href: string; children: React.ReactNode }) => createElement('a', { href, ...resto }, children) }));

const attivita = (await import('@/app/api/agente/attivita/route')).GET as unknown as (r: Request) => Promise<Response>;
const { default: Resoconto, datiDelResoconto } = await import('@/components/agenti/Resoconto');
const { default: PaginaSdg } = await import('@/app/agente/tocca-a-sdg/page');
const { default: AggiungiAttivita, CONTROLLA_OGNI_MS, RILEGGI_CONFERMA_MS } = await import('@/components/agenti/AggiungiAttivita');

const chiedi = async () => {
  const r = await attivita(new Request(`http://localhost/api/agente/attivita?lavoro=${LAVORO}`));
  return { status: r.status, data: ((await r.json()) as { data: Record<string, unknown> }).data };
};

const preventivo = (extra: Record<string, unknown> = {}) => ({
  seller_id: SELLER, codice: 'a'.repeat(64), stato: 'accettato', fascia_scelta: 'business', creato_il: '2026-12-01T10:00:00Z',
  accettato_il: ISCRITTO, lavoro: LAVORO, agente_email: 'anna@esempio.it', visita_il: VISITA, servizi_scelti: ['foto_video', 'social'], ...extra,
});
const ordine = (extra: Record<string, unknown> = {}) => ({
  id: 'o-1', seller_id: SELLER, fascia: 'business', canone_centesimi: 50000, primo_mese_centesimi: 25000, visita_il: VISITA,
  piano_origine: 'sito', piano_completo_stato: 'da_collegare', piano: { contenuti: [] }, dati_attivita: { tipo: 'bar', servizi: ['social', 'foto_video'] }, ...extra,
});

beforeEach(() => {
  const db = nuovoDb();
  db.tabelle.profiles = [{ id: SELLER, store_name: 'Caffè di Prova', visibile_senza_abbonamento: false }];
  db.tabelle.preventivi_con_codice = [preventivo()];
  db.tabelle.ordini_sdg = [ordine()];
  stato.db = db;
});

describe('il server dà al venditore i dati del resoconto', () => {
  it('abbonamento: servizi confermati, giorno e ora, data dell iscrizione', async () => {
    // Il titolare ha cambiato i servizi nel link e la scrittura sul preventivo è caduta: l'ordine di SDG ha i suoi.
    stato.db.tabelle.preventivi_con_codice = [preventivo({ servizi_scelti: ['sito_web'] })];
    const { status, data } = await chiedi();
    expect(status).toBe(200);
    expect(data).toMatchObject({ stato: 'accettato', fascia: 'business', gratis: false, accettatoIl: ISCRITTO, visitaIl: VISITA });
    // Nell'ordine dell'elenco dei servizi, non in quello in cui sono stati cliccati.
    expect(data.servizi).toEqual(['foto_video', 'social']);
  });

  it('senza ordine di SDG i servizi vengono dal preventivo; senza la colonna della 999h sono «non si sa» e il resto si legge', async () => {
    stato.db.tabelle.ordini_sdg = [];
    stato.db.tabelle.preventivi_con_codice = [preventivo({ servizi_scelti: ['sito_web'] })];
    expect((await chiedi()).data.servizi).toEqual(['sito_web']);
    stato.db.colonneMancanti.preventivi_con_codice = ['servizi_scelti'];
    const { status, data } = await chiedi();
    expect(status).toBe(200);
    expect(data.servizi).toBeNull();
    expect(data.visitaIl).toBe(VISITA);
  });

  it('«Solo MyCity»: gratis, nessun servizio, l appuntamento sì', async () => {
    stato.db.tabelle.profiles[0].visibile_senza_abbonamento = true;
    stato.db.tabelle.preventivi_con_codice = [preventivo({ fascia_scelta: null, servizi_scelti: null })];
    stato.db.tabelle.ordini_sdg = [];
    const { data } = await chiedi();
    expect(data).toMatchObject({ gratis: true, fascia: null, servizi: [], visitaIl: VISITA, passi: [] });
  });

  it('senza il segno «gratis» sul profilo non si dice gratis, anche se la fascia non si legge', async () => {
    stato.db.tabelle.preventivi_con_codice = [preventivo({ fascia_scelta: null })];
    stato.db.tabelle.ordini_sdg = [];
    expect((await chiedi()).data.gratis).toBe(false);
  });
});

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); vi.useRealTimers(); });
async function monta(el: React.ReactElement) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  root = createRoot(radice);
  await act(async () => { root!.render(el); });
  return radice;
}
const righe = (r: HTMLElement) => [...r.querySelectorAll('dl > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]);

describe('il riquadro del resoconto', () => {
  it('quattro righe: iscritto con giorno e ora, abbonamento, servizi, appuntamento', async () => {
    const r = await monta(createElement(Resoconto, { a: { nome: 'Caffè di Prova', fascia: 'business', gratis: false, servizi: ['foto_video', 'social'], accettatoIl: ISCRITTO, visitaIl: VISITA } }));
    expect(r.querySelector('h2')?.textContent).toContain('Iscrizione confermata: Caffè di Prova');
    const t = righe(r);
    expect(t.map((x) => x[0])).toEqual(['Iscritto', 'Abbonamento', 'Servizi scelti', 'Appuntamento']);
    expect(t[0][1]).toBe('Sì, martedì 1 dicembre alle 17:25');
    expect(t[1][1]).toBe('Business');
    expect([...r.querySelectorAll('dd li')].map((x) => x.textContent)).toEqual(['Foto e video', 'Gestione social e Google']);
    expect(t[3][1]).toContain('giovedì 3 dicembre alle 10:00');
    expect(t[3][1]).toContain('team creativo di SDG');
    // Niente dati del titolare: il riquadro non ha email né telefoni.
    expect(r.textContent).not.toMatch(/@|\+39/);
  });

  it('«Solo MyCity»: gratis, nessun servizio, chi passa è MyCity; senza giorno «da fissare»; senza scelta «tutti e quattro»', async () => {
    const r = await monta(createElement(Resoconto, { a: { nome: 'Ora del Gusto', fascia: null, gratis: true, servizi: [], accettatoIl: ISCRITTO, visitaIl: VISITA } }));
    const t = righe(r);
    expect(t[1][1]).toBe('Solo MyCity, gratis');
    expect(t[2][1]).toContain('Nessuno');
    expect(t[3][1]).toContain('giovedì 3 dicembre alle 10:00');
    expect(t[3][1]).toContain('Una persona di MyCity');
    act(() => root?.unmount());
    const r2 = await monta(createElement(Resoconto, { a: { nome: 'Forno', fascia: 'base', gratis: false, servizi: null, accettatoIl: null, visitaIl: null } }));
    const t2 = righe(r2);
    expect(t2[0][1]).toBe('Sì');
    expect(r2.querySelectorAll('dd li')).toHaveLength(4);
    expect(t2[2][1]).toContain('valgono tutti e quattro');
    expect(t2[3][1]).toContain('Da fissare');
    act(() => root?.unmount());
    // Abbonamento che non si legge (segno «gratis» non letto): i servizi non si inventano.
    const r3 = await monta(createElement(Resoconto, { a: { nome: 'Forno', fascia: null, gratis: false, servizi: null, accettatoIl: ISCRITTO, visitaIl: VISITA } }));
    const t3 = righe(r3);
    expect(t3[1][1]).toContain('non si legge');
    expect(t3[2][1]).toContain('non si leggono');
    expect(r3.querySelectorAll('dd li')).toHaveLength(0);
  });

  it('i dati storti dal server non rompono niente', () => {
    expect(datiDelResoconto(null)).toBeNull();
    expect(datiDelResoconto({ stato: 'accettato' })).toBeNull();
    expect(datiDelResoconto({ nome: 'X', fascia: 'oro', servizi: ['foto_video', 'cassa'], visitaIl: 'ieri', gratis: 'sì' })).toEqual({ nome: 'X', fascia: null, gratis: false, servizi: ['foto_video'], accettatoIl: null, visitaIl: null });
  });
});

describe('lo stile del resoconto non tocca il resto della pagina (collaudo del 3/12)', () => {
  it('tocca-a-sdg.module.css non ruba classi a scheda.module.css: le note della pagina restano note', async () => {
    // Si prova il foglio compilato, non la ricetta: le pagine scelgono prima le classi di tocca-a-sdg.module.css,
    // quindi un `.nota` scritto lì (anche dentro un selettore come `.riga dd .nota`) spegne tutte le note della pagina.
    const { transform } = await import('lightningcss');
    const { readFileSync } = await import('node:fs');
    const classi = (f: string) => Object.keys(transform({ filename: f, code: readFileSync(f), cssModules: true }).exports ?? {});
    const sg = classi('components/agenti/tocca-a-sdg.module.css');
    const st = classi('components/agenti/scheda.module.css');
    expect(sg).toEqual(expect.arrayContaining(['resoconto', 'righe', 'riga', 'spiega']));
    // Le due in comune c'erano già prima del resoconto, e sono volute (riquadri e passi di questa pagina).
    expect(sg.filter((x) => st.includes(x)).sort()).toEqual(['passi', 'riquadro']);
  });
});

describe('dove lo vede il venditore', () => {
  const base = { stato: 'accettato', nome: 'Caffè di Prova', fascia: 'business', accettatoIl: ISCRITTO, visitaIl: VISITA, visita: 'Visita: giovedì 3 dicembre alle 10:00', link: null };

  it('«Adesso tocca a SDG» lo ha in cima, prima dei passi', async () => {
    window.history.replaceState(null, '', `/agente/tocca-a-sdg?lavoro=${LAVORO}`);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { ...base, gratis: false, servizi: ['sito_web'], ordine: { pianoOrigine: 'sito', pianoStato: 'in_corso', contenuti: 12, periodo: null }, passi: [{ titolo: 'La visita del team creativo', testo: 'x' }] } }), { status: 200 })));
    const r = await monta(createElement(PaginaSdg));
    await act(async () => {});
    expect(r.querySelector('h1')?.textContent).toBe('Adesso tocca a SDG');
    const testo = r.textContent ?? '';
    expect(testo).toContain('Iscrizione confermata: Caffè di Prova');
    expect(testo).toContain('Gestione sito web');
    expect(testo.indexOf('Iscrizione confermata')).toBeLessThan(testo.indexOf('La visita del team creativo'));
  });

  it('con «Solo MyCity» niente attesa dell ordine di SDG e niente passi: il resoconto e basta', async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', `/agente/tocca-a-sdg?lavoro=${LAVORO}`);
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { ...base, fascia: null, gratis: true, servizi: [], ordine: null, passi: [] } }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const r = await monta(createElement(PaginaSdg));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(r.textContent).not.toContain('aspetto che l’ordine arrivi');
    expect(r.querySelector('h1')?.textContent).toBe('Iscrizione su MyCity');
    expect(r.textContent).toContain('Solo MyCity, gratis');
    expect(r.textContent).toContain('A SDG non tocca niente');
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('prima della conferma il testo dice cosa arriverà: col gratis niente abbonamento né servizi', async () => {
    window.history.replaceState(null, '', `/agente/tocca-a-sdg?lavoro=${LAVORO}`);
    const aperto = { ...base, stato: 'aperto', accettatoIl: null, visitaIl: null, servizi: null, ordine: null, passi: [], link: 'https://www.mycity-marketplace.com/preventivo/abc' };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { ...aperto, gratis: true } }), { status: 200 })));
    const r = await monta(createElement(PaginaSdg));
    await act(async () => {});
    expect(r.textContent).toContain('non ha ancora confermato');
    expect(r.textContent).toContain('il giorno dell’appuntamento');
    expect(r.textContent).not.toContain('servizi scelti');
    expect(r.textContent).not.toContain('Iscrizione confermata');
    act(() => root?.unmount());
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { ...aperto, gratis: false } }), { status: 200 })));
    const r2 = await monta(createElement(PaginaSdg));
    await act(async () => {});
    expect(r2.textContent).toContain('i servizi scelti');
    expect(r2.textContent).toContain('tutto quello che fa SDG');
  });

  async function dopoIlSi(scelta: 'gratis' | 'business', ...risposte: Record<string, unknown>[]) {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/agente/aggiungi'
      ? new Response(JSON.stringify({ ok: true, data: { nuova: true, link: 'https://www.mycity-marketplace.com/preventivo/abc', avvisato: true, sbloccata: scelta !== 'gratis', segnato: true } }), { status: 201 })
      : new Response(JSON.stringify({ ok: true, data: risposte.length > 1 ? risposte.shift() : risposte[0] }), { status: 200 })));
    const andato: string[] = [];
    const r = await monta(createElement(AggiungiAttivita, { lavoro: LAVORO, nome: 'Caffè di Prova', vai: (u: string) => { andato.push(u); } }));
    const bottone = (t: string) => [...r.querySelectorAll('button')].find((b) => b.textContent === t) as HTMLButtonElement;
    await act(async () => { bottone('Aggiungi attività').click(); });
    // 3/12 — Dalla mycity#410 le domande sono separate: prima «Lo mettiamo su MyCity?» (sì), poi l'abbonamento
    // («Solo MyCity» = nessuno). Prima era un solo gruppo con «gratis» accanto ai tre abbonamenti.
    await act(async () => { (r.querySelector('input[type="radio"][value="si"]') as HTMLInputElement).click(); });
    await act(async () => { (r.querySelector(`input[type="radio"][value="${scelta === 'gratis' ? 'nessuno' : scelta}"]`) as HTMLInputElement).click(); });
    if (scelta !== 'gratis') await act(async () => { (r.querySelector('input[type="checkbox"][value="sito_web"]') as HTMLInputElement).click(); });
    await act(async () => { bottone('Sì, aggiungi').click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(CONTROLLA_OGNI_MS); });
    await act(async () => { await vi.advanceTimersByTimeAsync(RILEGGI_CONFERMA_MS); });
    return { r, andato };
  }

  it('nel riquadro del link, con «Solo MyCity», il resoconto si legge lì e la pagina non cambia', async () => {
    const { r, andato } = await dopoIlSi('gratis', { ...base, fascia: null, gratis: true, servizi: [], ordine: null, passi: [] });
    expect(andato).toEqual([]);
    expect(r.textContent).toContain('Il titolare è entrato');
    expect(r.textContent).toContain('Iscrizione confermata: Caffè di Prova');
    expect(r.textContent).toContain('giovedì 3 dicembre alle 10:00');
  });

  it('una risposta senza il campo «gratis» (sito vecchio) segue la scelta dell agente: con «Solo MyCity» non cambia pagina', async () => {
    const { r, andato } = await dopoIlSi('gratis', { ...base, fascia: null, servizi: [], ordine: null, passi: [] });
    expect(andato).toEqual([]);
    expect(r.textContent).toContain('Il titolare è entrato');
  });

  it('«Solo MyCity» confermato e poi riaperto (conferma fallita a metà): niente resoconto, si continua a controllare', async () => {
    const gratisOk = { ...base, fascia: null, gratis: true, servizi: [], ordine: null, passi: [] };
    const { r, andato } = await dopoIlSi('gratis', gratisOk, { ...gratisOk, stato: 'aperto', accettatoIl: null, visitaIl: null });
    expect(andato).toEqual([]);
    expect(r.textContent).not.toContain('Iscrizione confermata');
    expect(r.textContent).not.toContain('Il titolare è entrato');
    expect(r.textContent).toContain('Controllo da solo, ogni 10 secondi');
  });

  it('l agente aveva scelto «Solo MyCity» ma dal link il titolare ha preso un abbonamento: decide il server', async () => {
    const { r, andato } = await dopoIlSi('gratis', { ...base, gratis: false, servizi: ['social'], ordine: null, passi: [] });
    expect(andato).toEqual([`/agente/tocca-a-sdg?lavoro=${LAVORO}`]);
    expect(r.textContent).toContain('Il titolare ha confermato');
    expect(r.textContent).toContain('Gestione social e Google');
  });
});
