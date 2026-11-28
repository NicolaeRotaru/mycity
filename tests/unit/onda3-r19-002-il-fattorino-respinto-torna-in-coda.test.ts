import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { colonneDellaTabella } from './aiuti/database-che-conosce-le-colonne';

/**
 * Onda 3 (R19-002) — IL FATTORINO RESPINTO CHE RIMANDA I DOCUMENTI TORNA NELLA CODA DELLO STAFF.
 *
 * Luca viene respinto l'1/8 per la polizza scaduta. Il 25/10 carica quella nuova e riavvia la
 * verifica: /api/kyc/start-check scriveva solo i campi del fornitore, e `approval_status` restava
 * 'rejected'. La coda dello staff legge solo 'pending' (app/admin/users): nessuno lo riesaminava. E
 * la potatura dei respinti (`documenti_da_cancellare_respinti`, ultima in migrations/320) conta i 90
 * giorni dal rifiuto: a fine ottobre cancellava anche i documenti nuovi.
 *
 * Qui la rotta vera, contro un profilo finto che applica le scritture solo se i filtri combaciano
 * (come PostgREST), e la regola della potatura letta dalla migrazione vera.
 */

type Riga = Record<string, unknown>;
const stato = vi.hoisted(() => ({
  profilo: {} as Record<string, unknown>,
  scritture: [] as Array<{ valori: Record<string, unknown>; filtri: Array<[string, unknown]> }>,
}));

vi.mock('@/lib/kyc/providers', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getKycProvider: () => ({ startCheck: async () => ({ ok: true, status: 'PENDING', providerCheckId: 'manual_luca_2' }) }),
}));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit:
    (_o: unknown, gestore: (ctx: { user: { id: string; email: string } }) => Promise<Response>) =>
    () =>
      gestore({ user: { id: 'fattorino-luca', email: 'luca@example.com' } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      const filtri: Array<[string, unknown]> = [];
      let valori: Record<string, unknown> | null = null;
      const combacia = () => filtri.every(([c, v]) => stato.profilo[c] === v);
      const esegui = () => {
        if (!valori) return { data: combacia() ? { ...stato.profilo } : null, error: null };
        stato.scritture.push({ valori, filtri: [...filtri] });
        if (!combacia()) return { data: [], error: null };
        Object.assign(stato.profilo, valori);
        return { data: [{ id: stato.profilo.id }], error: null };
      };
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.update = (v: Record<string, unknown>) => ((valori = v), b);
      b.eq = (c: string, v: unknown) => (filtri.push([c, v]), b);
      b.single = async () => esegui();
      b.then = (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko);
      return b;
    },
    storage: { from: () => ({ createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://firmato/${p}` }, error: null }) }) },
  }),
}));

function luca(campi: Riga = {}): Riga {
  return {
    id: 'fattorino-luca',
    role: 'rider',
    approval_status: 'rejected',
    approval_requested_at: '2026-07-20T10:00:00.000Z',
    rejected_at: '2026-08-01T10:00:00.000Z',
    legal_first_name: 'Luca',
    legal_last_name: 'Bianchi',
    legal_fiscal_code: null,
    legal_birth_date: '1995-03-10',
    business_vat_number: null,
    kyc_id_doc_front_url: 'fattorino-luca/id_front-1.png',
    kyc_id_doc_back_url: null,
    kyc_selfie_url: 'fattorino-luca/selfie-1.png',
    rider_license_url: 'fattorino-luca/rider_license-1.png',
    rider_insurance_url: 'fattorino-luca/rider_insurance-2.png',
    rider_vehicle_type: 'SCOOTER',
    kyc_provider_check_id: 'manual_luca_1',
    kyc_provider_status: 'REJECTED',
    ...campi,
  };
}

async function riavviaLaVerifica() {
  const { POST } = await import('@/app/api/kyc/start-check/route');
  const res = await (POST as unknown as (r: Request) => Promise<Response>)(new Request('http://localhost/api/kyc/start-check', { method: 'POST' }));
  return { status: res.status, corpo: (await res.json()) as Riga };
}

/**
 * La regola della potatura dei respinti, presa dall'ultima migrazione che la definisce: chi conta
 * (lo stato) e da quando (l'ora del rifiuto). Un profilo «in attesa» non c'entra.
 */
function laPotaturaLoPrende(p: Riga, giorni = 90, adesso = new Date('2026-10-31T03:00:00Z')): boolean {
  const ultima = readdirSync(join(process.cwd(), 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .filter((f) => /FUNCTION public\.documenti_da_cancellare_respinti/.test(readFileSync(join(process.cwd(), 'migrations', f), 'utf8')))
    .pop()!;
  const sql = readFileSync(join(process.cwd(), 'migrations', ultima), 'utf8');
  expect(sql, `la potatura in ${ultima} non guarda più lo stato 'rejected': rileggi questa prova`).toMatch(/p\.approval_status = 'rejected'/);
  const dal = (p.rejected_at ?? p.approved_at) as string | null;
  return p.approval_status === 'rejected' && !!dal && Date.parse(dal) < adesso.getTime() - giorni * 86_400_000;
}

beforeEach(() => {
  stato.profilo = luca();
  stato.scritture = [];
});

describe('R19-002 · il fattorino respinto che rimanda i documenti torna in coda', () => {
  it('IL CASO DELLA VOCE — riavviata la verifica, torna «in attesa» con l’ora della nuova richiesta', async () => {
    const prima = Date.now();
    const { status } = await riavviaLaVerifica();

    expect(status).toBe(200);
    expect(stato.profilo.approval_status, 'la coda dello staff legge solo «in attesa»: nessuno lo riesamina').toBe('pending');
    expect(Date.parse(stato.profilo.approval_requested_at as string)).toBeGreaterThanOrEqual(prima);
    expect(stato.profilo.kyc_provider_status).toBe('PENDING');
  });

  it('la potatura dei 90 giorni non gli cancella più i documenti nuovi', async () => {
    expect(laPotaturaLoPrende(stato.profilo), 'premessa: da respinto, a fine ottobre la potatura lo prendeva').toBe(true);
    await riavviaLaVerifica();
    expect(laPotaturaLoPrende(stato.profilo), 'la potatura cancella i documenti appena ricaricati').toBe(false);
  });

  it('la scrittura è condizionata: tocca solo un profilo ancora respinto, su colonne vere', async () => {
    await riavviaLaVerifica();
    const rimessa = stato.scritture.find((w) => w.valori.approval_status === 'pending');
    expect(rimessa?.filtri).toEqual([
      ['id', 'fattorino-luca'],
      ['approval_status', 'rejected'],
    ]);
    const colonne = colonneDellaTabella('profiles') ?? [];
    for (const c of Object.keys(rimessa?.valori ?? {})) expect(colonne).toContain(c);
  });

  for (const altro of ['approved', 'suspended', 'pending']) {
    it(`un fattorino «${altro}» che riavvia la verifica non cambia stato`, async () => {
      stato.profilo = luca({ approval_status: altro });
      await riavviaLaVerifica();
      expect(stato.profilo.approval_status).toBe(altro);
      expect(stato.profilo.approval_requested_at).toBe('2026-07-20T10:00:00.000Z');
    });
  }

  it('un negozio respinto non si rimette in coda da qui (la sua strada è /api/seller/apply)', async () => {
    stato.profilo = luca({ role: 'seller', rider_license_url: null, rider_insurance_url: null, rider_vehicle_type: null });
    await riavviaLaVerifica();
    expect(stato.profilo.approval_status).toBe('rejected');
  });
});
