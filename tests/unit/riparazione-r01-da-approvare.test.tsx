/**
 * @vitest-environment jsdom
 */
/**
 * R01 — Le liste di Admin «Da approvare» si aprono: schede dalle foto, richieste dei negozi e la pagina
 * che le mette una sotto l'altra. fetch finto: lista piena, lista vuota, lettura che fallisce.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("next/link", async () => {
  const { createElement: ce } = await import("react");
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce("a", { href: String(href), ...r }, children as never) };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { SchedeDalleFoto } from "@/components/admin/SchedeDalleFoto";
import { RichiesteDeiNegozi } from "@/components/admin/RichiesteDeiNegozi";
import DaApprovare from "@/app/admin/da-approvare/page";

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

type Risposta = { status?: number; corpo: unknown };
const ok = (data: unknown): Risposta => ({ corpo: { ok: true, data } });
const guasta: Risposta = { status: 500, corpo: { ok: false, error: { message: "Database spento" } } };

const SCHEDA = {
  id: "s1", productId: "p1", negozio: "Forno Rossi", negozioInVetrina: true, nomeScritto: "Pane di casa", prezzo: 3.5, unita: null,
  statoProdotto: "draft", foto: ["https://x.test/1.jpg", "https://x.test/2.jpg"], descrizioneAttuale: null, giaScrittoDalNegozio: [],
  proposta: { nome: "Pane casereccio" }, categoria: null, nota: "Non si legge il peso", creataIl: "2026-12-09T10:00:00Z", propostaIl: "2026-12-09T11:00:00Z",
  anteprima: {
    nome: "Pane casereccio", descrizione: "Pane a lievitazione lenta", categoria: null, paroleChiave: null, caratteristiche: {}, tenuti: [],
    nonEntrano: [], nienteDaCambiare: false, perVendere: [], controllo: [], controlloFerma: false,
  },
};
const RICHIESTA = {
  id: "r1", negozio: "Bar Sole", testo: "Cambiate il prezzo del caffè", creataIl: "2026-12-09T10:00:00Z", propostaIl: "2026-12-09T11:00:00Z",
  notaAd: null, leggibile: true, riassunto: "Il caffè passa a 1,20", messaggio: "Fatto: il caffè costa 1,20", soloRisposta: false,
  prodotti: [{ productId: "p9", nome: "Caffè", cambi: [{ campo: "Prezzo", prima: "1,00", dopo: "1,20" }] }],
  negozioCambia: [], problemi: [], cambiatoNelFrattempo: [],
};
const SCHEDE_PIENE = ok({ attiva: true, daScrivere: 2, daApprovare: 1, schede: [SCHEDA] });
const SCHEDE_VUOTE = ok({ attiva: true, daScrivere: 0, daApprovare: 0, schede: [] });
const RICH_PIENE = ok({ attiva: true, daFare: 0, daApprovare: 1, richieste: [RICHIESTA] });
const RICH_VUOTE = ok({ attiva: true, daFare: 0, daApprovare: 0, richieste: [] });

async function monta(el: ReactElement, rotte: Record<string, Risposta | "sospesa">) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const r = rotte[url];
      if (!r) throw new Error(`rotta non prevista: ${url}`);
      if (r === "sospesa") return new Promise(() => undefined);
      const status = r.status ?? 200;
      return { ok: status < 400, status, json: async () => r.corpo };
    }),
  );
  const radice = document.createElement("div");
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client }, el));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  return radice;
}
const testo = (r: HTMLElement) => r.textContent ?? "";
const SCH = "/api/admin/schede-dalle-foto";
const RIC = "/api/admin/richieste-negozi";

describe("Schede dalle foto", () => {
  it("lista piena: la scheda, le foto, cosa entra, il dubbio e i bottoni", async () => {
    const r = await monta(createElement(SchedeDalleFoto), { [SCH]: SCHEDE_PIENE });
    expect(testo(r)).toContain("Da approvare: 1.");
    expect(testo(r)).toContain("Ancora da scrivere per l'AD: 2.");
    const scheda = r.querySelector('[data-testid="scheda-da-decidere"]')!;
    expect(scheda.textContent).toContain("Forno Rossi");
    expect(scheda.textContent).toContain("Pane casereccio");
    expect(scheda.textContent).toContain("Non si legge il peso");
    expect(scheda.querySelectorAll("a[aria-label^='Apri la foto']")).toHaveLength(2);
    expect(scheda.querySelector('[data-testid="va-in-vetrina"]')).not.toBeNull();
    const approva = Array.from(scheda.querySelectorAll("button")).find((b) => b.textContent === "Approva")!;
    expect(approva.disabled).toBe(false);
    expect(r.querySelector("h1")?.textContent).toBe("Schede dalle foto");
  });

  it("lista vuota: dice che non c'è niente da approvare", async () => {
    const r = await monta(createElement(SchedeDalleFoto), { [SCH]: SCHEDE_VUOTE });
    expect(testo(r)).toContain("Nessuna scheda da approvare.");
    expect(r.querySelectorAll("li")).toHaveLength(0);
  });

  it("lettura che fallisce: lo dice col motivo e non mostra «Nessuna scheda»", async () => {
    const r = await monta(createElement(SchedeDalleFoto), { [SCH]: guasta });
    expect(testo(r)).toContain("Non riesco a leggere le schede");
    expect(testo(r)).toContain("Database spento");
    expect(testo(r)).not.toContain("Nessuna scheda da approvare");
  });

  it("scheda già pubblicata dal negozio: niente anteprima e «Approva» spento", async () => {
    const r = await monta(createElement(SchedeDalleFoto), {
      [SCH]: ok({ attiva: true, daScrivere: 0, daApprovare: 1, schede: [{ ...SCHEDA, statoProdotto: "active" }] }),
    });
    expect(r.querySelector('[data-testid="fuori-dalla-bozza"]')).not.toBeNull();
    expect(r.querySelector('[data-testid="va-in-vetrina"]')).toBeNull();
    const approva = Array.from(r.querySelectorAll("button")).find((b) => b.textContent === "Approva")!;
    expect(approva.disabled).toBe(true);
  });
});

const approvaDi = (r: HTMLElement) => Array.from(r.querySelectorAll("button")).find((b) => b.textContent === "Approva")!;
const conAnteprima = (cambi: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ok({ attiva: true, daScrivere: 0, daApprovare: 1, schede: [{ ...SCHEDA, ...extra, anteprima: { ...SCHEDA.anteprima, ...cambi } }] });

describe("Schede dalle foto: il controllo, «va in vetrina» e «resta bozza»", () => {
  const FRASE = "Il nome promette un prodotto che le foto non mostrano";

  it("controllo che ferma: il riquadro elenca il problema, dice che non si approva e «Approva» è spento", async () => {
    const r = await monta(createElement(SchedeDalleFoto), { [SCH]: conAnteprima({ controllo: [FRASE], controlloFerma: true }) });
    const riquadro = r.querySelector('[data-testid="controllo-scheda"]');
    expect(riquadro, "manca il riquadro del controllo").not.toBeNull();
    expect(riquadro!.textContent).toContain(FRASE);
    expect(riquadro!.textContent).toContain("non si può approvare");
    expect(approvaDi(r).disabled, "«Approva» è attivo con un controllo che ferma").toBe(true);
    expect(r.querySelector('[data-testid="va-in-vetrina"]')).toBeNull();
  });

  it("controllo che non ferma: il riquadro dice che entra come bozza, «Approva» è attivo e non promette la vetrina", async () => {
    const r = await monta(createElement(SchedeDalleFoto), { [SCH]: conAnteprima({ controllo: ["Manca il peso"], controlloFerma: false }) });
    const riquadro = r.querySelector('[data-testid="controllo-scheda"]');
    expect(riquadro!.textContent).toContain("Manca il peso");
    expect(riquadro!.textContent).toContain("Non ferma la scheda");
    expect(riquadro!.textContent).not.toContain("non si può approvare");
    expect(approvaDi(r).disabled).toBe(false);
    expect(r.querySelector('[data-testid="va-in-vetrina"]'), "promette la vetrina con un controllo aperto").toBeNull();
  });

  it("manca qualcosa per vendere: «resta bozza» dice cosa manca e non promette la vetrina", async () => {
    const r = await monta(createElement(SchedeDalleFoto), { [SCH]: conAnteprima({ perVendere: ["allergeni", "ingredienti"] }) });
    const bozza = r.querySelector('[data-testid="resta-bozza"]');
    expect(bozza, "manca l'avviso «resta bozza»").not.toBeNull();
    expect(bozza!.textContent).toContain("resta bozza");
    expect(bozza!.textContent).toContain("allergeni, ingredienti");
    expect(r.querySelector('[data-testid="va-in-vetrina"]')).toBeNull();
  });

  it("completa e senza controllo: «va in vetrina», con la frase giusta per il negozio online, non ancora online o non noto", async () => {
    const online = await monta(createElement(SchedeDalleFoto), { [SCH]: conAnteprima({}, { negozioInVetrina: true }) });
    expect(online.querySelector('[data-testid="va-in-vetrina"]')!.textContent).toContain("va in vetrina da solo");
    expect(online.querySelector('[data-testid="resta-bozza"]')).toBeNull();
    const nonOnline = await monta(createElement(SchedeDalleFoto), { [SCH]: conAnteprima({}, { negozioInVetrina: false }) });
    expect(nonOnline.querySelector('[data-testid="va-in-vetrina"]')!.textContent).toContain("il negozio non è ancora online");
    const nonNoto = await monta(createElement(SchedeDalleFoto), { [SCH]: conAnteprima({}, { negozioInVetrina: null }) });
    const frase = nonNoto.querySelector('[data-testid="va-in-vetrina"]')!.textContent!;
    expect(frase).toContain("va in vendita da solo");
    expect(frase).not.toContain("non è ancora online");
    expect(frase).not.toContain("in vetrina");
  });
});

describe("Richieste dei negozi: quando «Approva» resta spento", () => {
  it("qualcosa è cambiato nel frattempo: lo dice e «Approva» è spento", async () => {
    const r = await monta(createElement(RichiesteDeiNegozi), {
      [RIC]: ok({ attiva: true, daFare: 0, daApprovare: 1, richieste: [{ ...RICHIESTA, cambiatoNelFrattempo: ["il prezzo del caffè"] }] }),
    });
    expect(r.querySelector('[data-testid="cambiato-nel-frattempo"]')?.textContent).toContain("il prezzo del caffè");
    expect(approvaDi(r).disabled, "«Approva» è attivo su un lavoro cambiato dopo la proposta").toBe(true);
  });

  it("il lavoro salvato non si legge: lo dice e «Approva» è spento", async () => {
    const r = await monta(createElement(RichiesteDeiNegozi), {
      [RIC]: ok({ attiva: true, daFare: 0, daApprovare: 1, richieste: [{ ...RICHIESTA, leggibile: false, problemi: [], cambiatoNelFrattempo: [] }] }),
    });
    expect(testo(r)).toContain("Il lavoro salvato non si legge");
    expect(approvaDi(r).disabled, "«Approva» è attivo su un lavoro che non si legge").toBe(true);
  });
});

describe("durante il caricamento le sezioni restano al loro posto", () => {
  it("richieste dei negozi in sezione: ancora e titolo h2 ci sono mentre carica, con il caricamento dentro", async () => {
    const r = await monta(createElement(RichiesteDeiNegozi, { sezione: true }), { [RIC]: "sospesa" });
    const sez = r.querySelector("#richieste-dei-negozi");
    expect(sez, "l'ancora non c'è durante il caricamento").not.toBeNull();
    expect(sez!.querySelector("h2")?.textContent).toBe("Richieste dei negozi");
    expect(sez!.querySelector('[role="status"]'), "il caricamento non è dentro la sezione").not.toBeNull();
  });

  it("schede dalle foto in sezione: ancora e titolo h2 ci sono mentre carica, con il caricamento dentro", async () => {
    const r = await monta(createElement(SchedeDalleFoto, { sezione: true }), { [SCH]: "sospesa" });
    const sez = r.querySelector("#schede-dalle-foto");
    expect(sez, "l'ancora non c'è durante il caricamento").not.toBeNull();
    expect(sez!.querySelector("h2")?.textContent).toBe("Schede dalle foto");
    expect(sez!.querySelector('[role="status"]')).not.toBeNull();
  });

  it("pagina «Da approvare»: i due link puntano a qualcosa anche mentre carica", async () => {
    const r = await monta(createElement(DaApprovare), { [SCH]: "sospesa", [RIC]: "sospesa" });
    for (const id of ["richieste-dei-negozi", "schede-dalle-foto"]) {
      expect(r.querySelector(`a[href="#${id}"]`)).not.toBeNull();
      expect(r.querySelector(`#${id}`), `il link #${id} non punta a niente`).not.toBeNull();
    }
    expect(r.querySelectorAll("h2")).toHaveLength(2);
  });
});

describe("Richieste dei negozi", () => {
  it("lista piena: richiesta, cosa cambia, messaggio e bottoni", async () => {
    const r = await monta(createElement(RichiesteDeiNegozi), { [RIC]: RICH_PIENE });
    expect(testo(r)).toContain("Da approvare: 1.");
    const riga = r.querySelector('[data-testid="richiesta-da-decidere"]')!;
    expect(riga.textContent).toContain("Bar Sole");
    expect(riga.textContent).toContain("Cambiate il prezzo del caffè");
    expect(riga.textContent).toContain("Fatto: il caffè costa 1,20");
    expect(riga.querySelectorAll('[data-testid="cambio"]')).toHaveLength(1);
    const approva = Array.from(riga.querySelectorAll("button")).find((b) => b.textContent === "Approva")!;
    expect(approva.disabled).toBe(false);
  });

  it("richiesta con problemi: «Approva» spento e il problema si legge", async () => {
    const r = await monta(createElement(RichiesteDeiNegozi), {
      [RIC]: ok({ attiva: true, daFare: 1, daApprovare: 1, richieste: [{ ...RICHIESTA, problemi: ["prezzo negativo"] }] }),
    });
    expect(r.querySelector('[data-testid="problemi"]')?.textContent).toContain("prezzo negativo");
    const approva = Array.from(r.querySelectorAll("button")).find((b) => b.textContent === "Approva")!;
    expect(approva.disabled).toBe(true);
    expect(testo(r)).toContain("Ancora da preparare per l'AD: 1.");
  });

  it("lista vuota: dice che non c'è niente da approvare", async () => {
    const r = await monta(createElement(RichiesteDeiNegozi), { [RIC]: RICH_VUOTE });
    expect(testo(r)).toContain("Nessuna richiesta da approvare.");
    expect(r.querySelectorAll("li")).toHaveLength(0);
  });

  it("lettura che fallisce: lo dice col motivo e non mostra «Nessuna richiesta»", async () => {
    const r = await monta(createElement(RichiesteDeiNegozi), { [RIC]: guasta });
    expect(testo(r)).toContain("Non riesco a leggere le richieste");
    expect(testo(r)).toContain("Database spento");
    expect(testo(r)).not.toContain("Nessuna richiesta da approvare");
  });

  it("tabella non ancora accesa: lo dice", async () => {
    const r = await monta(createElement(RichiesteDeiNegozi), { [RIC]: ok({ attiva: false, daFare: 0, daApprovare: 0, richieste: [] }) });
    expect(testo(r)).toContain("La tabella delle richieste non c'è ancora");
  });
});

describe("pagina «Da approvare»", () => {
  it("le due liste una sotto l'altra, con un solo h1 e i link alle sezioni", async () => {
    const r = await monta(createElement(DaApprovare), { [SCH]: SCHEDE_PIENE, [RIC]: RICH_PIENE });
    expect(r.querySelectorAll("h1")).toHaveLength(1);
    expect(r.querySelectorAll("h2")).toHaveLength(2);
    expect(r.querySelector("#richieste-dei-negozi")).not.toBeNull();
    expect(r.querySelector("#schede-dalle-foto")).not.toBeNull();
    expect(r.querySelector('a[href="#richieste-dei-negozi"]')).not.toBeNull();
    expect(r.querySelector('a[href="#schede-dalle-foto"]')).not.toBeNull();
    expect(r.querySelectorAll('[data-testid="richiesta-da-decidere"]')).toHaveLength(1);
    expect(r.querySelectorAll('[data-testid="scheda-da-decidere"]')).toHaveLength(1);
  });

  it("due liste vuote: tutte e due lo dicono", async () => {
    const r = await monta(createElement(DaApprovare), { [SCH]: SCHEDE_VUOTE, [RIC]: RICH_VUOTE });
    expect(testo(r)).toContain("Nessuna richiesta da approvare.");
    expect(testo(r)).toContain("Nessuna scheda da approvare.");
  });

  it("una lettura che fallisce non nasconde l'altra lista", async () => {
    const r = await monta(createElement(DaApprovare), { [SCH]: guasta, [RIC]: RICH_PIENE });
    expect(testo(r)).toContain("Non riesco a leggere le schede");
    expect(r.querySelectorAll('[data-testid="richiesta-da-decidere"]')).toHaveLength(1);
    expect(testo(r)).not.toContain("Nessuna scheda da approvare");
  });
});
