/**
 * @vitest-environment jsdom
 */
/**
 * R01 — Il segnaposto del negozio ha una strada da tastiera e un nome italiano.
 * Prima: l'unico modo di metterlo sul negozio era trascinarlo (o toccare la mappa), e il lettore di
 * schermo lo chiamava «Marker». Leaflet è finto: registra le opzioni del segnaposto e il centro della mappa.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const finto = vi.hoisted(() => ({
  opzioniMarker: null as null | Record<string, unknown>,
  centro: { lat: 45.07, lng: 9.7 },
  setLatLng: [] as unknown[],
}));

vi.mock("leaflet/dist/leaflet.css", () => ({}));
vi.mock("leaflet", () => {
  const marker: Record<string, unknown> = {};
  Object.assign(marker, {
    addTo: () => marker,
    on: () => marker,
    getLatLng: () => ({ lat: 0, lng: 0 }),
    setLatLng: (p: unknown) => {
      finto.setLatLng.push(p);
      return marker;
    },
  });
  const map: Record<string, unknown> = {};
  Object.assign(map, {
    setView: () => map,
    on: () => map,
    remove: () => undefined,
    getCenter: () => finto.centro,
  });
  const L = {
    Icon: { Default: { prototype: {}, mergeOptions: () => undefined } },
    map: () => map,
    tileLayer: () => ({ addTo: () => undefined }),
    marker: (_p: unknown, opzioni: Record<string, unknown>) => {
      finto.opzioniMarker = opzioni;
      return marker;
    },
  };
  return { default: L };
});

import StoreLocationPicker, { type StoreLocation } from "@/components/StoreLocationPicker";

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
  finto.opzioniMarker = null;
  finto.setLatLng = [];
});

async function apri() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const onChange = vi.fn<(l: StoreLocation) => void>();
  const radice = document.createElement("div");
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => {
    root.render(createElement(StoreLocationPicker, { onChange }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  return { radice, onChange };
}

describe("il segnaposto del negozio da tastiera", () => {
  it("il segnaposto ha un nome italiano per il lettore di schermo", async () => {
    await apri();
    expect(finto.opzioniMarker?.alt).toBe("Segnaposto del negozio");
    expect(finto.opzioniMarker?.title).toBe("Segnaposto del negozio");
  });

  it("il bottone mette il segnaposto al centro della mappa e conferma la posizione", async () => {
    const s = await apri();
    const bottone = Array.from(s.radice.querySelectorAll("button")).find((b) =>
      /segnaposto al centro/i.test(b.textContent ?? ""),
    ) as HTMLButtonElement;
    expect(bottone, "manca il bottone da tastiera").toBeTruthy();
    expect(bottone.type).toBe("button");
    await act(async () => {
      bottone.click();
    });
    expect(finto.setLatLng).toContainEqual(finto.centro);
    const ultima = s.onChange.mock.calls.at(-1)![0];
    expect(ultima).toMatchObject({ lat: 45.07, lng: 9.7, confermata: true });
  });

  it("l'avviso dice la strada da tastiera", async () => {
    const s = await apri();
    expect(s.radice.textContent).toMatch(/Da tastiera.*frecce.*Metti il segnaposto al centro/);
  });
});
