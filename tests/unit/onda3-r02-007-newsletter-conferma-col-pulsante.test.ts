import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R02-007) — LA CONFERMA DELLA NEWSLETTER SCATTAVA APPENA IL LINK VENIVA APERTO.
 *
 * La GET di /api/newsletter/confirm scriveva subito `active: true` e `confirmed_at`. Un filtro
 * antivirus o un'anteprima che apre il link al posto della persona confermava un consenso che
 * nessuno aveva dato: il doppio consenso non provava più niente. E funzionava anche con la
 * newsletter spenta (NEWSLETTER_ACCESA = false). Ora: la GET mostra una pagina con un pulsante e
 * non tocca il database; la POST del pulsante conferma; spenta, nessuna delle due scrive.
 * Rotta vera, database finto che conta le scritture.
 */

const stato = vi.hoisted(() => ({ accesa: true, scritture: 0, trovata: true }));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({
  ...((await o()) as Record<string, unknown>),
  get NEWSLETTER_ACCESA() { return stato.accesa; },
}));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://mycity.test' } }));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: async () => ({ allowed: true }), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      update: () => { stato.scritture += 1; return q; },
      eq: () => q,
      select: () => q,
      maybeSingle: async () => ({ data: stato.trovata ? { id: 'iscritto-1' } : null, error: null }),
    });
    return { from: () => q };
  },
}));

import { GET, POST } from '@/app/api/newsletter/confirm/route';

const LINK = 'https://mycity.test/api/newsletter/confirm?token=gettone-della-mail';

beforeEach(() => {
  stato.accesa = true;
  stato.scritture = 0;
  stato.trovata = true;
});

describe('R02-007 · aprire il link non conferma: serve il pulsante', () => {
  it('IL CASO CHE ROMPEVA — la GET (il filtro antivirus che apre il link) non scrive niente', async () => {
    const res = await GET(new Request(LINK));
    expect(stato.scritture, 'aprire il link ha confermato l’iscrizione al posto della persona').toBe(0);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
  });

  it('la pagina della GET ha un pulsante che fa la POST sullo stesso gettone', async () => {
    const html = await (await GET(new Request(LINK))).text();
    expect(html).toMatch(/<form method="post" action="\/api\/newsletter\/confirm\?token=gettone-della-mail">/);
    expect(html).toMatch(/<button type="submit">[^<]*conferma/i);
    expect(html).toMatch(/finché non lo premi non sei iscritto/);
  });

  it('il gettone nella pagina è scritto in modo sicuro (niente HTML iniettato)', async () => {
    const html = await (await GET(new Request('https://mycity.test/api/newsletter/confirm?token=%22%3E%3Cscript%3Ex%3C%2Fscript%3E'))).text();
    expect(html).not.toContain('<script>');
  });

  it('la POST del pulsante conferma e porta alla pagina dell’esito', async () => {
    const res = await POST(new Request(LINK, { method: 'POST' }));
    expect(stato.scritture).toBe(1);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://mycity.test/newsletter?esito=confermata');
  });

  it('un link senza gettone porta subito alla pagina del link non valido, senza pulsante', async () => {
    const res = await GET(new Request('https://mycity.test/api/newsletter/confirm'));
    expect(res.headers.get('location')).toBe('https://mycity.test/newsletter?esito=link-non-valido');
    expect(stato.scritture).toBe(0);
  });
});

describe('R02-007 · con la newsletter spenta la conferma non scrive', () => {
  it('IL CASO CHE ROMPEVA — spenta, la POST con un gettone vecchio non attiva nessuno', async () => {
    stato.accesa = false;
    const res = await POST(new Request(LINK, { method: 'POST' }));
    expect(stato.scritture, 'con la newsletter spenta si è registrato un consenso').toBe(0);
    expect(res.status).toBe(409);
    expect(await res.text()).toMatch(/non ha confermato nessuna iscrizione/);
  });

  it('spenta, la GET dice che la newsletter non è attiva e non offre il pulsante', async () => {
    stato.accesa = false;
    const html = await (await GET(new Request(LINK))).text();
    expect(html).toMatch(/La newsletter non è attiva/);
    expect(html).not.toMatch(/<form/);
    expect(stato.scritture).toBe(0);
  });
});
