/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi, clicca } from './aiuti/schermo';

// R08-011 — «Vicino a te» leggeva 200 negozi qualsiasi e li ordinava per distanza; e un errore di
// recensioni o schede spariva. Qui: con la posizione la lettura porta i filtri del riquadro, e un errore
// delle recensioni si dice.
const g = globalThis as Record<string, unknown>;
type Chiamata = { tabella: string; metodo: string; args: unknown[] };

afterEach(() => {
  for (const k of ['__CLIENT_SUPABASE__', '__OPZIONI_QUERY__', '__DATI_QUERY__']) delete g[k];
  document.body.innerHTML = '';
});

function clientFinto(registro: Chiamata[], opzioni: { recensioniErrore?: boolean; righe?: unknown[] } = {}) {
  return {
    from(tabella: string) {
      const c: Record<string, unknown> = {};
      for (const m of ['select', 'gte', 'lte', 'eq', 'in', 'order', 'limit']) {
        c[m] = (...args: unknown[]) => { registro.push({ tabella, metodo: m, args }); return c; };
      }
      c.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: tabella === 'seller_public_profiles' ? opzioni.righe ?? [] : [], error: null }).then(ok);
      return c;
    },
    rpc(nome: string) {
      if (nome === 'store_review_stats') return Promise.resolve(opzioni.recensioniErrore ? { data: null, error: { message: 'giù' } } : { data: [], error: null });
      return Promise.resolve({ data: [], error: null });
    },
  };
}

async function leggiConPosizione(client: unknown) {
  const mod = await monta('app/near/page.tsx');
  const opzioni: Array<{ queryKey: unknown[]; queryFn: () => Promise<Record<string, unknown>> }> = [];
  g.__OPZIONI_QUERY__ = opzioni;
  g.__CLIENT_SUPABASE__ = client;
  Object.defineProperty(window.navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: 45.05, longitude: 9.69 } }) },
  });
  const s = accendi(mod.default, {});
  await attendi();
  const bottone = [...s.radice.querySelectorAll('button')].find((b) => b.textContent?.includes('Ordina per vicinanza'))!;
  s.agisci(() => clicca(bottone));
  await attendi();
  const ultima = opzioni[opzioni.length - 1];
  const esito = await ultima.queryFn();
  s.smonta();
  return { esito, chiave: ultima.queryKey };
}

describe('R08-011 — vicino a te', () => {
  it('con la posizione la lettura dei negozi porta i filtri del riquadro attorno al punto', async () => {
    const registro: Chiamata[] = [];
    await leggiConPosizione(clientFinto(registro));
    const sui = registro.filter((c) => c.tabella === 'seller_public_profiles');
    const colonne = (m: string) => sui.filter((c) => c.metodo === m).map((c) => c.args[0]);
    expect(colonne('gte')).toEqual(expect.arrayContaining(['store_lat', 'store_lng']));
    expect(colonne('lte')).toEqual(expect.arrayContaining(['store_lat', 'store_lng']));
    const gteLat = sui.find((c) => c.metodo === 'gte' && c.args[0] === 'store_lat')!.args[1] as number;
    const lteLat = sui.find((c) => c.metodo === 'lte' && c.args[0] === 'store_lat')!.args[1] as number;
    expect(gteLat).toBeLessThan(45.05);
    expect(lteLat).toBeGreaterThan(45.05);
  }, 60000);

  it('un errore delle recensioni non sparisce: la lettura lo segnala e la pagina lo dice', async () => {
    const riga = { id: 'a', store_name: 'Forno', store_lat: 45.051, store_lng: 9.691 };
    const { esito } = await leggiConPosizione(clientFinto([], { recensioniErrore: true, righe: [riga] }));
    expect(esito.datiIncompleti).toBe(true);

    const mod = await monta('app/near/page.tsx');
    g.__DATI_QUERY__ = { stores: [riga], productsByStore: {}, reviewsByStore: {}, datiIncompleti: true };
    const s = accendi(mod.default, {});
    await attendi();
    expect(s.radice.querySelector('[data-testid="vicino-dati-incompleti"]'), 'manca l\'avviso dei dati incompleti').toBeTruthy();
    s.smonta();
  }, 60000);

  it('senza errori nessun avviso', async () => {
    const mod = await monta('app/near/page.tsx');
    g.__DATI_QUERY__ = { stores: [], productsByStore: {}, reviewsByStore: {}, datiIncompleti: false };
    const s = accendi(mod.default, {});
    await attendi();
    expect(s.radice.querySelector('[data-testid="vicino-dati-incompleti"]')).toBeNull();
    s.smonta();
  }, 60000);
});
