/**
 * @vitest-environment jsdom
 */
/**
 * R07: nel riquadro della posizione del negozio la posizione ha un nome solo, «segnaposto»:
 * nessuna frase visibile dice «pin». Si montano i vari stati e si leggono i testi a video.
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

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function apri(defaultValue: Partial<StoreLocation>) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement("div");
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => {
    root.render(createElement(StoreLocationPicker, { defaultValue, onChange: () => undefined }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  return radice;
}

async function cercaConRisposta(risposta: { status: number; corpo: unknown }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(risposta.corpo), { status: risposta.status })),
  );
  const radice = await apri({ address: "Via Roma 1", lat: 45.0532, lng: 9.6914 });
  const bottone = Array.from(radice.querySelectorAll("button")).find((b) => /Cerca/.test(b.textContent ?? ""))!;
  await act(async () => {
    bottone.click();
    await new Promise((r) => setTimeout(r, 20));
  });
  return radice;
}

const SENZA_PIN = /\bpin\b/i;

describe("R07 un solo nome per la posizione", () => {
  it("il suggerimento fisso e le coordinate non valide dicono «segnaposto»", async () => {
    const radice = await apri({ lat: Number.NaN, lng: 9.69 });
    const testo = radice.textContent ?? "";
    expect(testo).not.toMatch(SENZA_PIN);
    expect(testo).toMatch(/trascina il segnaposto/);
  });

  it.each([
    ["freno delle ricerche", { status: 429, corpo: { error: "rate_limited" } }],
    ["servizio giù", { status: 503, corpo: {} }],
    ["indirizzo non trovato", { status: 200, corpo: {} }],
    ["posizione non valida", { status: 200, corpo: { lat: 999, lng: 9 } }],
  ])("%s: l'errore dice «segnaposto»", async (_n, risposta) => {
    const radice = await cercaConRisposta(risposta);
    const errore = radice.querySelector('[role="alert"]')?.textContent ?? "";
    expect(errore).toMatch(/segnaposto/);
    expect(radice.textContent ?? "").not.toMatch(SENZA_PIN);
  });
});
