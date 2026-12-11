/**
 * @vitest-environment jsdom
 */
/**
 * R01 — L'esempio del campo indirizzo usa una città che il selettore accetta.
 * Prima suggeriva «Es. Via Roma 1, Milano», e Milano è fuori dalla zona: il selettore rifiuta il negozio.
 * La prova lega l'esempio alla zona: la città dell'esempio, cercata, è quella che la ricerca usa per
 * l'indirizzo senza città (e il punto trovato lì cade dentro l'area servita).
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
  return {
    default: {
      Icon: { Default: { prototype: {}, mergeOptions: () => undefined } },
      map: () => sempreSe({}),
      tileLayer: () => sempreSe({}),
      marker: () => sempreSe({}),
    },
  };
});

import StoreLocationPicker from "@/components/StoreLocationPicker";
import { dentroLAreaServita } from "@/lib/ordini/zona-di-consegna";

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("l'esempio del campo indirizzo è in zona", () => {
  it("il segnaposto del campo nomina la città che la ricerca usa, non Milano", async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const fetchFinto = vi.fn(async () => ({ status: 200, json: async () => ({ lat: 45.05, lng: 9.69, nome: "x" }) }));
    vi.stubGlobal("fetch", fetchFinto);
    const radice = document.createElement("div");
    document.body.appendChild(radice);
    const root = createRoot(radice);
    accesi.push(root);
    await act(async () => {
      root.render(createElement(StoreLocationPicker, { onChange: () => undefined }));
    });
    const campo = radice.querySelector("input[type=text]") as HTMLInputElement;
    const esempio = campo.placeholder;
    expect(esempio).not.toMatch(/milano/i);
    const citta = esempio.split(",").pop()!.trim();
    expect(citta.length).toBeGreaterThan(2);
    // La zona servita è Piacenza e dintorni (AREA_SERVITA): l'esempio nomina proprio quella città,
    // non una qualunque «dentro» (non «Italia», non un paese fuori area).
    expect(citta).toBe("Piacenza");
    expect(dentroLAreaServita(45.0526, 9.693), "Piacenza deve stare dentro l'area servita").toBe(true);

    // «Via Roma 1» senza città: la ricerca la completa con la stessa città dell'esempio.
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      set.call(campo, "Via Roma 1");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      campo.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const corpo = JSON.parse((fetchFinto.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(corpo.q).toContain(citta);
  });
});
