/**
 * @vitest-environment jsdom
 */
/**
 * R01 — «Scrivi la partita IVA» (scheda del negozio, pannello Utenti): il cursore va nel campo e Invio salva.
 * Prima il cursore restava sul bottone che spariva (si perdeva) e Invio nel campo non faceva niente.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import PartitaIvaDalloStaff from "@/components/admin/PartitaIvaDalloStaff";
import { partitaIvaValida } from "@/lib/admin/regole-approvazione";

const VALIDA = (() => {
  for (let c = 0; c < 10; c++) {
    const p = `0074311015${c}`;
    if (partitaIvaValida(p)) return p;
  }
  throw new Error("nessuna partita IVA valida trovata");
})();

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function apri() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const fetchFinto = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
  vi.stubGlobal("fetch", fetchFinto);
  const radice = document.createElement("div");
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(PartitaIvaDalloStaff, { userId: "u1", attuale: null, testo: "—" }),
      ),
    );
  });
  const bottone = Array.from(radice.querySelectorAll("button")).find((b) => /Scrivi la partita IVA/.test(b.textContent ?? ""))!;
  await act(async () => {
    bottone.click();
  });
  const campo = radice.querySelector("input") as HTMLInputElement;
  return { radice, campo, fetchFinto };
}
function scrivi(input: HTMLInputElement, valore: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, valore);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const invio = async (input: HTMLInputElement) =>
  act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });

describe("partita IVA dallo staff: tastiera", () => {
  it("aprendo il campo il cursore ci va dentro", async () => {
    const s = await apri();
    expect(document.activeElement).toBe(s.campo);
  });

  it("scrivi e premi Invio: parte il salvataggio, una volta sola, con la partita IVA scritta", async () => {
    const s = await apri();
    scrivi(s.campo, VALIDA);
    await invio(s.campo);
    expect(s.fetchFinto).toHaveBeenCalledTimes(1);
    const [url, init] = s.fetchFinto.mock.calls[0] as unknown as [string, { method: string; body: string }];
    expect(url).toBe("/api/admin/users/u1/partita-iva");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ partitaIva: VALIDA });
  });

  it("Invio con il campo non valido: stesso errore del bottone e nessuna chiamata", async () => {
    const s = await apri();
    scrivi(s.campo, "123");
    await invio(s.campo);
    expect(s.fetchFinto).not.toHaveBeenCalled();
    expect(s.radice.querySelector('[role="alert"]')?.textContent).toMatch(/Partita IVA non valida/);
  });
});
