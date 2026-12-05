/**
 * @vitest-environment jsdom
 */
/**
 * Il GPS usato mentre «Cerca» lavora: vince il GPS, non la risposta arrivata dopo.
 *
 * Il negoziante preme «Cerca», poi «Usa la mia posizione attuale» prima che il geocodificatore risponda.
 * La posizione presa dal GPS segna una mossa nuova (`mossaRef`): la risposta di «Cerca» arrivata dopo è
 * superata e non deve spostare il negozio. Senza quel conteggio nel GPS la risposta vecchia scavalca il GPS.
 * Prova gemella di quella della mappa toccata: tests/unit/la-ricerca-arrivata-tardi-non-conferma-la-posizione-vecchia.test.tsx.
 * Cosa NON prova: il GPS vero né il geocodificatore vero (finti); Leaflet è finto.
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
  const marker = sempreSe({ getLatLng: () => ({ lat: 0, lng: 0 }) });
  const map = sempreSe({ on: () => map });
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
  vi.unstubAllGlobals();
});

function scrivi(input: HTMLInputElement, valore: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, valore);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("il GPS usato mentre «Cerca» lavora", () => {
  it("la risposta di «Cerca» arrivata dopo il GPS non sposta il negozio", async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    let rispondi: (corpo: unknown) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise((ok) => { rispondi = (corpo) => ok({ status: 200, json: async () => corpo }); })),
    );
    vi.stubGlobal("navigator", {
      ...navigator,
      geolocation: {
        getCurrentPosition: (ok: (p: { coords: { latitude: number; longitude: number } }) => void) =>
          ok({ coords: { latitude: 45.06, longitude: 9.7 } }),
      },
    });

    const onChange = vi.fn<(l: StoreLocation) => void>();
    const radice = document.createElement("div");
    document.body.appendChild(radice);
    const root = createRoot(radice);
    accesi.push(root);
    await act(async () => {
      root.render(createElement(StoreLocationPicker, { defaultValue: { address: undefined, lat: undefined, lng: undefined }, onChange }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });

    const campo = radice.querySelector("input[type=text]") as HTMLInputElement;
    scrivi(campo, "Via Garibaldi 5");
    act(() => { campo.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });

    const bottoneGps = Array.from(radice.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("Usa la mia posizione attuale"),
    ) as HTMLButtonElement;
    expect(bottoneGps, "il bottone del GPS non c'è").toBeTruthy();
    act(() => { bottoneGps.click(); });

    await act(async () => {
      rispondi({ lat: 45.0501, lng: 9.6952, nome: "Via Garibaldi 5, Piacenza" });
      await new Promise((r) => setTimeout(r, 20));
    });

    const ultima = onChange.mock.calls.at(-1)?.[0] as StoreLocation;
    expect(ultima, "la risposta di «Cerca» arrivata dopo ha scavalcato il GPS").toEqual({
      address: "Via Garibaldi 5",
      lat: 45.06,
      lng: 9.7,
      confermata: true,
    });
  });
});
