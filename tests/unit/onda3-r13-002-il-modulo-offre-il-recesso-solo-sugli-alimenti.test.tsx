/**
 * @vitest-environment jsdom
 */
/**
 * 28/11/2026 (R13-002, onda 3) — IL MODULO OFFRE «ESCLUSO DAL RECESSO» SOLO SU UN ALIMENTO.
 *
 * La spunta compariva con la sola condizione `recessoSegnabile` (la colonna esiste), senza
 * guardare la categoria: una merceria poteva spuntarla su un maglione. Ora si vede solo se il
 * prodotto sta sotto Alimentari, e un maglione spuntato da prima si salva recedibile.
 * Il modulo è quello VERO, compilato e montato.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { monta, nomeAccessibile } from './aiuti/monta-componente';
import { accendi, attendi, clicca } from './aiuti/schermo';

type Riga = Record<string, unknown>;

afterEach(() => {
  document.body.innerHTML = '';
});

const CATEGORIE = [
  { id: 'cat-alimentari', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'cat-dispensa', name: 'Dispensa', slug: 'alimentari-dispensa', parent_id: 'cat-alimentari' },
  { id: 'cat-abbigliamento', name: 'Abbigliamento', slug: 'abbigliamento', parent_id: null },
];

function prodotto(extra: Riga = {}): Riga {
  return {
    name: 'Maglione di lana',
    description: 'Maglione girocollo in lana merino, fatto a mano.',
    price: 60,
    stock: 3,
    category_id: 'cat-abbigliamento',
    images: ['https://mycity.test/maglione.jpg'],
    attributes: {},
    tags: [],
    status: 'available',
    ...extra,
  };
}

async function apri(initialValues: Riga) {
  const mod = await monta('components/seller/ProductForm.tsx');
  const inviati: Riga[] = [];
  const s = accendi(mod.default, {
    mode: 'edit',
    categories: CATEGORIE,
    initialValues,
    onSubmit: (payload: Riga) => inviati.push(payload),
    sellerOffersExpress: false,
    productId: 'p-1',
    recessoSegnabile: true,
  });
  await attendi();
  await attendi();
  const spunta = () =>
    Array.from(s.radice.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find((i) =>
      /escluso dal recesso/i.test(nomeAccessibile(i)),
    ) ?? null;
  const salva = async () => {
    const b = Array.from(s.radice.querySelectorAll('button')).find((x) => (x.textContent ?? '').includes('Salva modifiche'));
    if (!b) throw new Error('manca «Salva modifiche»');
    s.agisci(() => clicca(b));
    for (let i = 0; i < 15 && inviati.length === 0; i++) await attendi();
  };
  return { s, spunta, salva, inviati };
}

describe('R13-002 · la spunta «escluso dal recesso» segue la categoria', () => {
  it('IL CASO CHE ROMPEVA — sul maglione (Abbigliamento) la spunta non c\'è', async () => {
    const m = await apri(prodotto());
    expect(m.spunta(), 'la merceria può spuntare «escluso dal recesso» sul maglione').toBeNull();
    m.s.smonta();
  }, 60000);

  it('IL CASO CHE ROMPEVA — un maglione spuntato da prima si salva recedibile', async () => {
    const m = await apri(prodotto({ nonRecedibile: true }));
    await m.salva();
    expect(m.inviati).toHaveLength(1);
    expect(m.inviati[0].non_recedibile, 'il maglione resta escluso dal recesso').toBe(false);
    m.s.smonta();
  }, 60000);

  it('controprova: su un alimento (Dispensa, sotto Alimentari) la spunta c\'è e si salva', async () => {
    const m = await apri(prodotto({ name: 'Torta di compleanno', description: 'Pan di spagna e crema, su ordinazione.', category_id: 'cat-dispensa', attributes: { allergeni: 'Glutine, uova, latte', ingredienti: 'Farina, uova, latte, zucchero' } }));
    const el = m.spunta();
    expect(el).not.toBeNull();
    m.s.agisci(() => clicca(el!));
    await m.salva();
    expect(m.inviati).toHaveLength(1);
    expect(m.inviati[0].non_recedibile).toBe(true);
    m.s.smonta();
  }, 60000);
});
