/**
 * 28/11/2026 (onda3, cucitura B) — R09-010: LA SCADENZA DEL DOCUMENTO D'IDENTITÀ ARRIVA ALLO STAFF.
 *
 * R09 ha aggiunto profiles.kyc_id_doc_expires_on (migrazione onda3_R09_1): prima si poteva controllare
 * solo la scadenza di patente e polizza. Ma la rotta che porta allo staff i documenti del fattorino
 * (pannello «Esamina») non la leggeva: fronte e retro arrivavano sempre con `scade_il: null`. Qui:
 *  · con la colonna, fronte e retro portano la scadenza (il pannello la mostra già: «scade il …»);
 *  · finché la migrazione non è applicata (42703 sulla colonna) la rotta rilegge senza, e i documenti
 *    arrivano lo stesso, con la scadenza vuota: non un 500;
 *  · un errore che non riguarda la colonna resta un errore (500), senza una seconda lettura.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const ID = '11111111-2222-3333-4444-555555555555';

const stato = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  selects: [] as string[],
  colonnaAssente: false,
  altroErrore: false,
}));

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth:
    (h: (ctx: { req: Request; user: { id: string }; params: Record<string, string> }) => unknown) =>
    (req: Request, ctx: { params: Record<string, string> }) =>
      h({ req, user: { id: 'admin-1' }, params: ctx.params }),
}));
vi.mock('@/lib/rate-limit', () => ({ getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: (s: string) => {
        stato.selects.push(s);
        return {
          eq: () => ({
            maybeSingle: async () => {
              if (stato.altroErrore) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
              if (stato.colonnaAssente && /kyc_id_doc_expires_on/.test(s)) {
                return { data: null, error: { code: '42703', message: 'column profiles.kyc_id_doc_expires_on does not exist' } };
              }
              // Il database restituisce solo le colonne chieste.
              const righe = Object.fromEntries(Object.entries(stato.profilo ?? {}).filter(([k]) => new RegExp(`\\b${k}\\b`).test(s)));
              return { data: righe, error: null };
            },
          }),
        };
      },
    }),
    storage: {
      from: () => ({ createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://firmato/${path}` } }) }),
    },
  }),
}));

import { GET } from '@/app/api/kyc/documenti-rider/[id]/route';

const chiama = () =>
  (GET as unknown as (r: Request, c: { params: Record<string, string> }) => Promise<Response>)(
    new Request(`http://x/api/kyc/documenti-rider/${ID}`),
    { params: { id: ID } },
  );

type Doc = { chiave: string; url: string | null; scade_il: string | null };
const perChiave = async (r: Response) =>
  Object.fromEntries(((await r.json()) as { documenti: Doc[] }).documenti.map((d) => [d.chiave, d])) as Record<string, Doc>;

beforeEach(() => {
  stato.selects = [];
  stato.colonnaAssente = false;
  stato.altroErrore = false;
  stato.profilo = {
    id: ID, role: 'rider', legal_birth_date: '2000-03-15',
    kyc_id_doc_front_url: `${ID}/fronte.jpg`, kyc_id_doc_back_url: `${ID}/retro.jpg`, kyc_selfie_url: null,
    kyc_id_doc_expires_on: '2031-07-04',
    rider_license_url: `${ID}/patente.jpg`, rider_license_expires_on: '2030-05-01',
    rider_insurance_url: null, rider_insurance_expires_on: null,
  };
});

describe('onda3 cucitura R09-010 · la scadenza del documento d’identità nel pannello dello staff', () => {
  it('fronte e retro portano la scadenza del documento, come patente e polizza', async () => {
    const r = await chiama();
    expect(r.status).toBe(200);
    const per = await perChiave(r);
    expect(per.documento_fronte.scade_il).toBe('2031-07-04');
    expect(per.documento_retro.scade_il).toBe('2031-07-04');
    expect(per.patente.scade_il).toBe('2030-05-01');
    expect(per.selfie.scade_il).toBeNull();
    expect(stato.selects).toHaveLength(1);
  });

  it('prima della migrazione la rotta rilegge senza la colonna: documenti sì, scadenza vuota', async () => {
    stato.colonnaAssente = true;
    const r = await chiama();
    expect(r.status).toBe(200);
    const per = await perChiave(r);
    expect(per.documento_fronte.url).toContain('fronte.jpg');
    expect(per.documento_fronte.scade_il).toBeNull();
    expect(per.patente.scade_il).toBe('2030-05-01');
    expect(stato.selects).toHaveLength(2);
    expect(stato.selects[1]).not.toMatch(/kyc_id_doc_expires_on/);
  });

  it('un errore che non riguarda la colonna resta un errore, senza seconda lettura', async () => {
    stato.altroErrore = true;
    const r = await chiama();
    expect(r.status).toBe(500);
    expect(stato.selects).toHaveLength(1);
  });
});
