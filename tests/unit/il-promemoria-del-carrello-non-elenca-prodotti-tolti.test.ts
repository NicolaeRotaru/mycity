import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 11/12/2026 — Il promemoria del carrello abbandonato non elenca merce che non vendiamo più.
 *
 * `cart_data` è la fotografia del carrello di quando è stato lasciato. L'11/12, 4 dei 5
 * carrelli abbandonati ancora senza email contenevano un prodotto la cui riga in `products`
 * non c'è più (per esempio il miele d'acacia da 8,50 €). Il giro passava `cart_data` così
 * com'era al modello dell'email: il cliente avrebbe letto «hai dimenticato questo» per un
 * prodotto che non si può comprare, e un carrello fatto solo di prodotti spariti riceveva
 * l'email lo stesso. Id e nomi qui sotto sono finti.
 */

vi.mock('@/lib/tempo-piacenza', async (orig) => ({ ...(await orig<object>()), oraPiacenza: () => 12 }));
vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (h: (r: unknown) => unknown) => (r: unknown) => h(r) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), spesa: vi.fn() } }));

const stato = vi.hoisted(() => ({
  carrelli: [] as Array<Record<string, unknown>>,
  prodotti: [] as Array<{ id: string; status: string }>,
  erroreProdotti: null as { message: string } | null,
  email: [] as Array<{ to: string; html: string; text?: string }>,
  scritture: [] as Array<{ valori: Record<string, unknown>; filtri: string[] }>,
}));

vi.mock('@/lib/email/client', () => ({
  sendEmail: vi.fn(async (m: { to: string; html: string; text?: string }) => {
    stato.email.push(m);
    return { ok: true, id: 'm' };
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    rpc: async (nome: string) => {
      if (nome === 'list_abandoned_carts_to_recover') return { data: stato.carrelli, error: null };
      return { data: true, error: null };
    },
    from: (tabella: string) => {
      const filtri: string[] = [];
      let valori: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        select: () => q,
        delete: () => q,
        update: (v: Record<string, unknown>) => { valori = v; return q; },
        in: async () => {
          if (tabella === 'profiles') return { data: [{ id: 'u1', email_marketing: true }], error: null };
          if (tabella === 'products') {
            return stato.erroreProdotti ? { data: null, error: stato.erroreProdotti } : { data: stato.prodotti, error: null };
          }
          return { data: [], error: null };
        },
        eq: (c: string, v: unknown) => (filtri.push(`eq:${c}=${String(v)}`), q),
        is: (c: string, v: unknown) => (filtri.push(`is:${c}=${String(v)}`), q),
        lt: (c: string, v: unknown) => (filtri.push(`lt:${c}=${String(v)}`), q),
        maybeSingle: async () => {
          if (tabella === 'abandoned_carts' && valori) stato.scritture.push({ valori, filtri: [...filtri] });
          return { data: { user_id: 'u1' }, error: null };
        },
        then: (ok: (x: unknown) => unknown) => {
          if (tabella === 'abandoned_carts' && valori) stato.scritture.push({ valori, filtri: [...filtri] });
          return Promise.resolve({ data: [], error: null }).then(ok);
        },
      });
      return q;
    },
  }),
}));

const ULTIMA = '2026-12-11T09:00:00.000000+00:00';
const VIVO = { id: 'prod-vivo', name: 'Pane di grano duro', quantity: 1, price: 4 };
const SPARITO = { id: 'prod-sparito', name: 'Miele di acacia', quantity: 2, price: 8.5 };

async function giro() {
  const { POST } = await import('@/app/api/cron/abandoned-carts/route');
  const res = await (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/cron/abandoned-carts', { method: 'POST' }),
  );
  return res.json();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T15:00:00+01:00'));
  stato.email = [];
  stato.scritture = [];
  stato.erroreProdotti = null;
  stato.prodotti = [{ id: 'prod-vivo', status: 'available' }];
  return () => vi.useRealTimers();
});

describe('il promemoria del carrello elenca solo i prodotti che si vendono ancora', () => {
  it('un prodotto vivo e uno tolto: l email parte ed elenca solo quello vivo', async () => {
    stato.carrelli = [{ user_id: 'u1', email: 'u1@example.it', full_name: null, cart_data: [VIVO, SPARITO], cart_total: 21, last_activity: ULTIMA }];
    const res = await giro();
    expect(res.sent).toBe(1);
    expect(stato.email).toHaveLength(1);
    const testo = `${stato.email[0].html}\n${stato.email[0].text ?? ''}`;
    expect(testo).toContain('Pane di grano duro');
    expect(testo, 'l email elenca un prodotto che non vendiamo più').not.toContain('Miele di acacia');
  });

  it('solo prodotti tolti: nessuna email, il carrello si chiude col segno «senza email»', async () => {
    stato.carrelli = [{ user_id: 'u1', email: 'u1@example.it', full_name: null, cart_data: [SPARITO], cart_total: 17, last_activity: ULTIMA }];
    const res = await giro();
    expect(stato.email, 'è partita un email per un carrello di soli prodotti spariti').toHaveLength(0);
    expect(res.sent).toBe(0);
    const segno = stato.scritture.find((s) => 'recovery_email_sent_at' in s.valori);
    expect(segno?.valori.recovery_email_sent_at).toBe(ULTIMA);
    expect(segno?.filtri).toEqual(expect.arrayContaining(['eq:user_id=u1', `eq:last_activity=${ULTIMA}`, 'is:recovery_email_sent_at=null']));
  });

  it('prodotto ancora a catalogo ma non in vendita (status diverso da available): non si elenca', async () => {
    stato.prodotti = [{ id: 'prod-vivo', status: 'available' }, { id: 'prod-sparito', status: 'draft' }];
    stato.carrelli = [{ user_id: 'u1', email: 'u1@example.it', full_name: null, cart_data: [VIVO, SPARITO], cart_total: 21, last_activity: ULTIMA }];
    await giro();
    expect(stato.email).toHaveLength(1);
    expect(stato.email[0].html).not.toContain('Miele di acacia');
  });

  it('se i prodotti non si leggono: nessuna email in questo giro, un errore contato, carrello non toccato', async () => {
    stato.erroreProdotti = { message: 'timeout' };
    stato.carrelli = [{ user_id: 'u1', email: 'u1@example.it', full_name: null, cart_data: [VIVO, SPARITO], cart_total: 21, last_activity: ULTIMA }];
    const res = await giro();
    expect(stato.email).toHaveLength(0);
    expect(res.sent).toBe(0);
    expect(res.errors).toBe(1);
    expect(stato.scritture.filter((s) => 'recovery_email_sent_at' in s.valori)).toEqual([]);
  });
});
