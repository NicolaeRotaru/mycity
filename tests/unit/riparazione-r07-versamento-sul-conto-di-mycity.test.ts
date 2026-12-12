import { describe, it, expect, vi, beforeEach } from 'vitest';
import type Stripe from 'stripe';

/**
 * 11/12/2026 — SE FALLISCE IL VERSAMENTO DI STRIPE SUL CONTO DI MYCITY, L'AVVISO
 * PARLAVA DEL BONIFICO DI UN NEGOZIO SCONOSCIUTO.
 *
 * Un `payout.failed` senza conto collegato (`event.account` vuoto) viene dal
 * conto Stripe di MyCity stessa: è il versamento del saldo di MyCity sulla sua
 * banca. L'avviso agli amministratori diceva «Bonifico al negozio rifiutato» e
 * «un negozio non riconosciuto», e mandava a cercare su Stripe un negoziante
 * che non esiste. Queste prove diventano rosse se l'avviso torna a parlare di
 * un negozio, o se per quel versamento si scrive a qualcuno che non è un
 * amministratore. Un versamento di un negozio deve andare come prima.
 */

type Riga = Record<string, unknown>;
type Notifica = { user_id: string; title: string; body: string; category?: string; link?: string };

const mondo: {
  profili: Riga[];
  notifiche: Notifica[];
  letture: Array<{ tabella: string; colonna: string; valore: unknown }>;
  tabelleScritte: string[];
} = { profili: [], notifiche: [], letture: [], tabelleScritte: [] };

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() },
}));
vi.mock('@/lib/stripe/payout', () => ({ applyConnectAccountStatus: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => ({
      select: (_c: string) => ({
        eq: (colonna: string, valore: unknown) => {
          mondo.letture.push({ tabella, colonna, valore });
          const righe = tabella === 'profiles' ? mondo.profili.filter((p) => p[colonna] === valore) : [];
          const risposta = { data: righe, error: null };
          return Object.assign(Promise.resolve(risposta), { limit: async () => risposta });
        },
      }),
      insert: async (riga: Notifica | Notifica[]) => {
        mondo.tabelleScritte.push(tabella);
        if (tabella === 'notifications') {
          for (const n of Array.isArray(riga) ? riga : [riga]) mondo.notifiche.push(n);
        }
        return { error: null };
      },
      update: () => {
        mondo.tabelleScritte.push(tabella);
        return { eq: async () => ({ data: null, error: null, count: 0 }) };
      },
      upsert: async () => {
        mondo.tabelleScritte.push(tabella);
        return { error: null };
      },
    }),
  }),
}));

import { handlePayoutFailed } from '@/lib/stripe/webhook/trasferimenti';

const AMMINISTRATORE = 'admin-1';
const IL_FORNAIO = 'aaaaaaaa-1111-4111-8111-111111111111';

function versamentoRifiutato(): Stripe.Payout {
  return {
    id: 'po_mycity_1',
    amount: 45000,
    failure_message: 'Il conto indicato non esiste più (account_closed)',
  } as unknown as Stripe.Payout;
}

beforeEach(() => {
  mondo.profili = [
    { id: AMMINISTRATORE, role: 'admin', store_name: null, stripe_account_id: null },
    { id: IL_FORNAIO, role: 'seller', store_name: 'Pane Quotidiano', stripe_account_id: 'acct_fornaio' },
  ];
  mondo.notifiche = [];
  mondo.letture = [];
  mondo.tabelleScritte = [];
});

describe('payout.failed senza conto collegato: è il versamento sul conto di MyCity', () => {
  it.each([null, undefined, ''])('con account %j l avviso parla del conto di MyCity, non di un negozio', async (conto) => {
    await handlePayoutFailed(versamentoRifiutato(), conto as string | null | undefined);

    const allAmministratore = mondo.notifiche.filter((n) => n.user_id === AMMINISTRATORE);
    expect(allAmministratore, 'un solo avviso agli amministratori').toHaveLength(1);
    const avviso = allAmministratore[0];
    const testo = `${avviso.title}\n${avviso.body}`;

    expect(testo, 'l avviso deve dire che è il conto di MyCity').toContain('MyCity');
    expect(avviso.title).not.toMatch(/negozio/i);
    expect(avviso.body, 'non deve parlare di un negozio sconosciuto').not.toMatch(/non riconosciut/i);
    expect(avviso.body, 'nessun negoziante da avvisare').not.toMatch(/negoziante/i);
    // Restano i dati per ritrovarlo su Stripe: codice del bonifico, importo e motivo.
    expect(avviso.body).toContain('po_mycity_1');
    expect(avviso.body).toContain('450,00');
    expect(avviso.body).toContain('account_closed');
    expect(avviso.category).toBe('system');
  });

  it('non cerca nessun negozio e non scrive a nessuno che non sia amministratore', async () => {
    await handlePayoutFailed(versamentoRifiutato(), null);

    expect(
      mondo.letture.filter((l) => l.colonna === 'stripe_account_id'),
      'senza conto collegato non c è un profilo da cercare',
    ).toHaveLength(0);
    expect(mondo.notifiche.filter((n) => n.user_id !== AMMINISTRATORE)).toHaveLength(0);
    // Si scrive solo l'avviso: nessun ordine, nessun profilo, nessuno stato dei versamenti.
    expect(mondo.tabelleScritte.every((t) => t === 'notifications')).toBe(true);
  });
});

describe('payout.failed dal conto di un negozio: come prima', () => {
  it('il negoziante viene avvisato e l avviso agli amministratori lo nomina', async () => {
    await handlePayoutFailed(versamentoRifiutato(), 'acct_fornaio');

    const alNegozio = mondo.notifiche.find((n) => n.user_id === IL_FORNAIO);
    expect(alNegozio?.title).toBe('Il bonifico non è arrivato in banca');
    expect(alNegozio?.link).toBe('/seller/earnings');

    const allAmministratore = mondo.notifiche.find((n) => n.user_id === AMMINISTRATORE);
    expect(allAmministratore?.title).toBe('Bonifico al negozio rifiutato dalla banca');
    expect(allAmministratore?.body).toContain('Pane Quotidiano');
    expect(allAmministratore?.body).not.toContain('MyCity');
  });

  it('un conto collegato che non è nostro resta «non riconosciuto», non diventa MyCity', async () => {
    await handlePayoutFailed(versamentoRifiutato(), 'acct_sconosciuto');

    const allAmministratore = mondo.notifiche.find((n) => n.user_id === AMMINISTRATORE);
    expect(allAmministratore?.title).toBe('Bonifico al negozio rifiutato dalla banca');
    expect(allAmministratore?.body.toLowerCase()).toContain('non riconosciuto');
    expect(allAmministratore?.body).not.toContain('MyCity');
  });
});
