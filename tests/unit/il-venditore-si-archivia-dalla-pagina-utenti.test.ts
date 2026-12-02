/**
 * @vitest-environment jsdom
 */
/**
 * IL VENDITORE SI ARCHIVIA, NON SI CANCELLA — la pagina Admin → Utenti (29/11/2026).
 *
 * Nicola, 29/11: un'attività che non diventa cliente si archivia, non si cancella. Il 29/11 alle 14:47
 * «Elimina» su sei venditori aveva portato via tutto il loro lavoro. Sul codice di prima la riga di un
 * venditore aveva solo «Elimina» (→ DELETE …/delete): questa prova era rossa.
 *
 * Gira la pagina vera: il pulsante, la finestra col motivo a un tocco, la chiamata che parte davvero.
 *   · un venditore ha «Archivia» e non «Elimina»; il motivo è obbligatorio; parte POST …/archivia col motivo;
 *   · un cliente ha ancora «Elimina» (gli altri ruoli restano come sono);
 *   · un'attività archiviata ha «Riapri»; «Cancella per legge» c'è SOLO nella scheda «Archiviati».
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi, clicca } from './aiuti/schermo';

const globale = globalThis as Record<string, unknown>;
type Riga = Record<string, unknown>;

const NEGOZIO = '11111111-2222-4333-8444-555555555555';
const CLIENTE = '99999999-2222-4333-8444-555555555555';

const riga = (id: string, role: string, nome: string): Riga => ({
  id, role, is_approved: role === 'seller', approval_status: role === 'seller' ? 'approved' : null, approval_requested_at: null,
  approved_at: null, rejection_reason: null, store_name: role === 'seller' ? nome : null, full_name: nome, phone: null,
  store_address: null, legal_first_name: null, legal_last_name: null, business_legal_name: null,
  business_form: null, business_address: null, business_city: null, business_pec: null,
  created_at: '2026-11-01T09:00:00Z', email: null, auth_phone: null, last_sign_in_at: null, email_confirmed_at: null,
});

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  for (const k of ['__DATI_QUERY__', '__MUTAZIONI__', '__MUTAZIONI_VERE__', '__MUTAZIONI_IN_VOLO__', '__CLIENT_SUPABASE__', '__UTENTE__', '__GETTONE__']) delete globale[k];
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
  document.body.replaceChildren();
});

async function apri(archiviate: Map<string, Riga>) {
  globale.__CLIENT_SUPABASE__ = { from: () => ({ select: () => ({ then: (ok: (x: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok) }) }) };
  globale.__UTENTE__ = { id: 'admin-di-prova' };
  globale.__GETTONE__ = 'tok';
  globale.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) => {
    const k = o.queryKey ?? [];
    if (k[1] === 'attivita-archiviate') return archiviate;
    const filtri = (k[2] ?? {}) as Riga;
    if (filtri.conteggio === 'totale') return 2;
    return [riga(NEGOZIO, 'seller', 'Luna Rossa'), riga(CLIENTE, 'buyer', 'Mario Bianchi')];
  };
  globale.__MUTAZIONI__ = [];
  globale.__MUTAZIONI_VERE__ = true;
  globale.__MUTAZIONI_IN_VOLO__ = [];
  const mod = await monta('app/admin/users/page.tsx');
  schermo = accendi(mod.default as ComponentType);
  await attendi();
  return schermo;
}

const bottoni = (radice: ParentNode) => [...radice.querySelectorAll('button')];
const conTesto = (radice: ParentNode, t: string) => bottoni(radice).filter((b) => (b.textContent ?? '').trim() === t || b.getAttribute('aria-label') === t);
/** Le righe della tabella (desktop): una per utente. */
const rigaDi = (radice: Element, nome: string) =>
  [...radice.querySelectorAll('tbody tr')].find((tr) => (tr.textContent ?? '').includes(nome))!;

describe('Admin → Utenti · archiviare un venditore', () => {
  it('il venditore ha «Archivia» e non «Elimina»; il cliente ha ancora «Elimina»', async () => {
    const s = await apri(new Map());
    const negozio = rigaDi(s.radice, 'Luna Rossa');
    expect(conTesto(negozio, 'Archivia'), 'il venditore non ha «Archivia»').toHaveLength(1);
    expect(conTesto(negozio, 'Elimina'), 'il venditore ha ancora «Elimina», che cancella il suo lavoro').toHaveLength(0);
    const cliente = rigaDi(s.radice, 'Mario Bianchi');
    expect(conTesto(cliente, 'Elimina')).toHaveLength(1);
    expect(conTesto(cliente, 'Archivia')).toHaveLength(0);
  }, 60000);

  it('il motivo si sceglie con un tocco, e parte POST …/archivia col motivo e la nota (mai …/delete)', async () => {
    const chiamate: Array<{ url: string; metodo: string; corpo: unknown }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      chiamate.push({ url, metodo: String(init?.method), corpo: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const s = await apri(new Map());
    await act(async () => { clicca(conTesto(rigaDi(s.radice, 'Luna Rossa'), 'Archivia')[0]); });
    const finestra = document.querySelector('[role="dialog"]')!;
    expect(finestra, 'la finestra col motivo non si apre').toBeTruthy();
    const conferma = conTesto(finestra, 'Archivia').find((b) => !b.closest('[role="radiogroup"]'))!;
    expect(conferma.disabled, 'si archivia senza motivo').toBe(true);
    await act(async () => { clicca(conTesto(finestra, 'Prezzo')[0]); });
    const area = finestra.querySelector('textarea') as HTMLTextAreaElement;
    const imposta = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { imposta.call(area, 'richiamare a marzo'); area.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { clicca(conTesto(finestra, 'Archivia').find((b) => !b.closest('[role="radiogroup"]'))!); });
    await act(async () => { await Promise.all(globale.__MUTAZIONI_IN_VOLO__ as Promise<unknown>[]); });
    await attendi();
    expect(globale.__MUTAZIONI__, 'la conferma non ha fatto partire niente').toHaveLength(1);
    expect(chiamate).toEqual([{ url: `/api/admin/users/${NEGOZIO}/archivia`, metodo: 'POST', corpo: { motivo: 'prezzo', nota: 'richiamare a marzo' } }]);
  }, 60000);

  it('un\'attività archiviata sta nella scheda «Archiviati», con «Riapri» e «Cancella per legge»', async () => {
    const s = await apri(new Map([[NEGOZIO, { motivo: 'tempi', nota: null, archiviata_il: '2026-11-29T14:00:00Z', persona_tolta_il: null }]]));
    // 2/12/2026 — In «Tutti» non c'è più (prima c'era, col segno «Archiviata» e «Riapri»).
    expect(rigaDi(s.radice, 'Luna Rossa'), 'l\'archiviata è ancora fra le attive in «Tutti»').toBeUndefined();

    const scheda = bottoni(s.radice).find((b) => (b.textContent ?? '').startsWith('Archiviati'))!;
    expect(scheda, 'manca la scheda «Archiviati»').toBeTruthy();
    await act(async () => { clicca(scheda); });
    await attendi();
    const negozio = rigaDi(s.radice, 'Luna Rossa');
    expect(conTesto(negozio, 'Cancella per legge')).toHaveLength(1);
    expect(conTesto(negozio, 'Riapri')).toHaveLength(1);
    expect(conTesto(negozio, 'Archivia')).toHaveLength(0);
    expect(conTesto(negozio, 'Elimina'), 'un\'attività archiviata si può eliminare').toHaveLength(0);
    expect(rigaDi(s.radice, 'Mario Bianchi'), 'nella scheda Archiviati c\'è chi non è archiviato').toBeUndefined();
  }, 60000);
});

/**
 * 2/12/2026 — LE ARCHIVIATE STANNO SOLO IN «ARCHIVIATI».
 *
 * Nicola, 2/12 14:54, con la foto della pagina: dopo «Archivia» «Pelizzeni Andrea» e «Te La Do Io La
 * Merenda» restavano in «Tutti» col segno «Archiviata»: «ci sono troppe cose lì dentro, vorrei vedere solo
 * quelle attive». Sul codice di prima queste prove erano rosse: l'archiviata compariva in ogni scheda e il
 * conto «In attesa (1)» la contava.
 */
describe('Admin → Utenti · le archiviate non stanno fra le attive', () => {
  const ARCHIVIATA = '22222222-2222-4333-8444-555555555555';
  const IN_ATTESA = '33333333-2222-4333-8444-555555555555';
  const archivio = () => new Map<string, Riga>([[ARCHIVIATA, { motivo: 'prezzo', nota: null, archiviata_il: '2026-12-02T13:50:00Z', persona_tolta_il: null }]]);

  async function apriConArchiviata() {
    const s = await apri(archivio());
    return s;
  }
  // La lista che il database restituisce: un'attiva, un'archiviata ancora «in attesa», un cliente.
  function semina() {
    const archiviataInAttesa = { ...riga(ARCHIVIATA, 'seller', 'Te La Do Io La Merenda'), approval_status: 'pending', is_approved: false };
    const attivaInAttesa = { ...riga(IN_ATTESA, 'seller', 'Forno Nuovo'), approval_status: 'pending', is_approved: false };
    const prima = globale.__DATI_QUERY__ as (o: { queryKey?: unknown[] }) => unknown;
    globale.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) => {
      const k = o.queryKey ?? [];
      if (k[1] === 'attivita-archiviate') return archivio();
      const r = prima(o);
      return Array.isArray(r) ? [...r, archiviataInAttesa, attivaInAttesa] : r;
    };
  }

  const scheda = (radice: Element, inizio: string) => bottoni(radice).find((b) => (b.textContent ?? '').trim().startsWith(inizio))!;

  it('in «Tutti», «Venditori» e «In attesa» c\'è solo chi è attivo; «In attesa» conta solo le attive', async () => {
    let s = await apriConArchiviata();
    semina();
    s.smonta();
    s = accendi((await monta('app/admin/users/page.tsx')).default as ComponentType);
    schermo = s;
    await attendi();

    expect(rigaDi(s.radice, 'Luna Rossa'), 'controprova: le attive ci sono').toBeTruthy();
    expect(rigaDi(s.radice, 'Te La Do Io La Merenda'), 'l\'archiviata è in «Tutti»').toBeUndefined();
    expect((scheda(s.radice, 'In attesa').textContent ?? '').trim(), 'il conto «In attesa» conta l\'archiviata').toBe('In attesa (1)');

    for (const nome of ['Venditori', 'In attesa']) {
      await act(async () => { clicca(scheda(s.radice, nome)); });
      await attendi();
      expect(rigaDi(s.radice, 'Te La Do Io La Merenda'), `l'archiviata è in «${nome}»`).toBeUndefined();
    }
    expect(rigaDi(s.radice, 'Forno Nuovo'), 'controprova: l\'attiva in attesa c\'è').toBeTruthy();

    await act(async () => { clicca(scheda(s.radice, 'Archiviati')); });
    await attendi();
    expect(rigaDi(s.radice, 'Te La Do Io La Merenda'), 'l\'archiviata non è nemmeno in «Archiviati»').toBeTruthy();
    expect(rigaDi(s.radice, 'Luna Rossa'), 'in «Archiviati» c\'è un\'attiva').toBeUndefined();
  }, 60000);

  it('chi cerca un nome archiviato in «Tutti» legge che è in «Archiviati», e ci arriva con un tocco', async () => {
    let s = await apriConArchiviata();
    semina();
    s.smonta();
    s = accendi((await monta('app/admin/users/page.tsx')).default as ComponentType);
    schermo = s;
    await attendi();
    const campo = s.radice.querySelector<HTMLInputElement>('input[type="search"]')!;
    const imposta = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { imposta.call(campo, 'merenda'); campo.dispatchEvent(new Event('input', { bubbles: true })); });
    await attendi();
    expect(rigaDi(s.radice, 'Te La Do Io La Merenda')).toBeUndefined();
    expect(s.radice.textContent ?? '').toContain('Un’attività archiviata corrisponde alla ricerca');
    await act(async () => { clicca(conTesto(s.radice, 'Vedi le archiviate')[0]); });
    await attendi();
    expect(rigaDi(s.radice, 'Te La Do Io La Merenda'), '«Vedi le archiviate» non porta all\'archiviata').toBeTruthy();
  }, 60000);
});
