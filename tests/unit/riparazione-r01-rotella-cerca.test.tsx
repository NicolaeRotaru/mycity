/**
 * @vitest-environment jsdom
 */
/**
 * R01 — La rotella di «Cerca» segue l'ultima ricerca.
 * Prima: la risposta di una ricerca vecchia spegneva la rotella mentre la seconda lavorava ancora, e la
 * rotella restava accesa anche quando l'avviso diceva «premi Cerca» (testo cambiato durante la ricerca).
 * Leaflet e il geocodificatore sono finti: risponde solo il test, nell'ordine che decide.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("leaflet/dist/leaflet.css", () => ({}));
vi.mock("leaflet", () => {
  const sempreSe = (base: Record<string, unknown>): Record<string, unknown> => {
    const p: Record<string, unknown> = new Proxy(base, {
      get: (t, k) => (k === "then" ? undefined : k in t ? t[k as string] : () => p),
    });
    return p;
  };
  const L = {
    Icon: { Default: { prototype: {}, mergeOptions: () => undefined } },
    map: () => sempreSe({}),
    tileLayer: () => sempreSe({}),
    marker: () => sempreSe({}),
  };
  return { default: L };
});

import StoreLocationPicker from "@/components/StoreLocationPicker";

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Ogni chiamata a /api/geocode resta in attesa; il test risponde alla n-esima quando vuole. */
function geocodificatore() {
  const code: Array<(corpo: unknown) => void> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise((ok) => code.push((corpo) => ok({ status: 200, json: async () => corpo })))),
  );
  return code;
}

async function apri() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement("div");
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => {
    root.render(createElement(StoreLocationPicker, { onChange: () => undefined }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  const campo = radice.querySelector("input[type=text]") as HTMLInputElement;
  const rotella = () => radice.querySelector("button[aria-busy='true']") !== null;
  return { radice, campo, rotella };
}

function scrivi(input: HTMLInputElement, valore: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, valore);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const invio = (input: HTMLInputElement) =>
  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
async function rispondi(f: (c: unknown) => void, corpo: unknown) {
  await act(async () => {
    f(corpo);
    await new Promise((r) => setTimeout(r, 20));
  });
}
const TROVATO = { lat: 45.0501, lng: 9.6952, nome: "Via Garibaldi, Piacenza" };

describe("la rotella di «Cerca» segue l'ultima ricerca", () => {
  it("la prima risponde mentre la seconda lavora: la rotella resta accesa fino alla seconda", async () => {
    const code = geocodificatore();
    const s = await apri();
    scrivi(s.campo, "Via Garibaldi 5");
    invio(s.campo);
    scrivi(s.campo, "Via Garibaldi 50");
    invio(s.campo);
    expect(code).toHaveLength(2);
    expect(s.rotella()).toBe(true);
    await rispondi(code[0], TROVATO);
    expect(s.rotella(), "la risposta della ricerca vecchia ha spento la rotella").toBe(true);
    await rispondi(code[1], TROVATO);
    expect(s.rotella()).toBe(false);
  });

  it("la seconda risponde prima della prima: la rotella si spegne e la prima non la riaccende", async () => {
    const code = geocodificatore();
    const s = await apri();
    scrivi(s.campo, "Via Garibaldi 5");
    invio(s.campo);
    scrivi(s.campo, "Via Garibaldi 50");
    invio(s.campo);
    await rispondi(code[1], TROVATO);
    expect(s.rotella()).toBe(false);
    await rispondi(code[0], TROVATO);
    expect(s.rotella()).toBe(false);
  });

  it("testo cambiato mentre si cerca: l'avviso dice «premi Cerca» e la rotella è spenta", async () => {
    const code = geocodificatore();
    const s = await apri();
    scrivi(s.campo, "Via Garibaldi 5");
    invio(s.campo);
    expect(s.rotella()).toBe(true);
    scrivi(s.campo, "Via Garibaldi 50");
    expect(s.radice.textContent).toMatch(/premi «Cerca»/);
    expect(s.rotella(), "la rotella gira mentre l'avviso dice di premere Cerca").toBe(false);
    await rispondi(code[0], TROVATO);
    expect(s.rotella()).toBe(false);
  });
});
