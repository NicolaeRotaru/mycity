import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R16-004 (onda 3) — «KYC inviato, verifica in corso», e poi niente lo chiudeva più.
 *
 * In produzione, senza Onfido, /api/kyc/start-check scrive `kyc_provider_status = 'PENDING'` con un id
 * «manual_…»: la verifica la fa una persona, con «Approva» o «Rifiuta» nel pannello
 * (app/api/admin/users/[id]/moderate/route.ts). Ma la rotta scriveva solo l'approvazione e lo stato
 * della verifica restava PENDING per sempre. Adesso la decisione lo chiude, con una scrittura
 * condizionata: solo una revisione manuale ancora in attesa, mai una di Onfido né una già chiusa.
 *
 * Il finto database applica davvero i filtri dell'update (eq, is, like) alla riga, come Postgres.
 * Dati finti: nessuna persona vera.
 */

type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  notifiche: [] as Record<string, unknown>[],
  /** Un update che il database rifiuta se tocca questa colonna. */
  rifiutaColonna: null as string | null,
}));

vi.mock('@/lib/audit', () => ({ writeAudit: async () => {} }));
vi.mock('@/lib/email/client', () => ({ sendEmail: async () => ({ ok: true, id: 'm' }) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (h: (c: unknown) => unknown) => async (req: Request) =>
    h({ req, user: { id: 'admin-1' }, params: { id: 'fattorino-1' } }),
}));

/** LIKE di Postgres: `%` qualunque sequenza, `_` un carattere qualunque. */
function comeLike(valore: unknown, schema: string): boolean {
  if (typeof valore !== 'string') return false;
  const re = schema.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${re}$`, 's').test(valore);
}

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'fattorino@example.com' } } }) } },
    from: (t: string) => {
      if (t === 'profiles') {
        return {
          select: () => ({ eq: () => ({ single: async () => ({ data: db.profilo ? { ...db.profilo } : null, error: null }) }) }),
          update: (patch: Riga) => {
            const filtri: Array<(r: Riga) => boolean> = [];
            const b: Record<string, unknown> = {
              eq: (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return b; },
              is: (c: string, v: unknown) => { filtri.push((r) => (r[c] ?? null) === v); return b; },
              like: (c: string, v: string) => { filtri.push((r) => comeLike(r[c], v)); return b; },
              then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
                if (db.rifiutaColonna && db.rifiutaColonna in patch) {
                  return Promise.resolve({ error: { message: 'scrittura rifiutata', code: '57014' }, count: null }).then(ok, ko);
                }
                const r = db.profilo;
                const tocca = !!r && filtri.every((f) => f(r));
                if (tocca) db.profilo = { ...r, ...patch };
                return Promise.resolve({ error: null, count: tocca ? 1 : 0 }).then(ok, ko);
              },
            };
            return b;
          },
        };
      }
      return { insert: async (r: Riga) => { db.notifiche.push(r); return { error: null }; } };
    },
  }),
}));

import { POST } from '@/app/api/admin/users/[id]/moderate/route';
const MODERA = POST as unknown as (r: Request) => Promise<Response>;

function modera(action: string, reason?: string) {
  return MODERA(new Request('http://x', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(reason ? { action, reason } : { action }),
  }));
}

/** Un fattorino in scooter con tutti i documenti, in attesa di approvazione, verifica manuale inviata. */
const FATTORINO = {
  id: 'fattorino-1', role: 'rider', store_name: null, full_name: 'Fattorino di prova', legal_birth_date: '1990-01-01',
  approval_status: 'pending', approved_by: null,
  legal_first_name: 'Prova', legal_last_name: 'Fattorino',
  kyc_id_doc_front_url: 'f', kyc_selfie_url: 's', rider_license_url: 'p', rider_insurance_url: 'rc',
  rider_license_expires_on: '2099-01-01', rider_insurance_expires_on: '2099-01-01', rider_vehicle_type: 'scooter',
  kyc_provider_status: 'PENDING', kyc_provider_check_id: 'manual_1764300000000',
};

beforeEach(() => {
  db.notifiche = [];
  db.rifiutaColonna = null;
});

describe('R16-004 — la decisione dello staff chiude la verifica d identita manuale', () => {
  it('«Approva»: il profilo è approvato e la verifica manuale non è più «in attesa»', async () => {
    db.profilo = { ...FATTORINO };
    const r = await modera('approve');
    expect(r.status).toBe(200);
    expect(db.profilo?.approval_status).toBe('approved');
    expect(db.profilo?.kyc_provider_status, 'approvato, ma la verifica resta PENDING per sempre').toBe('APPROVED');
  });

  it('«Rifiuta»: la verifica manuale è chiusa come rifiutata', async () => {
    db.profilo = { ...FATTORINO };
    const r = await modera('reject', 'documento illeggibile');
    expect(r.status).toBe(200);
    expect(db.profilo?.approval_status).toBe('rejected');
    expect(db.profilo?.kyc_provider_status, 'rifiutato, ma la verifica resta PENDING per sempre').toBe('REJECTED');
  });

  it('una verifica di Onfido la decide il fornitore: l approvazione non la tocca', async () => {
    db.profilo = { ...FATTORINO, kyc_provider_check_id: 'chk_onfido_123' };
    const r = await modera('approve');
    expect(r.status).toBe(200);
    expect(db.profilo?.approval_status).toBe('approved');
    expect(db.profilo?.kyc_provider_status).toBe('PENDING');
  });

  it('chi non ha mai inviato la verifica resta senza: nessuno stato inventato', async () => {
    db.profilo = { ...FATTORINO, kyc_provider_status: null, kyc_provider_check_id: null };
    const r = await modera('approve');
    expect(r.status).toBe(200);
    expect(db.profilo?.kyc_provider_status).toBeNull();
  });

  it('una verifica già rifiutata non si riapre come approvata', async () => {
    db.profilo = { ...FATTORINO, kyc_provider_status: 'REJECTED' };
    const r = await modera('approve');
    expect(r.status).toBe(200);
    expect(db.profilo?.kyc_provider_status).toBe('REJECTED');
  });

  it('se la chiusura non si scrive, l approvazione vale e chi ha premuto lo legge', async () => {
    db.profilo = { ...FATTORINO };
    db.rifiutaColonna = 'kyc_provider_status';
    const r = await modera('approve');
    expect(r.status).toBe(200);
    const corpo = (await r.json()) as { ok?: boolean; avviso?: string };
    expect(corpo.ok).toBe(true);
    expect(db.profilo?.approval_status).toBe('approved');
    expect(corpo.avviso).toMatch(/verifica d.identità resta segnata «in attesa»/);
  });
});
