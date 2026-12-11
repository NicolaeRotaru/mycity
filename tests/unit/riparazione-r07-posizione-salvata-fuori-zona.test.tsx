/**
 * @vitest-environment jsdom
 */
/**
 * R07: una posizione salvata fuori da Piacenza si riapre NON confermata e con l'avviso già visibile.
 * Il selettore si monta (Leaflet è finto, come nelle prove gemelle) e si guarda cosa arriva al modulo
 * e cosa vede il negozio. Dentro zona resta confermata e senza avviso.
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

import StoreLocationPicker, { type StoreLocation } from "@/components/StoreLocationPicker";
import { FRASE_NEGOZIO_FUORI_AREA } from "@/lib/ordini/zona-di-consegna";

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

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
  return { radice, ultima: () => onChange.mock.calls.at(-1)?.[0] as StoreLocation };
}

describe("R07 posizione salvata fuori zona", () => {
  it("fuori da Piacenza: non confermata e avviso subito visibile", async () => {
    const { radice, ultima } = await apri({ address: "Via Roma 1, Milano", lat: 45.4642, lng: 9.19 });
    expect(ultima().confermata).toBe(false);
    const avviso = Array.from(radice.querySelectorAll('[role="alert"]')).map((e) => e.textContent);
    expect(avviso).toContain(FRASE_NEGOZIO_FUORI_AREA);
  });

  it("dentro Piacenza: resta confermata e senza avviso", async () => {
    const { radice, ultima } = await apri({ address: "Via Roma 1, Piacenza", lat: 45.0532, lng: 9.6914 });
    expect(ultima().confermata).toBe(true);
    expect(radice.querySelectorAll('[role="alert"]').length).toBe(0);
  });
});
