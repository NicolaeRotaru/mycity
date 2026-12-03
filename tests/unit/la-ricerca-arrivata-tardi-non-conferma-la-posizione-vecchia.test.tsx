/**
 * @vitest-environment jsdom
 */
/**
 * 2/12/2026 — LA RISPOSTA DI «CERCA» ARRIVATA TARDI CONFERMAVA LA POSIZIONE DI UN INDIRIZZO VECCHIO.
 *
 * Il selettore della posizione del negozio rimette `confermata: false` quando il testo cambia. Ma la
 * risposta di «Cerca» arriva dopo un attimo, e in quell'attimo il negozio può correggere il testo
 * («Via Garibaldi 5» → «Via Garibaldi 50») o toccare la mappa sul negozio. Prima, la risposta arrivata
 * tardi scavalcava tutto: al modulo andava `confermata: true` con il testo VECCHIO e il punto trovato
 * per il testo vecchio. Il campo mostrava il testo nuovo, l'avviso «premi Cerca» spariva, e il modulo
 * salvava una posizione che non era quella scritta. È lo stesso buco del testo cambiato senza ripremere
 * «Cerca», arrivato da una strada asincrona.
 *
 * La regola provata qui: vince l'ultima cosa fatta dal negoziante. Una ricerca superata da un testo
 * nuovo o da un tocco sulla mappa non conferma niente.
 *
 * Cosa NON prova: il geocodificatore vero (/api/geocode) né un browser vero. Leaflet è finto.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const mappa = vi.hoisted(() => ({ click: null as null | ((e: { latlng: { lat: number; lng: number } }) => void) }));

vi.mock("leaflet/dist/leaflet.css", () => ({}));
vi.mock("leaflet", () => {
  const sempreSe = (base: Record<string, unknown>): Record<string, unknown> => {
    const p: Record<string, unknown> = new Proxy(base, {
      get: (t, k) => (k === "then" ? undefined : k in t ? t[k as string] : () => p),
    });
    return p;
  };
  const marker = sempreSe({ getLatLng: () => ({ lat: 0, lng: 0 }) });
  const map = sempreSe({
    on: (evento: string, fn: (e: { latlng: { lat: number; lng: number } }) => void) => {
      if (evento === "click") mappa.click = fn;
      return map;
    },
  });
  const L = {
    Icon: { Default: { prototype: {}, mergeOptions: () => undefined } },
    map: () => map,
    tileLayer: () => sempreSe({}),
    marker: () => marker,
  };
  return { default: L };
});

import StoreLocationPicker, { type StoreLocation } from "@/components/StoreLocationPicker";

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
  mappa.click = null;
  vi.unstubAllGlobals();
});

/** Il geocodificatore finto: risponde solo quando il test lo decide. */
function geocodificatoreInAttesa() {
  let rispondi: (corpo: unknown) => void = () => undefined;
  const fetchFinto = vi.fn(
    () =>
      new Promise((ok) => {
        rispondi = (corpo) => ok({ status: 200, json: async () => corpo });
      }),
  );
  vi.stubGlobal("fetch", fetchFinto);
  return { fetchFinto, rispondi: (corpo: unknown) => rispondi(corpo) };
}

async function apri(defaultValue: Partial<StoreLocation>) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const onChange = vi.fn<(l: StoreLocation) => void>();
  const radice = document.createElement("div");
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => {
    root.render(createElement(StoreLocationPicker, { defaultValue, onChange }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  const campo = radice.querySelector("input[type=text]") as HTMLInputElement;
  const ultima = () => onChange.mock.calls.at(-1)?.[0] as StoreLocation;
  return { radice, campo, onChange, ultima };
}

function scrivi(input: HTMLInputElement, valore: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, valore);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function premiCerca(input: HTMLInputElement) {
  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

async function arrivaLaRisposta(g: ReturnType<typeof geocodificatoreInAttesa>, corpo: unknown) {
  await act(async () => {
    g.rispondi(corpo);
    await new Promise((r) => setTimeout(r, 20));
  });
}

const TROVATO_PER_IL_5 = { lat: 45.0501, lng: 9.6952, nome: "Via Garibaldi 5, Piacenza" };

describe("una ricerca superata non conferma la posizione", () => {
  it("il testo corretto mentre «Cerca» lavora: la risposta per il testo vecchio non conferma niente", async () => {
    const g = geocodificatoreInAttesa();
    const s = await apri({ address: undefined, lat: undefined, lng: undefined });
    scrivi(s.campo, "Via Garibaldi 5");
    premiCerca(s.campo);
    expect(g.fetchFinto, "«Cerca» non ha chiamato il geocodificatore").toHaveBeenCalledTimes(1);

    scrivi(s.campo, "Via Garibaldi 50");
    await arrivaLaRisposta(g, TROVATO_PER_IL_5);

    const arrivata = s.ultima();
    expect(arrivata.address, "al modulo arrivava il testo vecchio, diverso da quello nel campo").toBe("Via Garibaldi 50");
    expect(arrivata.confermata, "la risposta arrivata tardi confermava il punto del testo vecchio").toBe(false);
    expect(s.radice.textContent, "il negozio deve leggere che va ripremuto «Cerca»").toContain("premi «Cerca»");
  });

  it("la mappa toccata mentre «Cerca» lavora: vince il tocco, non la risposta arrivata dopo", async () => {
    const g = geocodificatoreInAttesa();
    const s = await apri({ address: undefined, lat: undefined, lng: undefined });
    scrivi(s.campo, "Via Garibaldi 5");
    premiCerca(s.campo);
    expect(mappa.click, "la mappa finta non ha registrato il tocco").toBeTypeOf("function");
    act(() => mappa.click!({ latlng: { lat: 45.06, lng: 9.7 } }));

    await arrivaLaRisposta(g, TROVATO_PER_IL_5);

    expect(s.ultima(), "la risposta arrivata dopo spostava il negozio via dal punto toccato").toEqual({
      address: "Via Garibaldi 5",
      lat: 45.06,
      lng: 9.7,
      confermata: true,
    });
  });

  it("senza niente in mezzo, «Cerca» conferma il punto trovato (come prima)", async () => {
    const g = geocodificatoreInAttesa();
    const s = await apri({ address: undefined, lat: undefined, lng: undefined });
    scrivi(s.campo, "Via Garibaldi 5");
    premiCerca(s.campo);
    await arrivaLaRisposta(g, TROVATO_PER_IL_5);

    expect(s.ultima()).toEqual({ address: "Via Garibaldi 5", lat: 45.0501, lng: 9.6952, confermata: true });
    expect(s.radice.textContent).toContain("Trovato: Via Garibaldi 5, Piacenza");
  });
});
