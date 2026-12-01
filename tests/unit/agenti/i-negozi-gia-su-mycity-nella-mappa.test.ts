import { describe, it, expect } from 'vitest';
import { nuovoDb, supabaseFinto } from '../agenzia/_supabase-finto';
import { leggiClienti, ID_NEGOZI_DI_PROVA } from '@/lib/agenti/clienti';
import { coloreDi, COLORI, ordina, daMostrare } from '@/lib/agenti/clienti-vista';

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

async function leggi(profili: Record<string, unknown>[], archiviate: Record<string, unknown>[] = []) {
  const db = nuovoDb();
  db.tabelle.clienti_da_visitare = [flusso];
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
      [negozio(`${ID_NEGOZI_DI_PROVA}cccccccc0001`, 'Casa Linda'), negozio('p-3', 'Archiviato'), negozio('p-4', 'Rifiutato', { approval_status: 'rejected' }), negozio('p-5', 'Vero')],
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
  it('non conta tra le libere da visitare', async () => {
    const l = await leggi([negozio('p-1', 'Pane Quotidiano')]);
    const libere = l.filter((c) => !c.suMyCity && c.presa === 'libera' && c.stato === 'da_visitare');
    expect(libere.map((c) => c.nome)).toEqual(['Forno Uno']);
  });
});
