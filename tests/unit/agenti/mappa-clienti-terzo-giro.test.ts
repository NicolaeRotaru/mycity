import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nuovoDb, supabaseFinto } from '../agenzia/_supabase-finto';
import { fintoAdmin, nuovoDatabase } from '../aiuti/onda3-r11-finta-iscrizione';

const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: log }));
beforeEach(() => { log.error.mockClear(); });

const clientiMod = await import('@/lib/agenti/clienti');
const { posizioneDallaMappa } = clientiMod;
const { iscriviAttivita } = await import('@/lib/agenzia/nuova-attivita');
const { forseGiaSuMyCity } = await import('@/lib/agenti/clienti-vista');
const { leggiIndirizzoGoogle } = await import('@/lib/agenti/link');

/**
 * TERZO GIRO della mappa dei clienti (mycity#399), 3/12/2026. I tre difetti gravi e i due minori del secondo collaudo.
 * Ogni blocco è rosso sul commit 1eef013 (prima del terzo giro) e verde dopo.
 */
const flusso = { osm: 'node/1', nome: 'Forno Uno', tipo: 'panetteria', segmento: null, indirizzo: null, telefono: null, sito: null, lat: 45.05, lon: 9.69, distanza_m: 300, punteggio: 80, perche: null, offerta: null, mappa: null, dossier: null, settimana: null, in_fila: true, prenotata_da: null, stato: 'da_visitare' };
/** Il link come lo scrive il flusso 16 (metti-in-fila.js): encodeURIComponent lascia l'apostrofo dritto com'è. */
const linkDelFlusso = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

describe('① l’apostrofo nel nome non fa più perdere la posizione', () => {
  const q = "L'Angolo del Pane, Via Roma 3, Piacenza";
  const mappa = linkDelFlusso(q);
  const db = () => {
    const d = nuovoDb();
    d.tabelle.clienti_da_visitare = [
      { ...flusso, osm: 'node/30', nome: "L'Angolo del Pane", mappa, lat: 45.0531, lon: 9.6921 },
      { ...flusso, osm: 'node/31', nome: 'Angolo Fiorito', mappa: linkDelFlusso('Angolo Fiorito, Via Roma 9, Piacenza'), lat: 45.0533, lon: 9.6925 },
    ];
    return supabaseFinto(d) as never;
  };
  it('il link salvato nella scheda (riscritto con %27) trova la riga della mappa', async () => {
    expect(mappa).toContain("L'Angolo");
    const comeLaScheda = leggiIndirizzoGoogle(mappa).link as string;
    expect(comeLaScheda).toContain('L%27Angolo');
    expect(await posizioneDallaMappa(db(), comeLaScheda)).toEqual({ lat: 45.0531, lon: 9.6921 });
  });
  it('anche con l’apostrofo tipografico, le maiuscole diverse o il + al posto degli spazi', async () => {
    expect(await posizioneDallaMappa(db(), mappa.replace("L'", 'L%E2%80%99'))).toEqual({ lat: 45.0531, lon: 9.6921 });
    expect(await posizioneDallaMappa(db(), mappa.replace('Angolo', 'ANGOLO'))).toEqual({ lat: 45.0531, lon: 9.6921 });
    expect(await posizioneDallaMappa(db(), mappa.replace(/%20/g, '+'))).toEqual({ lat: 45.0531, lon: 9.6921 });
  });
  it('un nome diverso non prende la posizione di un altro', async () => {
    expect(await posizioneDallaMappa(db(), linkDelFlusso("L'Angolo del Pane, Via Roma 4, Piacenza"))).toBeNull();
    expect(await posizioneDallaMappa(db(), 'https://www.google.com.evil.example/maps/search/?api=1&query=x')).toBeNull();
  });
  it('due righe con lo stesso link (due «Bar Sport» senza via): nessuna posizione', async () => {
    const d = nuovoDb();
    const l = linkDelFlusso('Bar Sport, Piacenza');
    d.tabelle.clienti_da_visitare = [{ ...flusso, osm: 'node/40', mappa: l, lat: 45.05, lon: 9.69 }, { ...flusso, osm: 'node/41', mappa: l, lat: 45.06, lon: 9.70 }];
    expect(await posizioneDallaMappa(supabaseFinto(d) as never, l.replace(/%20/g, '+'))).toBeNull();
  });
});

const dentro = (osm: string, nome: string, lat: number | null, lon: number | null) => ({ ...flusso, osm, nome, lat, lon, distanzaM: null, inFila: true, presa: 'libera', stato: 'iscritta', suMyCity: true }) as never;
const fila = (osm: string, nome: string, lat: number | null = 45.05, lon: number | null = 9.69) => ({ ...flusso, osm, nome, lat, lon, distanzaM: 300, inFila: true, presa: 'libera', stato: 'da_visitare' }) as never;

describe('② nell’avviso dei doppioni il nome conta prima della distanza', () => {
  it('Torrefazione Pelizzeni, a 8 m da Pane Quotidiano: è avvisata come «Pelizzeni Andrea», non come Pane Quotidiano', () => {
    const l = [dentro('mycity/pq', 'Pane Quotidiano', 45.0529, 9.6917), dentro('mycity/pa', 'Pelizzeni Andrea', null, null), fila('node/9', 'Torrefazione Pelizzeni', 45.05297, 9.69170)];
    expect(forseGiaSuMyCity(l).get('node/9')).toBe('Pelizzeni Andrea');
  });
  it('in centro, a 20 m e con nomi diversi, nessun avviso: la vicinanza da sola non basta', () => {
    const l = [dentro('mycity/pq', 'Pane Quotidiano', 45.0529, 9.6917), fila('node/7', 'Zeta Alimentari', 45.05293, 9.69172), fila('node/6', 'Bar Duomo', 45.05305, 9.69180)];
    expect(forseGiaSuMyCity(l).size).toBe(0);
  });
  it('fra due negozi su MyCity col nome giusto vince quello con più parole in comune, poi il più vicino', () => {
    const l = [dentro('mycity/a', 'Pelizzeni Andrea', 45.0531, 9.6919), dentro('mycity/b', 'Torrefazione Pelizzeni Caffè Moretti', 45.0560, 9.6950), fila('node/5', 'Pelizzeni Caffè Moretti', 45.0529, 9.6917)];
    expect(forseGiaSuMyCity(l).get('node/5')).toBe('Torrefazione Pelizzeni Caffè Moretti');
    // A parità di parole in comune vince il più vicino.
    const l2 = [dentro('mycity/a', 'Pelizzeni Andrea', 45.0560, 9.6950), dentro('mycity/c', 'Pelizzeni Torrefazione', 45.0531, 9.6919), fila('node/4', 'Bar Pelizzeni', 45.0529, 9.6917)];
    expect(forseGiaSuMyCity(l2).get('node/4')).toBe('Pelizzeni Torrefazione');
  });
  it('stesso nome ma a più di 1,5 km, con la posizione di tutti e due: un altro posto, nessun avviso', () => {
    const l = [dentro('mycity/a', 'Pelizzeni Andrea', 45.0700, 9.7300), fila('node/3', 'Torrefazione Pelizzeni', 45.0529, 9.6917)];
    expect(forseGiaSuMyCity(l).size).toBe(0);
  });
});

describe('③ due negozi con lo stesso nome e senza via non si riscrivono', () => {
  const primo = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
  it('il secondo «Bar Sport» senza via non sposta la posizione né cancella la via del primo', async () => {
    const d = nuovoDatabase();
    const e1 = await iscriviAttivita(fintoAdmin(d), primo, { lat: 45.0529, lon: 9.6917 });
    expect(e1.ok).toBe(true);
    await iscriviAttivita(fintoAdmin(d), { ...primo, indirizzo: 'Piacenza' }, { lat: 45.0610, lon: 9.7050 });
    const p = [...d.profili.values()][0];
    expect(p).toMatchObject({ store_lat: 45.0529, store_lng: 9.6917 });
    expect(String(p.store_address)).toContain('Via Roma 1');
  });
  it('il primo iscritto senza posizione non la prende da un secondo invio senza via', async () => {
    const d = nuovoDatabase();
    await iscriviAttivita(fintoAdmin(d), { ...primo, indirizzo: undefined });
    await iscriviAttivita(fintoAdmin(d), { ...primo, indirizzo: undefined }, { lat: 45.0610, lon: 9.7050 });
    expect([...d.profili.values()][0].store_lat ?? null).toBeNull();
  });
  it('lo stesso negozio, con la stessa via, prende la posizione se non l’aveva', async () => {
    const d = nuovoDatabase();
    await iscriviAttivita(fintoAdmin(d), primo);
    await iscriviAttivita(fintoAdmin(d), primo, { lat: 45.0529, lon: 9.6917 });
    expect([...d.profili.values()][0]).toMatchObject({ store_lat: 45.0529, store_lng: 9.6917 });
  });
  it('una posizione già scritta non si riscrive mai, nemmeno con la stessa via', async () => {
    const d = nuovoDatabase();
    await iscriviAttivita(fintoAdmin(d), primo, { lat: 45.0529, lon: 9.6917 });
    await iscriviAttivita(fintoAdmin(d), primo, { lat: 45.0610, lon: 9.7050 });
    expect([...d.profili.values()][0]).toMatchObject({ store_lat: 45.0529, store_lng: 9.6917 });
  });
});

describe('minore: con l’archivio illeggibile la pagina lo dice', () => {
  it('niente verdi, ma un avviso che la pagina mostra', async () => {
    const d = nuovoDb();
    d.tabelleMancanti.push('attivita_archiviate');
    d.tabelle.clienti_da_visitare = [flusso];
    d.tabelle.profiles = [{ id: 'p-1', role: 'seller', store_name: 'Pane Quotidiano', store_lat: 45.05, store_lng: 9.69, is_approved: true, approval_status: 'approved', visibile_senza_abbonamento: true }];
    d.tabelle.abbonamenti_servizi = [];
    const leggiMappa = (clientiMod as unknown as { leggiMappa?: (db: never, chi: unknown) => Promise<{ clienti: { suMyCity?: boolean }[]; avviso: string | null }> }).leggiMappa;
    expect(typeof leggiMappa).toBe('function');
    const m = await leggiMappa!(supabaseFinto(d) as never, { id: 'a', admin: false });
    expect(m.clienti.some((c) => c.suMyCity)).toBe(false);
    expect(m.avviso).toMatch(/già su MyCity/);
  });
});

/**
 * Minore: la regola delle parole dava avvisi falsi. 22 coppie scritte a mano sui nomi tipici di Piacenza: 11 sono la stessa
 * attività scritta in due modi, 11 sono attività diverse che hanno in comune un nome di persona, una via, una parola di
 * richiamo o la città. Nessun avviso falso, e tutte le vere trovate. Distanze a parte (le coppie non hanno la posizione).
 */
const COPPIE: [string, string, boolean][] = [
  ['Torrefazione Pelizzeni', 'Pelizzeni Andrea', true],
  ['Forno Pane Quotidiano', 'Pane Quotidiano', true],
  ["Bar dell'Orologio", 'Orologio Caffè', true],
  ['Macelleria Bergonzi', 'Bergonzi Carni', true],
  ['Gelateria Cremeria Sottozero', 'Sottozero Gelati', true],
  ['Pasticceria Galluzzi', 'Galluzzi Dolci', true],
  ['Enoteca Baldini', 'Baldini Vini e Liquori', true],
  ['Erboristeria Camomilla', 'La Camomilla Erbe', true],
  ['Osteria del Trentino', 'Trentino Osteria Piacentina', true],
  ['Salumeria Grossetti', 'Grossetti Salumi', true],
  ['Ferramenta Mazzocchi', 'Mazzocchi Ferramenta Casalinghi', true],
  ['Pizzeria da Giovanni', 'Giovanni Rossi Ferramenta', false],
  ['Bar Garibaldi', 'Ferramenta Garibaldi', false],
  ['Antica Trattoria', 'Antica Farmacia', false],
  ['Sapori di Casa', 'Sapori del Mare', false],
  ['Fratelli Rossi Alimentari', 'Fratelli Bianchi Gommista', false],
  ['Caffè Italia', 'Italia Viaggi', false],
  ['Market Express', 'Express Lavasecco', false],
  ['Bottega del Gusto Piacentino', 'Gusto Piacentino Gelati', false],
  ['Parrucchiera Francesca', 'Francesca Abbigliamento', false],
  ['Studio Dentistico Cavour', 'Bar Cavour', false],
  ['Il Piccolo Bistrot', 'Piccolo Mondo Giocattoli', false],
];

describe('minore: la regola delle parole su 22 coppie di nomi', () => {
  it('nessun avviso falso, e tutte le coppie vere avvisate', () => {
    const falsi: string[] = [];
    const persi: string[] = [];
    COPPIE.forEach(([a, b, stessa], i) => {
      const l = [dentro(`mycity/${i}`, b, null, null), fila(`node/${i}`, a, null, null)];
      const avvisato = forseGiaSuMyCity(l).has(`node/${i}`);
      if (avvisato && !stessa) falsi.push(`${a} ~ ${b}`);
      if (!avvisato && stessa) persi.push(`${a} ~ ${b}`);
    });
    expect(falsi).toEqual([]);
    expect(persi).toEqual([]);
  });
});
