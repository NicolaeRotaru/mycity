/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import CartCrossDeviceSync from '@/components/CartCrossDeviceSync';
import { addToCart, fondiDaUnaBase, getCart, removeFromCart, updateQuantity, CART_UPDATED_AT_KEY } from '@/lib/cart';
import { carrelloSenzaIlPagato } from '@/lib/carrello-sul-server';
import { accendi } from './aiuti/schermo';

/**
 * Onda 3 (R19-008) — LA RIGA TOLTA (O PAGATA) NON TORNA DALL'ALTRO DISPOSITIVO, ANCHE SE TUTTI E DUE
 * SONO CAMBIATI.
 *
 * R17-009 aveva chiuso il caso del dispositivo che non tocca il carrello: lì vince il cloud intero. Era
 * rimasto quello dei due cambiati: il telefono toglie la torta (o la paga, e il server la toglie dalla
 * copia salvata), il computer intanto aggiunge il latte senza rete. Alla riapertura del computer la
 * fusione «quantità più alta» teneva tutto: la torta tornava nel carrello e sul cloud, e un tocco
 * distratto su «Ordina» la ricomprava. Adesso la fusione sa com'era il carrello all'ultimo
 * allineamento e confronta riga per riga (`fondiDaUnaBase`).
 *
 * Due dispositivi veri (la sincronizzazione vera, due localStorage) contro un cloud finto che tiene la
 * riga come il database (banco preso da riparazione-r17-carrello-fra-dispositivi).
 */

const db = vi.hoisted(() => ({
  riga: null as null | { items: unknown[]; updated_at: string },
  scritture: [] as Array<{ items: unknown[]; updated_at: string }>,
}));

vi.mock('@/components/hooks/useUtente', () => ({ idUtenteInMemoria: async () => 'anna' }));
vi.mock('@/lib/cart-sync', () => ({ syncAbandonedCart: () => undefined }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
    from: () => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.maybeSingle = async () => ({ data: db.riga ? { ...db.riga, items: [...db.riga.items] } : null, error: null });
      q.upsert = async (r: { items: unknown[]; updated_at: string }) => {
        db.scritture.push({ items: r.items, updated_at: r.updated_at });
        db.riga = { items: r.items, updated_at: r.updated_at };
        return { error: null };
      };
      return q;
    },
  },
}));

const PANE = { id: 'pane', name: 'Pane', price: 3 };
const TORTA = { id: 'torta', name: 'Torta', price: 18 };
const LATTE = { id: 'latte', name: 'Latte', price: 2 };

type Dispositivo = Record<string, string>;
function salva(): Dispositivo {
  const d: Dispositivo = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    d[k] = localStorage.getItem(k)!;
  }
  return d;
}
function rimetti(d: Dispositivo) {
  localStorage.clear();
  for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v);
}
async function gira(volte = 20) {
  for (let i = 0; i < volte; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
/** Apre il sito sul dispositivo, aspetta la sincronizzazione (e l'invio dopo un cambio), lo chiude. */
async function apri(d: Dispositivo, gesto?: () => void): Promise<Dispositivo> {
  rimetti(d);
  const s = accendi(CartCrossDeviceSync);
  await gira();
  if (gesto) {
    gesto();
    await act(async () => { vi.advanceTimersByTime(1100); });
    await gira();
  }
  s.smonta();
  return salva();
}
/** Un cambio fatto senza rete: resta solo nel carrello di quel dispositivo. */
function senzaRete(d: Dispositivo, gesto: () => void): Dispositivo {
  rimetti(d);
  gesto();
  return salva();
}
const righe = () => getCart().map((r) => `${r.id}×${r.quantity}`).sort();
const sulCloud = () => (db.riga?.items as Array<{ id: string; quantity: number }>).map((r) => `${r.id}×${r.quantity}`).sort();

/** Sera: il computer riempie il carrello e lo manda su; la mattina il telefono lo scarica. */
async function duePartenze(gesto: () => void) {
  const computer = await apri({}, gesto);
  vi.setSystemTime(new Date('2026-11-26T08:00:00Z'));
  const telefono = await apri({});
  return { computer, telefono };
}

describe('R19-008 · tutti e due i dispositivi cambiati: la riga tolta da una parte resta tolta', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-25T20:00:00Z'));
    localStorage.clear();
    db.riga = null;
    db.scritture = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('IL CASO DELLA VOCE — il telefono toglie la torta, il computer senza rete aggiunge il latte: la torta non torna', async () => {
    let { computer, telefono } = await duePartenze(() => { addToCart({ ...PANE, quantity: 2 }); addToCart(TORTA); });
    vi.setSystemTime(new Date('2026-11-26T08:05:00Z'));
    telefono = await apri(telefono, () => removeFromCart('torta'));
    vi.setSystemTime(new Date('2026-11-26T12:00:00Z'));
    computer = senzaRete(computer, () => addToCart(LATTE));

    vi.setSystemTime(new Date('2026-11-26T19:00:00Z'));
    await apri(computer);
    expect(righe(), 'la torta tolta dal telefono è tornata nel carrello del computer').toEqual(['latte×1', 'pane×2']);
    expect(sulCloud(), 'la torta è tornata sul cloud').toEqual(['latte×1', 'pane×2']);

    vi.setSystemTime(new Date('2026-11-26T19:10:00Z'));
    await apri(telefono);
    expect(righe(), 'il telefono deve ricevere il latte, senza la torta').toEqual(['latte×1', 'pane×2']);
  });

  it('la spesa pagata sul telefono (tolta dal server dalla copia salvata) non torna dal computer che ha aggiunto il latte', async () => {
    let { computer } = await duePartenze(() => { addToCart({ ...PANE, quantity: 2 }); addToCart(TORTA); });
    // Il telefono paga pane e torta e non torna sul sito: il server toglie la spesa pagata (R10-006, R19-007).
    vi.setSystemTime(new Date('2026-11-26T09:00:00Z'));
    db.riga = {
      items: carrelloSenzaIlPagato(db.riga!.items as never, [{ productId: 'pane', quantity: 2 }, { productId: 'torta', quantity: 1 }]) as unknown[],
      updated_at: '2026-11-26T09:00:00.000Z',
    };
    computer = senzaRete(computer, () => addToCart(LATTE));

    vi.setSystemTime(new Date('2026-11-26T19:00:00Z'));
    await apri(computer);
    expect(righe(), 'il computer ripropone la spesa già pagata').toEqual(['latte×1']);
    expect(sulCloud()).toEqual(['latte×1']);
  });

  it('la stessa riga cambiata da tutte e due le parti: vale la quantità più alta, niente si perde', async () => {
    let { computer, telefono } = await duePartenze(() => addToCart({ ...PANE, quantity: 5 }));
    vi.setSystemTime(new Date('2026-11-26T08:05:00Z'));
    telefono = await apri(telefono, () => updateQuantity('pane', 1));
    computer = senzaRete(computer, () => updateQuantity('pane', 6));
    vi.setSystemTime(new Date('2026-11-26T19:00:00Z'));
    await apri(computer);
    expect(righe()).toEqual(['pane×6']);
    void telefono;
  });

  it('tolta da una parte ma cambiata dall’altra: resta, con la quantità nuova', async () => {
    let { computer, telefono } = await duePartenze(() => { addToCart(PANE); addToCart(TORTA); });
    vi.setSystemTime(new Date('2026-11-26T08:05:00Z'));
    telefono = await apri(telefono, () => removeFromCart('torta'));
    computer = senzaRete(computer, () => updateQuantity('torta', 2));
    vi.setSystemTime(new Date('2026-11-26T19:00:00Z'));
    await apri(computer);
    expect(righe()).toEqual(['pane×1', 'torta×2']);
    void telefono;
  });

  it('una chiave scritta da una versione di prima (senza la base) fonde come prima: niente si perde', async () => {
    localStorage.setItem('cart', JSON.stringify([{ ...PANE, quantity: 2 }, { ...TORTA, quantity: 1 }, { ...LATTE, quantity: 1 }]));
    localStorage.setItem(CART_UPDATED_AT_KEY, String(Date.parse('2026-11-26T12:00:00Z')));
    localStorage.setItem('mc_cart_synced_at', `${Date.parse('2026-11-25T20:00:00Z')}:${Date.parse('2026-11-25T20:00:00Z')}`);
    db.riga = { items: [{ ...PANE, quantity: 2 }], updated_at: '2026-11-26T08:05:00.000Z' };
    vi.setSystemTime(new Date('2026-11-26T19:00:00Z'));
    await apri(salva());
    expect(righe()).toEqual(['latte×1', 'pane×2', 'torta×1']);
  });

  it('la chiave nuova si legge ancora come prima: i primi due numeri restano dove erano', async () => {
    await apri({}, () => addToCart(PANE));
    const [locale, cloud, base] = (localStorage.getItem('mc_cart_synced_at') ?? '').split(':');
    expect(Number(locale)).toBeGreaterThan(0);
    expect(Number(cloud)).toBe(Date.parse(db.riga!.updated_at));
    expect(JSON.parse(decodeURIComponent(base))).toEqual([{ id: 'pane', quantity: 1 }]);
  });
});

describe('R19-008 · fondiDaUnaBase, riga per riga', () => {
  const r = (id: string, quantity: number) => ({ id, name: id, price: 1, quantity });

  it('cambiata solo da una parte: vale quella parte, anche tolta o abbassata', () => {
    const base = [{ id: 'a', quantity: 2 }, { id: 'b', quantity: 1 }, { id: 'c', quantity: 3 }];
    const locale = [r('a', 2), r('b', 1), r('c', 1)];
    const cloud = [r('a', 2)];
    expect(fondiDaUnaBase(base, locale, cloud).map((x) => `${x.id}×${x.quantity}`)).toEqual(['a×2', 'c×1']);
  });

  it('una riga nuova resta sempre, da qualunque parte arrivi', () => {
    expect(fondiDaUnaBase([], [r('x', 1)], [r('y', 2)]).map((x) => x.id)).toEqual(['x', 'y']);
  });

  it('le varianti sono righe diverse', () => {
    const base = [{ id: 'maglia', variantId: 'S', quantity: 1 }, { id: 'maglia', variantId: 'M', quantity: 1 }];
    const locale = [{ ...r('maglia', 1), variantId: 'S' }, { ...r('maglia', 1), variantId: 'M' }];
    const cloud = [{ ...r('maglia', 1), variantId: 'M' }];
    expect(fondiDaUnaBase(base, locale, cloud).map((x) => x.variantId)).toEqual(['M']);
  });
});
