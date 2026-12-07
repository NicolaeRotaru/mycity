import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * ONDATA 10 — IL NEGOZIO CHE NON HA MAI MANDATO LA RICHIESTA NON LEGGE «STIAMO VERIFICANDO».
 *
 * Il portiere ora lascia entrare il negozio non approvato sulla sola
 * /seller/dashboard, dove il layout mostra l'attesa. Ma ogni profilo nasce
 * con approval_status='pending': chi si è appena iscritto come negozio, e non
 * ha mandato niente, atterrava lì e leggeva «Stiamo verificando i dati della
 * tua attività, entro 48 ore». Una promessa su una richiesta che non esiste:
 * il negozio aspetta due giorni e nessuno lo chiama.
 *
 * La causa sotto: il layout decideva su approval_status e rejection_reason,
 * campi che useProfile NON legge (seleziona solo id, role, is_approved, …).
 * In produzione quei campi erano sempre vuoti: ogni negozio non approvato —
 * mai iscritto, in valutazione, rifiutato — vedeva la stessa schermata.
 * Qui la prova li dà nella forma vera: useProfile senza i campi della
 * richiesta, la lettura dedicata del layout con i campi.
 */

type Profilo = Record<string, unknown> | null;
type StatoRichiesta = {
  approval_status: string | null;
  approval_requested_at: string | null;
  rejection_reason?: string | null;
  // 2/12/2026 — I campi che il layout legge per dire cosa manca all'approvazione (app/seller/layout.tsx).
  business_vat_number?: string | null;
  legal_first_name?: string | null;
  legal_last_name?: string | null;
  legal_fiscal_code?: string | null;
  legal_birth_date?: string | null;
  // 07/12/2026 — Nome e posizione: senza, l'approvazione non passa.
  store_name?: string | null;
  store_address?: string | null;
  store_lat?: number | null;
  store_lng?: number | null;
} | null;

let profilo: Profilo = null;
let lettura: { data: StatoRichiesta; isLoading: boolean; isError: boolean } = {
  data: null,
  isLoading: false,
  isError: false,
};

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => '/seller/dashboard' }));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
// 28/11/2026 — Anche le pagine d'attesa stanno nel guscio, col menu ridotto: il menu si legge da `data-menu`.
vi.mock('@/components/seller/SellerShell', () => ({
  default: ({ children, menu }: { children: React.ReactNode; menu?: string }) => (
    <div data-prova="cruscotto" data-menu={menu ?? 'completo'}>{children}</div>
  ),
}));
vi.mock('@/components/seller/SubscriptionBanner', () => ({ SubscriptionBanner: () => null }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({
    profile: profilo,
    isAuthenticated: true,
    isLoading: false,
    isSeller: profilo?.role === 'seller',
    isAdmin: profilo?.role === 'admin',
    isBuyer: profilo?.role === 'buyer',
    isRider: profilo?.role === 'rider',
  }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => lettura,
}));

const { default: SellerLayout } = await import('@/app/seller/layout');

const disegna = () => renderToStaticMarkup(<SellerLayout><p>contenuto</p></SellerLayout>);

beforeEach(() => {
  profilo = null;
  lettura = { data: null, isLoading: false, isError: false };
});

describe('la dashboard del negozio non approvato dice la verità sulla richiesta', () => {
  it('appena iscritto, richiesta mai mandata (forma del collaudo): niente «stiamo verificando», c è il modulo da mandare', () => {
    profilo = { id: 'u-1', role: 'seller', is_approved: false, approval_status: 'pending', approval_requested_at: null };
    lettura = { data: { approval_status: 'pending', approval_requested_at: null }, isLoading: false, isError: false };
    const html = disegna();
    expect(html, 'promettiamo una verifica su una richiesta che non esiste').not.toContain('Stiamo verificando i dati');
    expect(html).toContain('href="/sell"');
    expect(html).toContain('Invia la richiesta');
    // 28/11/2026 — Dentro il guscio, col solo riquadro dell'account (Nicola: «in tutti i profili dei venditori»).
    expect(html).toContain('data-menu="solo_account"');
  });

  it('forma vera di produzione (useProfile senza i campi della richiesta), mai mandata: niente «stiamo verificando»', () => {
    profilo = { id: 'u-1', role: 'seller', is_approved: false };
    lettura = { data: { approval_status: 'pending', approval_requested_at: null }, isLoading: false, isError: false };
    expect(disegna()).not.toContain('Stiamo verificando i dati');
  });

  it('richiesta mandata davvero, con tutto quello che serve: vede l attesa', () => {
    profilo = { id: 'u-1', role: 'seller', is_approved: false };
    lettura = {
      data: {
        approval_status: 'pending', approval_requested_at: '2026-10-20T10:00:00Z',
        // 2/12/2026 — Partita IVA e chi firma scritti: è il negozio che si può approvare.
        business_vat_number: '01234567897', legal_first_name: 'Anna', legal_last_name: 'Rossi',
        legal_fiscal_code: 'RSSNNA80A41G535X', legal_birth_date: '1980-01-01',
        // 07/12/2026 — E nome e posizione: senza, l'approvazione non passa.
        store_name: 'Bar Roma', store_address: 'Via Roma 1, 29121 Piacenza', store_lat: 45.0526, store_lng: 9.693,
      },
      isLoading: false,
      isError: false,
    };
    const html = disegna();
    expect(html).toContain('Stiamo verificando i dati');
    expect(html).toContain('data-menu="in_verifica"');
    expect(html).not.toContain('ci manca');
  });

  // 2/12/2026 — Il titolare entrato dal link del preventivo non ha scritto niente: «stiamo verificando, entro
  // 48 ore» sarebbe falso. Legge cosa manca e dove lo scrive.
  it('richiesta mandata ma senza partita IVA né chi firma: legge cosa manca, non «stiamo verificando»', () => {
    profilo = { id: 'u-1', role: 'seller', is_approved: false };
    lettura = { data: { approval_status: 'pending', approval_requested_at: '2026-11-30T13:35:00Z' }, isLoading: false, isError: false };
    const html = disegna();
    expect(html).not.toContain('Stiamo verificando i dati');
    expect(html).toContain('ci manca la partita IVA, i dati di chi firma');
    expect(html).toContain('La partita IVA e i dati di chi firma li scrivi in');
    expect(html).toContain('href="/seller/profile"');
  });

  // 07/12/2026 (collaudo) — Iscritto con le sole spunte, ha scritto partita IVA e chi firma come gli chiedeva la
  // pagina, ed è stato approvato senza nome: i prodotti in vetrina e nessuna pagina del negozio.
  it('partita IVA e chi firma ci sono, nome e posizione no: lo dice, e manda a «Modifica richiesta»', () => {
    profilo = { id: 'u-1', role: 'seller', is_approved: false };
    lettura = {
      data: {
        approval_status: 'pending', approval_requested_at: '2026-12-07T12:00:00Z',
        business_vat_number: '01234567897', legal_first_name: 'Anna', legal_last_name: 'Rossi',
        legal_fiscal_code: 'RSSNNA80A41G535X', legal_birth_date: '1980-01-01',
      },
      isLoading: false,
      isError: false,
    };
    const html = disegna();
    expect(html).not.toContain('Stiamo verificando i dati');
    expect(html).toContain('ci manca il nome del negozio e la posizione del negozio');
    expect(html).toMatch(/Il nome e la posizione li scrivi con <a[^>]*href="\/sell"[^>]*>«Modifica richiesta»<\/a>/);
    expect(html).not.toContain('li scrivi in');
  });

  it('richiesta rifiutata, useProfile senza approval_status: vede il rifiuto col motivo, non l attesa', () => {
    profilo = { id: 'u-1', role: 'seller', is_approved: false };
    lettura = {
      data: { approval_status: 'rejected', approval_requested_at: '2026-10-20T10:00:00Z', rejection_reason: 'Partita IVA non valida' },
      isLoading: false,
      isError: false,
    };
    const html = disegna();
    expect(html).toContain('Richiesta non approvata');
    expect(html).toContain('Partita IVA non valida');
    expect(html).not.toContain('Stiamo verificando i dati');
  });

  it('lettura dello stato fallita: non si promette la verifica (lato severo)', () => {
    profilo = { id: 'u-1', role: 'seller', is_approved: false };
    lettura = { data: null, isLoading: false, isError: true };
    const html = disegna();
    expect(html).not.toContain('Stiamo verificando i dati');
    expect(html).toContain('href="/sell"');
  });

  it('negozio approvato: entra nel cruscotto, la lettura dello stato non conta', () => {
    profilo = { id: 'u-1', role: 'seller', is_approved: true };
    lettura = { data: null, isLoading: true, isError: false };
    const html = disegna();
    expect(html).toContain('data-prova="cruscotto"');
    expect(html).toContain('contenuto');
  });
});

/**
 * 5/11/2026 (S04, scheda 2125) — Il negozio sospeso: se il guscio della dashboard tornasse a
 * considerarlo «non sospeso», le prove di prima restavano verdi. Deve vedere la sospensione, e non
 * il cruscotto per vendere.
 */
describe('la dashboard del negozio sospeso', () => {
  it('dice che il negozio è sospeso e non apre il cruscotto', () => {
    profilo = { id: 'u-2', role: 'seller', is_approved: false, approval_status: 'suspended', approval_requested_at: '2026-10-01T10:00:00Z' };
    lettura = { data: { approval_status: 'suspended', approval_requested_at: '2026-10-01T10:00:00Z' }, isLoading: false, isError: false };
    const html = disegna();
    expect(html).toContain('Negozio temporaneamente sospeso');
    // Il guscio c'è (28/11/2026: il riquadro dell'account in fondo), ma senza le voci per vendere.
    expect(html).not.toContain('data-menu="completo"');
    expect(html).toContain('data-menu="solo_account"');
    expect(html).not.toContain('Stiamo verificando i dati');
  });
});
