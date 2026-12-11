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
      for (const m of ['select', 'gte', 'lte', 'or', 'is', 'eq', 'in', 'order', 'limit']) {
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
    const filtro = String(sui.find((c) => c.metodo === 'or')?.args[0] ?? '');
    expect(filtro).toMatch(/store_lat\.gte\.[\d.]+,store_lat\.lte\.[\d.]+,store_lng\.gte\.[\d.]+,store_lng\.lte\.[\d.]+/);
    expect(filtro, 'senza coordinate devono arrivare lo stesso').toMatch(/store_lat\.is\.null/);
    const gteLat = Number(filtro.match(/store_lat\.gte\.([\d.]+)/)![1]);
    const lteLat = Number(filtro.match(/store_lat\.lte\.([\d.]+)/)![1]);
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

// ---- R08-011 (giro di correzione) — un finto FEDELE: applica davvero gte/lte/or/is. ----
type Riga = Record<string, unknown>;
function clienteFedele(righe: Riga[]) {
  return {
    from(tabella: string) {
      const filtri: Array<(r: Riga) => boolean> = [];
      const c: Record<string, unknown> = {};
      const num = (r: Riga, col: string) => (r[col] == null ? null : Number(r[col]));
      c.select = () => c;
      c.eq = () => c;
      c.in = () => c;
      c.order = () => c;
      c.limit = () => c;
      c.gte = (col: string, v: number) => { filtri.push((r) => num(r, col) != null && num(r, col)! >= v); return c; };
      c.lte = (col: string, v: number) => { filtri.push((r) => num(r, col) != null && num(r, col)! <= v); return c; };
      c.is = (col: string, v: null) => { filtri.push((r) => r[col] === v); return c; };
      // or('and(a.gte.1,a.lte.2),b.is.null,...'): una virgola fuori dalle parentesi separa le alternative.
      c.or = (espr: string) => {
        const parti: string[] = []; let liv = 0; let cur = '';
        for (const ch of espr) { if (ch === '(') liv++; if (ch === ')') liv--; if (ch === ',' && liv === 0) { parti.push(cur); cur = ''; } else cur += ch; }
        parti.push(cur);
        const cond = (t: string) => {
          const [col, op, ...v] = t.split('.');
          const val = v.join('.');
          return (r: Riga) => op === 'is' ? (val === 'null' ? r[col] == null : r[col] != null)
            : num(r, col) != null && (op === 'gte' ? num(r, col)! >= Number(val) : op === 'lte' ? num(r, col)! <= Number(val) : false);
        };
        const alt = parti.map((p) => {
          const m = p.match(/^and\((.*)\)$/);
          const cs = (m ? m[1].split(',') : [p]).map(cond);
          return (r: Riga) => cs.every((f) => f(r));
        });
        filtri.push((r) => alt.some((f) => f(r)));
        return c;
      };
      c.then = (ok: (r: unknown) => unknown) =>
        Promise.resolve({ data: tabella === 'seller_public_profiles' ? righe.filter((r) => filtri.every((f) => f(r))) : [], error: null }).then(ok);
      return c;
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  };
}

describe('R08-011 — i negozi senza coordinate non spariscono con la posizione', () => {
  it('con la posizione data, il negozio senza coordinate arriva e l\'avviso «senza posizione» ha il numero giusto', async () => {
    const righe = [
      { id: 'vicino', store_name: 'Vicino', store_lat: 45.051, store_lng: 9.691 },
      { id: 'lontano', store_name: 'Lontano', store_lat: 41.9, store_lng: 12.5 },
      { id: 'senza', store_name: 'Senza coordinate', store_lat: null, store_lng: null },
    ];
    const { esito } = await leggiConPosizione(clienteFedele(righe));
    const ids = (esito.stores as Array<{ id: string }>).map((x) => x.id);
    expect(ids).toContain('vicino');
    expect(ids).not.toContain('lontano');
    expect(ids, 'il negozio senza coordinate non arriva, e non si puo contare').toContain('senza');

    const mod = await monta('app/near/page.tsx');
    g.__DATI_QUERY__ = esito;
    Object.defineProperty(window.navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: 45.05, longitude: 9.69 } }) },
    });
    const s = accendi(mod.default, {});
    await attendi();
    const bottone = [...s.radice.querySelectorAll('button')].find((b) => b.textContent?.includes('Ordina per vicinanza'))!;
    s.agisci(() => clicca(bottone));
    await attendi();
    expect(s.radice.textContent).toMatch(/1 negozio non ha ancora la posizione sulla mappa/);
    s.smonta();
  }, 60000);
});

