/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * LA PAGINA «SITO WEB» COL PULSANTE «GENERA IL MIO SITO» — sesto collaudo (10/12/2026).
 *
 * Prova del collaudatore 5-B portata nel repo (pagina-col-sito-del-pulsante), più i casi vicini di questo giro.
 * Si monta la pagina vera (app/seller/servizi/[servizio]/page.tsx) con la vetrina di un negozio SENZA sito suo (il
 * negozio per cui il pulsante esiste) e lo stato del pulsante come lo manda la rotta. Una persona legge tutta la
 * pagina, non solo il riquadro: le frasi non devono dire il contrario l'una dell'altra. Ogni caso è rosso senza la cura:
 *  · M1: col sito del pulsante online la pagina non dice anche «non ha ancora un sito web suo», né mostra la bozza
 *    finta con l'indirizzo suggerito;
 *  · grave 2: sotto il pulsante che mette il sito online subito, la bozza dell'AD non promette «niente va online
 *    senza il tuo sì» (la bozza dell'AD non la pubblica niente: è un'anteprima, e lo dice);
 *  · B-m6: chi non può premere legge perché anche se la vetrina ha un sito suo, o non si legge;
 *  · B-m7: col sito dall'ordine e la lettura del lavoro caduta, il riquadro non dice «lo trovi in questa pagina».
 */

const stato = vi.hoisted(() => ({
  preventivo: null as unknown,
  preventivoGuasto: false,
  sito: {} as Record<string, unknown>,
  bozza: null as unknown,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/seller/servizi/sito-web',
  useParams: () => ({ servizio: 'sito-web' }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: readonly unknown[] }) => {
    if (o.queryKey[1] === 'preventivo-agenzia') {
      return stato.preventivoGuasto
        ? { data: undefined, isLoading: false, isError: true, refetch: () => undefined }
        : { data: stato.preventivo, isLoading: false, isError: false, refetch: () => undefined };
    }
    if (o.queryKey[1] === 'bozza-sito-ad') return { data: stato.bozza, isLoading: false };
    // La lettura del lavoro consegnato e dell'ordine: caduta (`retry: false`), resta la pagina di sempre.
    if (o.queryKey[1] === 'lavoro-consegnato') return { data: undefined, isLoading: false, isError: true };
    if (o.queryKey[1] === 'sito-generato') {
      return {
        data: {
          errore: null,
          stato: {
            acceso: true, puoGenerare: true, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
            motivo: null, abbonato: false, pagine: 5, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 },
            ...stato.sito,
          },
        },
        isLoading: false,
        isError: false,
      };
    }
    return { data: undefined, isLoading: false };
  },
  useMutation: () => ({ mutate: () => undefined, isPending: false }),
  useQueryClient: () => ({ setQueryData: () => undefined, invalidateQueries: () => undefined }),
}));
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}), rpc: async () => ({ data: null }) } }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({
    profile: { id: 's-1', role: 'seller', store_name: 'Pane Quotidiano', is_approved: true },
    userEmail: 'p@p.it', isAuthenticated: true, isSeller: true,
  }),
}));
vi.mock('@/components/hooks/useBottomSheetA11y', () => ({ useBottomSheetA11y: () => undefined }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));

import { costruisciPreventivo, leggiImpostazioniAgenzia } from '@/lib/agenzia/preventivo';
import { FRASI } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import PaginaDelServizio from '@/app/seller/servizi/[servizio]/page';

const accesi: Root[] = [];
async function monta() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(createElement(PaginaDelServizio)); });
  return radice;
}

/** La vetrina di Pane Quotidiano: senza un sito suo (il negozio per cui il pulsante esiste), o col suo sito. */
const vetrina = (website?: string) => costruisciPreventivo({
  idAttivita: 'a1b2c3', nomeAttivita: 'Pane Quotidiano', tipoAttivita: 'negozio',
  dati: { storeLogo: null, storeMedia: [{ type: 'image', url: 'https://x/1.jpg' }], prodotti: [{ images: ['a.jpg'] }], socials: { instagram: 'pane', ...(website ? { website } : {}) } },
  impostazioni: leggiImpostazioniAgenzia({}), adesso: new Date('2026-12-10T10:00:00Z'), attivo: null,
});

const testoBozza = 'Un forno di quartiere a Piacenza, con il pane fatto ogni mattina e i dolci della tradizione.';
const bozzaDellAd = {
  tipo: 'bozza-sito', id_attivita: '0de1905e-1111-4111-8111-111111111111', scritta_il: '2026-12-01T10:00:00+01:00',
  sezioni: {
    chi_siamo: { testo: testoBozza, stato: 'da_confermare' },
    cosa_offriamo: { testo: testoBozza, stato: 'da_confermare' },
    dove_siamo: { testo: testoBozza, stato: 'da_confermare' },
    contatti: { testo: testoBozza, stato: 'da_confermare' },
  },
};

const INDIRIZZO = 'https://www.mycity-marketplace.com/sito/pane-quotidiano-a1b2c3';

beforeEach(() => { stato.preventivo = vetrina(); stato.preventivoGuasto = false; stato.sito = {}; stato.bozza = null; });
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

describe('M1 — col sito del pulsante online la pagina non dice anche «non hai un sito»', () => {
  it('sito del pulsante ONLINE e vetrina senza sito suo: niente «non ha ancora un sito web suo», niente bozza finta col dominio suggerito', async () => {
    stato.sito = { stato: 'pronto', online: true, indirizzo: INDIRIZZO, onlineDal: '2026-12-10T09:00:00Z', conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, provatiOggi: 1, tettoOggi: 3 } };
    const r = await monta();
    const testo = r.textContent ?? '';
    expect(testo, 'controprova: il riquadro dice che il sito è online').toContain('Il tuo sito è online');
    expect(testo, 'la pagina dice «sito online» e, sotto, «non hai ancora un sito»').not.toContain('non ha ancora un sito web suo');
    expect(testo).not.toContain('Perché te lo proponiamo');
    expect(r.querySelector('section[aria-label="La bozza del tuo sito"]'), 'la bozza finta col dominio suggerito sotto il sito vero').toBeNull();
    expect(testo).toContain('Se vuoi rifarlo, lo fai dal riquadro qui sopra.');
    expect(testo, '«dalla tua vetrina» non è vero: il sito è del pulsante').not.toContain('Dalla tua vetrina risulta a posto');
  });

  it('controprova: mentre l’AD scrive (nessun sito online) la pagina resta quella di chi un sito non ce l’ha', async () => {
    stato.sito = { stato: 'in_corso' };
    const r = await monta();
    expect(r.textContent).toContain('non ha ancora un sito web suo');
  });
});

describe('grave 2 — la bozza dell’AD non promette quello che il pulsante non fa', () => {
  it('prima di premere, con la bozza dell’AD: niente «niente va online senza il tuo sì» sotto il pulsante che lo mette online subito', async () => {
    stato.bozza = bozzaDellAd;
    const r = await monta();
    const testo = r.textContent ?? '';
    expect(r.querySelector('[data-testid="genera-il-sito"]'), 'controprova: il riquadro del pulsante c’è').not.toBeNull();
    expect(testo).toContain('lo mettiamo online appena è pronto');
    expect(testo, 'due promesse opposte sulla stessa pagina').not.toContain('niente va online senza il tuo sì');
    expect(testo).not.toContain('prima che il sito vada online');
    // Quello che è vero: la bozza è un'anteprima, e il sito che va online è quello del pulsante.
    expect(testo).toContain('Da sola non va online.');
    expect(testo).toContain('Il sito che va online è un altro: quello che scriviamo quando premi il pulsante qui sopra');
  });

  it('con la bozza dell’AD e senza il riquadro (pulsante non ancora acceso): la bozza non parla di un pulsante che non c’è', async () => {
    stato.bozza = bozzaDellAd;
    stato.sito = { acceso: false, puoGenerare: false };
    const r = await monta();
    const testo = r.textContent ?? '';
    expect(r.querySelector('[data-testid="genera-il-sito"]')).toBeNull();
    expect(testo).toContain('Da sola non va online.');
    expect(testo).not.toContain('pulsante qui sopra');
    expect(testo).not.toContain('niente va online senza il tuo sì');
  });
});

describe('B-m6 — chi non può premere legge perché, anche se la vetrina ha un sito suo o non si legge', () => {
  it('vetrina col sito suo, negozio in verifica: il motivo si legge', async () => {
    stato.preventivo = vetrina('https://www.panequotidiano.it');
    stato.sito = { puoGenerare: false, perche: FRASI.nonApprovato };
    const r = await monta();
    expect(r.textContent, 'controprova: la vetrina risulta a posto').toContain('Questo ce l');
    expect(r.querySelector('[data-testid="genera-il-sito-perche"]')?.textContent).toContain(FRASI.nonApprovato);
  });

  it('vetrina che non si legge, negozio in verifica: il motivo si legge', async () => {
    stato.preventivoGuasto = true;
    stato.sito = { puoGenerare: false, perche: FRASI.nonApprovato };
    const r = await monta();
    expect(r.textContent, 'controprova: la vetrina non si legge').toContain('Non sono riuscito a leggere la tua vetrina');
    expect(r.querySelector('[data-testid="genera-il-sito-perche"]')?.textContent).toContain(FRASI.nonApprovato);
  });
});

describe('B-m7 — col sito dall’ordine e il lavoro che non si legge, il riquadro non manda a cercarlo qui', () => {
  it('il motivo dice che il sito lo facciamo con l’abbonamento, non «lo trovi in questa pagina»', async () => {
    stato.sito = { puoGenerare: false, perche: FRASI.dallOrdine };
    const r = await monta();
    const perche = r.querySelector('[data-testid="genera-il-sito-perche"]')?.textContent ?? '';
    expect(perche, 'controprova: il riquadro dice perché').toContain('lo prepariamo noi, insieme al tuo abbonamento');
    expect(perche).not.toContain('in questa pagina');
  });
});
