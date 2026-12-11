import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * R02-008 — La «posta a metà» di Cancella account, provata per il motivo giusto.
 *
 * Le prove di tests/unit/chi-vuole-cancellarsi-trova-una-strada-che-funziona.test.ts mettevano
 * SUPPORT_EMAIL su `example.com`: un dominio che non è quello dei contatti. `ilModuloArrivaSenzaDatabase`
 * (lib/legal/titolare.ts) rispondeva «no» per il DOMINIO, prima ancora di guardare la chiave di Resend o il
 * mittente: togliendo quei controlli le prove restavano verdi. Qui le variabili sono tutte sul dominio
 * giusto e ne manca UNA alla volta: la strada del modulo si chiude per quella sola.
 * Prova di controllo: con tutto presente e giusto, la rotta manda al modulo.
 */

const stato = vi.hoisted(() => ({ senzaChiave: true }));

vi.mock("@/lib/supabase/server", () => ({
  getAdminSupabase: () => {
    if (stato.senzaChiave) throw new Error("SUPABASE_SERVICE_ROLE_KEY non configurata");
    throw new Error("questa prova non usa il database");
  },
  getCurrentUser: async () => null,
}));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() },
}));
vi.mock("@/lib/account/cancellazione", () => ({ cancellaAccount: async () => ({ ok: true, fileRimossi: 0, erroriFile: [] }) }));
vi.mock("@/lib/supabase/anonimo", () => ({
  creaClientAnonimo: () => ({ auth: { getUser: async () => ({ data: { user: { id: "rider-1", email: "rider@example.com" } }, error: null }) } }),
}));
vi.mock("@/lib/captcha", () => ({ verifyTurnstileToken: async () => ({ ok: true }) }));
vi.mock("@/lib/email/client", () => ({ sendEmail: async () => ({ ok: false, skipped: true }) }));

import { POST as chiediCancellazione } from "@/app/api/account/delete/route";
import { ilModuloArrivaSenzaDatabase } from "@/lib/legal/titolare";
import { __resetRateLimitBuckets } from "@/lib/rate-limit";

const CTX = { params: Promise.resolve({}) } as never;
const DOMINIO_GIUSTO = "mycity-marketplace.com";
const TUTTO_GIUSTO = {
  SUPPORT_EMAIL: `supporto@${DOMINIO_GIUSTO}`,
  RESEND_API_KEY: "re_di_prova",
  RESEND_FROM: `MyCity <no-reply@${DOMINIO_GIUSTO}>`,
} as const;
type Nome = keyof typeof TUTTO_GIUSTO;

const imposta = (v: Partial<Record<Nome, string>>) => {
  for (const [k, val] of Object.entries(v)) vi.stubEnv(k, val as string);
};
const cancella = async () => {
  const res = await chiediCancellazione(
    new Request("http://localhost/api/account/delete", { method: "POST", headers: { authorization: "Bearer gettone" } }) as never,
    CTX,
  );
  return { status: res.status, testo: JSON.stringify(await res.json()) };
};

beforeEach(() => {
  stato.senzaChiave = true;
  for (const k of [...Object.keys(TUTTO_GIUSTO), "NEXT_PUBLIC_TITOLARE_EMAIL_PRIVACY"]) vi.stubEnv(k, "");
  // Fuori rete, senza RESEND_FROM, il mittente ripiega su un indirizzo nostro (lib/env.ts): per provare
  // «il mittente manca» si sta in rete, come in produzione.
  vi.stubEnv("VERCEL", "1");
  __resetRateLimitBuckets();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("R02-008 — la posta a metà chiude la strada del modulo per il pezzo che manca", () => {
  it("controllo: con casella, chiave e mittente tutti giusti il modulo arriva, e la rotta ci manda", async () => {
    imposta(TUTTO_GIUSTO);
    expect(ilModuloArrivaSenzaDatabase()).toBe(true);
    const { status, testo } = await cancella();
    expect(status).toBe(503);
    expect(testo).toContain("/contact");
    expect(testo).not.toContain("non è partita");
  });

  for (const manca of Object.keys(TUTTO_GIUSTO) as Nome[]) {
    for (const come of ["vuota", "solo spazi"] as const) {
      it(`manca ${manca} (${come}): il modulo non arriva e la rotta dice «non è partita»`, async () => {
        const v: Partial<Record<Nome, string>> = { ...TUTTO_GIUSTO };
        v[manca] = come === "vuota" ? "" : "   ";
        imposta(v);
        expect(ilModuloArrivaSenzaDatabase(), `con ${manca} ${come} il modulo non inoltra a nessuno`).toBe(false);
        const { status, testo } = await cancella();
        expect(status).toBe(503);
        expect(testo).not.toContain("/contact");
        expect(testo).toContain("non è partita");
      });
    }
  }

  it("il dominio resta un motivo a parte: supporto su un dominio altrui chiude il modulo, e solo per quello", async () => {
    imposta({ ...TUTTO_GIUSTO, SUPPORT_EMAIL: "supporto@example.com" });
    expect(ilModuloArrivaSenzaDatabase()).toBe(false);
    expect((await cancella()).testo).not.toContain("/contact");
  });
});
