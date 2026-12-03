import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nuovoDb, supabaseFinto } from '../agenzia/_supabase-finto';
import { fintoAdmin, nuovoDatabase } from '../aiuti/onda3-r11-finta-iscrizione';

const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: log }));
beforeEach(() => { log.error.mockClear(); });

const { leggiClienti, ID_NEGOZI_DI_PROVA, posizioneDallaMappa } = await import('@/lib/agenti/clienti');
const { iscriviAttivita } = await import('@/lib/agenzia/nuova-attivita');
const { coloreDi, COLORI, ordina, daMostrare, conti, forseGiaSuMyCity } = await import('@/lib/agenti/clienti-vista');

/**
 * «GIÀ SU MYCITY» — 1/12/2026. Pane Quotidiano e ogni negozio iscritto a MyCity compaiono come voce «già su MyCity»:
 * non contano tra le libere, vanno in fondo alla priorità, i negozi di prova e gli archiviati non ci sono.
 * Sul codice di prima nessuno di questi negozi arrivava all'agente: la lista aveva solo le righe del flusso 16.
 */
const AGENTE = { id: 'a0000000-0000-4000-8000-00000000000a', admin: false };
const negozio = (id: string, nome: string, extra: Record<string, unknown> = {}) => ({
  id, role: 'seller', store_name: nome, store_address: 'Via Roma 1, Piacenza', store_lat: 45.05, store_lng: 9.69,
  business_type: 'negozio', business_type_detail: 'panetteria', is_approved: true, approval_status: 'approved', visibile_senza_abbonamento: true, ...extra,
});
const flusso = { osm: 'node/1', nome: 'Forno Uno', tipo: 'panetteria', lat: 45.05, lon: 9.69, distanza_m: 300, punteggio: 80, in_fila: true, prenotata_da: null, stato: 'da_visitare' };

async function leggi(profili: Record<string, unknown>[], archiviate: Record<string, unknown>[] = [], guasti: { tabelleMancanti?: string[] } = {}, righeFlusso: Record<string, unknown>[] = [flusso]) {
  const db = nuovoDb();
  db.tabelleMancanti.push(...(guasti.tabelleMancanti ?? []));
  db.tabelle.clienti_da_visitare = righeFlusso;
  db.tabelle.profiles = profili;
  db.tabelle.attivita_archiviate = archiviate;
  db.tabelle.abbonamenti_servizi = [];
  return leggiClienti(supabaseFinto(db) as never, AGENTE);
}

describe('i negozi già su MyCity nella mappa dei clienti', () => {
  it('un negozio iscritto diventa una voce «già su MyCity», con vetrina se è visibile', async () => {
    const l = await leggi([negozio('p-1', 'Pane Quotidiano')]);
    const p = l.find((c) => c.nome === 'Pane Quotidiano')!;
    expect(p.suMyCity).toBe(true);
    expect(COLORI[coloreDi(p)].parola).toBe('già su MyCity');
    expect(p.vetrina).toBe('/store/p-1');
    expect(p.punteggio).toBeNull();
    expect(p.telefono).toBeNull();
  });
  it('nascosto o in attesa di approvazione conta lo stesso, ma senza vetrina', async () => {
    const l = await leggi([negozio('p-2', 'Solo MyCity Srl', { is_approved: false, approval_status: 'pending', visibile_senza_abbonamento: false })]);
    const c = l.find((x) => x.nome === 'Solo MyCity Srl')!;
    expect(c.suMyCity).toBe(true);
    expect(c.vetrina).toBeNull();
    expect(daMostrare(c)).toBe(true);
  });
  it('i negozi di prova (Casa Linda), gli archiviati e i rifiutati non ci sono', async () => {
    const l = await leggi(
      [negozio(`${ID_NEGOZI_DI_PROVA}cccccccc0001`, 'Casa Linda'), negozio('p-3', 'Archiviato'), negozio('p-4', 'Rifiutato', { approval_status: 'rejected', is_approved: false }), negozio('p-5', 'Vero')],
      [{ id_attivita: 'p-3', riaperta_il: null }],
    );
    expect(l.filter((c) => c.suMyCity).map((c) => c.nome)).toEqual(['Vero']);
  });
  it('senza coordinate resta in lista, e in ordine di priorità va in fondo', async () => {
    const l = await leggi([negozio('p-6', 'Senza Posizione', { store_lat: null, store_lng: null })]);
    const s = l.find((c) => c.nome === 'Senza Posizione')!;
    expect(s.lat).toBeNull();
    expect(ordina(l, 'priorita').map((c) => c.nome)).toEqual(['Forno Uno', 'Senza Posizione']);
  });
  it('non conta tra le libere da visitare (il conto vero della pagina)', async () => {
    const l = await leggi([negozio('p-1', 'Pane Quotidiano')]);
    expect(conti(l.filter(daMostrare))).toEqual({ mie: 0, libere: 1, suMyCity: 1 });
  });
  it('un negozio archiviato e poi riaperto torna «già su MyCity»', async () => {
    const l = await leggi([negozio('p-7', 'Riaperto')], [{ id_attivita: 'p-7', riaperta_il: '2026-11-30T10:00:00Z' }]);
    expect(l.filter((c) => c.suMyCity).map((c) => c.nome)).toEqual(['Riaperto']);
  });
  it('coordinate 0/0 o invertite: solo in lista, mai sulla mappa', async () => {
    const l = await leggi([negozio('p-8', 'Zero', { store_lat: 0, store_lng: 0 }), negozio('p-9', 'Invertito', { store_lat: 9.69, store_lng: 45.05 })]);
    for (const nome of ['Zero', 'Invertito']) {
      const c = l.find((x) => x.nome === nome)!;
      expect(c.suMyCity).toBe(true);
      expect(c.lat).toBeNull();
      expect(c.lon).toBeNull();
    }
  });
  it('«PROVA - Raquel Cafè» è un negozio di prova: escluso', async () => {
    const l = await leggi([negozio('p-10', 'PROVA - Raquel Cafè'), negozio('p-11', 'Provasi Forno')]);
    expect(l.filter((c) => c.suMyCity).map((c) => c.nome)).toEqual(['Provasi Forno']);
  });
  it('approvato e poi rifiutato resta in vetrina, e quindi col link; mai approvato e rifiutato no', async () => {
    const l = await leggi([negozio('p-12', 'Ex Rifiutato', { approval_status: 'rejected' }), negozio('p-13', 'Mai Entrato', { approval_status: 'rejected', is_approved: false })]);
    expect(l.filter((c) => c.suMyCity).map((c) => [c.nome, c.vetrina])).toEqual([['Ex Rifiutato', '/store/p-12']]);
  });
  it('un guasto si scrive nel registro; se l archivio non si legge non c è nessun verde e nessun link', async () => {
    const l = await leggi([negozio('p-14', 'Archiviato Forse')], [], { tabelleMancanti: ['attivita_archiviate'] });
    expect(l.some((c) => c.suMyCity)).toBe(false);
    expect(log.error).toHaveBeenCalled();
    log.error.mockClear();
    const l2 = await leggi([negozio('p-15', 'Con Abbonamento', { visibile_senza_abbonamento: false })], [], { tabelleMancanti: ['abbonamenti_servizi'] });
    expect(l2.find((c) => c.nome === 'Con Abbonamento')!.vetrina).toBeNull();
    expect(log.error).toHaveBeenCalled();
  });
});

describe('«forse è già su MyCity»', () => {
  const fila = (osm: string, nome: string, extra: Record<string, unknown> = {}) => ({ ...flusso, osm, nome, ...extra });
  it('Torrefazione Pelizzeni (libera) e Pelizzeni Andrea (su MyCity, senza posizione): avvisata, non nascosta', async () => {
    const l = (await leggi([negozio('p-20', 'Pelizzeni Andrea', { store_lat: null, store_lng: null })], [], {}, [fila('node/9', 'Torrefazione Pelizzeni', { lat: null, lon: null })])).filter(daMostrare);
    expect(forseGiaSuMyCity(l).get('node/9')).toBe('Pelizzeni Andrea');
    expect(l.some((c) => c.osm === 'node/9')).toBe(true);
  });
  it('Pasticceria Rossi e Pasticceria Bianchi non si avvisano (mestiere generico)', async () => {
    const l = (await leggi([negozio('p-21', 'Pasticceria Bianchi', { store_lat: 45.0600, store_lng: 9.7000 })], [], {}, [fila('node/8', 'Pasticceria Rossi')])).filter(daMostrare);
    expect(forseGiaSuMyCity(l).size).toBe(0);
  });
  it('a meno di 40 metri ma coi nomi diversi non si avvisa più: la vicinanza da sola non basta (terzo giro, 3/12)', async () => {
    const l = (await leggi([negozio('p-22', 'Bottega Verdi', { store_lat: 45.0529, store_lng: 9.6917 })], [], {}, [fila('node/7', 'Zeta Alimentari', { lat: 45.05293, lon: 9.69172 })])).filter(daMostrare);
    expect(forseGiaSuMyCity(l).has('node/7')).toBe(false);
  });
});

describe('la posizione entra col negozio iscritto dall\'agente', () => {
  it('si rilegge dalla riga della mappa (stesso link Google Maps), mai dal browser', async () => {
    const db = nuovoDb();
    db.tabelle.clienti_da_visitare = [{ ...flusso, mappa: 'https://www.google.com/maps/place/x', lat: 45.0529, lon: 9.6917 }, { ...flusso, osm: 'node/2', mappa: 'https://www.google.com/maps/place/zero', lat: 0, lon: 0 }];
    const finto = supabaseFinto(db) as never;
    expect(await posizioneDallaMappa(finto, 'https://www.google.com/maps/place/x')).toEqual({ lat: 45.0529, lon: 9.6917 });
    expect(await posizioneDallaMappa(finto, 'https://www.google.com/maps/place/zero')).toBeNull();
    expect(await posizioneDallaMappa(finto, 'https://www.google.com/maps/place/altro')).toBeNull();
    expect(await posizioneDallaMappa(finto, 'https://evil.example/x')).toBeNull();
  });
  it('iscriviAttivita scrive store_lat e store_lng nel profilo nuovo; fuori area no', async () => {
    const d1 = nuovoDatabase();
    const a = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
    const e1 = await iscriviAttivita(fintoAdmin(d1), a, { lat: 45.0529, lon: 9.6917 });
    expect(e1.ok).toBe(true);
    expect([...d1.profili.values()][0]).toMatchObject({ store_lat: 45.0529, store_lng: 9.6917 });
    const d2 = nuovoDatabase();
    await iscriviAttivita(fintoAdmin(d2), a, { lat: 0, lon: 0 });
    expect([...d2.profili.values()][0]).not.toHaveProperty('store_lat');
  });
});
