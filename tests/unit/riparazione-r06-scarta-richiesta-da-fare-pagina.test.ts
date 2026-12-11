// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { disegna, scrivi, aspetta } from './aiuti/cabina-admin';

/**
 * R06 — La pagina admin «Richieste dei negozi» mostra anche le richieste ancora «da fare» (quelle che l'AD non ha
 * preparato) e per ognuna un «Scarta», come quello delle richieste pronte: primo clic apre le due righe facoltative
 * per il negozio, il secondo conferma e manda la decisione alla rotta.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => (k === 'loading' ? 'Carico…' : k) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children),
}));

type Chiamata = { url: string; metodo: string; corpo: unknown };
let chiamate: Chiamata[] = [];
let chiudi: (() => void) | null = null;

afterEach(() => {
  chiudi?.();
  chiudi = null;
  chiamate = [];
  vi.unstubAllGlobals();
  toast.success.mockClear();
  toast.error.mockClear();
});

const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });
const FERMA = { id: 'r-ferma', negozio: 'Forno Bianchi', testo: 'Mettete le focacce del sabato', creataIl: '2026-12-01T09:00:00.000Z', notaNicola: null };

function rete(ferme: unknown[] | undefined) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const metodo = init?.method ?? 'GET';
    chiamate.push({ url: String(url), metodo, corpo: init?.body ? JSON.parse(init.body) : null });
    if (metodo === 'POST') return json({ ok: true, data: { id: 'r-ferma', stato: 'scartata', negozioAvvisato: true } });
    if (String(url).includes('da_fare=1')) {
      return json({ ok: true, data: ferme === undefined ? { attiva: true, daFare: 0 } : { attiva: true, daFare: ferme.length, ferme } });
    }
    return json({ ok: true, data: { attiva: true, daFare: ferme?.length ?? 0, daApprovare: 0, richieste: [] } });
  }));
}

async function pagina() {
  const { default: Pagina } = await import('@/app/admin/richieste-negozi/page');
  const r = await disegna(createElement(() => createElement(Pagina) as never));
  chiudi = r.chiudi;
  return r.host;
}

const bottone = (host: HTMLElement, testo: string) =>
  [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === testo) as HTMLButtonElement | undefined;
const clic = async (b: HTMLElement) => { await act(async () => { b.click(); }); await aspetta(); };

describe('R06 — pagina admin: le richieste «da fare» si possono scartare', () => {
  it('la richiesta ferma si vede, e «Scarta» → «Conferma: scarta» manda la decisione con la nota', async () => {
    rete([FERMA]);
    const host = await pagina();

    const voci = host.querySelectorAll('[data-testid="richiesta-da-fare"]');
    expect(voci, 'la richiesta ancora da fare non compare nella pagina').toHaveLength(1);
    expect(voci[0].textContent).toContain('Forno Bianchi');
    expect(voci[0].textContent).toContain('Mettete le focacce del sabato');

    const scarta = bottone(host, 'Scarta');
    expect(scarta, 'manca il bottone «Scarta» per la richiesta da fare').toBeTruthy();
    await clic(scarta!);
    expect(chiamate.filter((c) => c.metodo === 'POST'), 'il primo clic apre la nota, non decide').toHaveLength(0);
    const campo = host.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(campo, 'il primo clic apre le due righe per il negozio').toBeTruthy();
    await scrivi(campo!, 'Le avete già in vetrina');
    const conferma = bottone(host, 'Conferma: scarta');
    expect(conferma).toBeTruthy();
    await clic(conferma!);

    const post = chiamate.filter((c) => c.metodo === 'POST');
    expect(post).toHaveLength(1);
    expect(post[0].url).toBe('/api/admin/richieste-negozi');
    expect(post[0].corpo).toEqual({ id: 'r-ferma', azione: 'scarta', nota: 'Le avete già in vetrina' });
    expect(toast.success).toHaveBeenCalled();
  });

  it('senza richieste ferme la sezione non compare', async () => {
    rete([]);
    const host = await pagina();
    expect(host.querySelectorAll('[data-testid="richiesta-da-fare"]')).toHaveLength(0);
    expect(host.textContent).not.toContain('Ancora da preparare per l');
  });
});
