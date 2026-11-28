/**
 * onda3 R17-003 — CHI CANCELLA L'ACCOUNT DA NEGOZIO O DA FATTORINO LASCIAVA APERTO IL CONTO STRIPE
 * COLLEGATO, E NESSUNO LO SAPEVA.
 *
 * Dal 5/11 il codice del conto collegato si annota nel registro delle azioni prima del passo
 * irreversibile (il codice non si perde più), ma il conto non si chiude da qui (scelta scritta: il
 * saldo non vede i pagamenti trattenuti dalla piattaforma) e nessuna pagina diceva a qualcuno di
 * chiuderlo. Adesso ogni amministratore riceve nella campanella il codice del conto e cosa fare, una
 * volta per conto. La chiusura automatica resta una scelta di Nicola.
 *
 * La pipeline vera (cancellaAccount) sopra il database finto in memoria; Stripe spento.
 */
import { describe, it, expect, vi } from 'vitest';
import { fintoGiroNotturno, type Guasto } from './aiuti/finto-giro-notturno';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() },
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => false,
  getStripe: () => {
    throw new Error('Stripe vero: mai nelle prove');
  },
}));

import { cancellaAccount } from '@/lib/account/cancellazione';

const IL_FORNO = 'f1700300-0000-4000-8000-000000000001';

function ilMondo(guasti: Guasto[] = []) {
  return fintoGiroNotturno({
    chiaviUniche: true,
    guasti,
    tabelle: {
      profiles: [
        { id: 'admin-1', role: 'admin' },
        { id: 'admin-2', role: 'admin' },
        { id: IL_FORNO, role: 'seller', stripe_customer_id: null, stripe_account_id: 'acct_1Forno' },
      ],
      audit_logs: [],
      notifications: [],
      cod_reconciliations: [],
      orders: [],
    },
  });
}

const avvisiDelConto = (m: ReturnType<typeof fintoGiroNotturno>) =>
  m.righe('notifications').filter((n) => String(n.body ?? '').includes('acct_1Forno'));

describe('onda3 R17-003 · il conto Stripe collegato da chiudere lo sanno gli amministratori', () => {
  it('cancellato il negozio, ogni amministratore riceve il codice del conto e cosa fare', async () => {
    const m = ilMondo();

    const esito = await cancellaAccount(m.admin as never, IL_FORNO);

    expect(esito.ok).toBe(true);
    // Il registro delle azioni resta la traccia che conta.
    expect(m.righe('audit_logs').filter((r) => r.action === 'account.cancellazione.conto_stripe_da_chiudere')).toHaveLength(1);
    const avvisi = avvisiDelConto(m);
    expect(avvisi.map((a) => a.user_id).sort(), 'il conto resta aperto e nessuno lo sa').toEqual(['admin-1', 'admin-2']);
    for (const a of avvisi) {
      expect(a.category).toBe('system');
      expect(a.link).toBe('/admin/payouts');
      expect(String(a.body)).toMatch(/chiudilo/);
    }
  });

  it('una cancellazione ripetuta (la notte dopo, due clic) non scrive un secondo avviso', async () => {
    const m = ilMondo();

    await cancellaAccount(m.admin as never, IL_FORNO);
    await cancellaAccount(m.admin as never, IL_FORNO);

    expect(avvisiDelConto(m)).toHaveLength(2);
  });

  it('se l’avviso non si scrive la cancellazione va avanti: il codice è nel registro delle azioni', async () => {
    const m = ilMondo([{ tabella: 'notifications', azione: 'insert', messaggio: 'permission denied for table notifications' }]);

    const esito = await cancellaAccount(m.admin as never, IL_FORNO);

    expect(esito.ok).toBe(true);
    expect(m.righe('audit_logs').filter((r) => r.action === 'account.cancellazione.conto_stripe_da_chiudere')).toHaveLength(1);
    expect(avvisiDelConto(m)).toHaveLength(0);
  });

  it('chi non ha un conto collegato non fa scrivere nessun avviso', async () => {
    const m = ilMondo();
    (m.db.profiles.find((p) => p.id === IL_FORNO) as Record<string, unknown>).stripe_account_id = null;

    await cancellaAccount(m.admin as never, IL_FORNO);

    expect(m.righe('notifications')).toHaveLength(0);
  });
});
