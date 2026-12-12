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

async function apri(lento = false) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  // «lento»: il server non risponde mai, così il salvataggio resta in corso.
  const fetchFinto = vi.fn(() => (lento ? new Promise(() => undefined) : Promise.resolve({ ok: true, json: async () => ({}) })));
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
const tasto = async (input: HTMLElement, key: string, extra: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  await act(async () => {
    input.dispatchEvent(ev);
  });
  return ev;
};
const invio = (input: HTMLInputElement) => tasto(input, "Enter");
const bottoneApri = (radice: HTMLElement) =>
  Array.from(radice.querySelectorAll("button")).find((b) => /Scrivi la partita IVA|Correggi/.test(b.textContent ?? "")) as HTMLButtonElement;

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

  it("Invio salva senza far partire altro: l'evento è fermato (preventDefault)", async () => {
    const s = await apri();
    scrivi(s.campo, VALIDA);
    const ev = await invio(s.campo);
    expect(ev.defaultPrevented, "Invio non è stato fermato: potrebbe inviare un form attorno").toBe(true);
  });

  it("due Invio mentre il salvataggio è in corso: una sola chiamata", async () => {
    const s = await apri(true);
    scrivi(s.campo, VALIDA);
    await invio(s.campo);
    await invio(s.campo);
    expect(s.fetchFinto).toHaveBeenCalledTimes(1);
  });

  it("Invio durante la composizione (IME) non salva", async () => {
    const s = await apri();
    scrivi(s.campo, VALIDA);
    await tasto(s.campo, "Enter", { isComposing: true });
    expect(s.fetchFinto).not.toHaveBeenCalled();
  });

  it("«Annulla»: il fuoco torna al bottone «Scrivi la partita IVA»", async () => {
    const s = await apri();
    const annulla = Array.from(s.radice.querySelectorAll("button")).find((b) => /Annulla/.test(b.textContent ?? "")) as HTMLButtonElement;
    await act(async () => {
      annulla.click();
    });
    expect(s.radice.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(bottoneApri(s.radice));
  });

  it("dopo il salvataggio riuscito il fuoco torna al bottone che apre la scrittura", async () => {
    const s = await apri();
    scrivi(s.campo, VALIDA);
    await invio(s.campo);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(s.radice.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(bottoneApri(s.radice));
  });

  it("Esc nel campo chiude solo il campo, il fuoco torna al bottone e la scheda non lo vede (evento fermato)", async () => {
    const s = await apri();
    scrivi(s.campo, "123");
    const ev = await tasto(s.campo, "Escape");
    expect(ev.defaultPrevented, "l'Esc arriva alla finestra della scheda, che si chiude").toBe(true);
    expect(s.radice.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(bottoneApri(s.radice));
  });

  for (const nome of ["Salva", "Annulla"]) {
    it(`Esc con il fuoco su «${nome}» chiude solo il campo: la scheda non lo vede e il fuoco torna al bottone`, async () => {
      const s = await apri();
      scrivi(s.campo, "123");
      const b = Array.from(s.radice.querySelectorAll("button")).find((x) => x.textContent?.trim() === nome) as HTMLButtonElement;
      act(() => b.focus());
      const ev = await tasto(b, "Escape");
      expect(ev.defaultPrevented, `Esc da «${nome}» arriva alla finestra della scheda, che si chiude e butta il numero`).toBe(true);
      expect(s.radice.querySelector("input")).toBeNull();
      expect(document.activeElement).toBe(bottoneApri(s.radice));
    });
  }
});
