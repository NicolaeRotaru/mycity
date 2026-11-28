import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Onda 3, R14-014 — Chi è iscritto alla newsletter senza account ha un link che lo toglie dalla lista.
 *
 * Lucia lascia l'email nel piede del sito e conferma. Mesi dopo riceve la prima newsletter (spedita
 * con `sendEmail`, tipo 'marketing'), clicca «Annulla l'iscrizione con un clic»: il link era firmato
 * sempre con l'ambito 'marketing', e `disiscrivi` (migrazione 118) con 'marketing' cerca solo un
 * account. Lucia non ce l'ha: restava in lista e il sito le diceva «non trovato».
 *
 * Il vero lib/email/client.ts (Resend finto via fetch) e la vera rotta /api/unsubscribe; `disiscrivi`
 * fa qui quello che fa la 118: con 'newsletter' spegne la riga della lista E le promozioni dell'account,
 * con 'marketing' solo l'account.
 */

const db = vi.hoisted(() => ({
  lista: [] as Array<{ email: string; active: boolean }>,
  account: [] as Array<{ email: string; email_marketing: boolean }>,
}));

vi.mock('@/lib/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {}, spesa: () => {} } }));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: async () => ({ allowed: true }), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    rpc: async (nome: string, a: { p_email: string; p_ambito: string }) => {
      if (nome !== 'disiscrivi') return { data: null, error: null };
      let newsletter = 0;
      let profilo = 0;
      if (a.p_ambito === 'newsletter') {
        for (const r of db.lista) if (r.email === a.p_email) { r.active = false; newsletter++; }
      }
      for (const u of db.account) if (u.email === a.p_email) { u.email_marketing = false; profilo++; }
      return { data: { ok: newsletter + profilo > 0, newsletter, profilo }, error: null };
    },
  }),
}));

const spedite: string[] = [];
const servizioDiPosta = async (_url: unknown, init?: RequestInit): Promise<Response> => {
  spedite.push(String(init?.body ?? ''));
  return new Response(JSON.stringify({ id: `msg-${spedite.length}` }), { status: 200 });
};

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('fetch', servizioDiPosta);
  spedite.length = 0;
  db.lista = [{ email: 'lucia@example.it', active: true }];
  db.account = [{ email: 'mario@example.it', email_marketing: true }];
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity.example');
  vi.stubEnv('RESEND_API_KEY', 're_prova');
  vi.stubEnv('RESEND_FROM', 'MyCity <novita@mycity.example>');
  vi.stubEnv('UNSUBSCRIBE_SECRET', 'segreto-di-prova-abbastanza-lungo');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Spedisce la newsletter e restituisce il gettone del link «annulla l'iscrizione» che c'è dentro. */
async function newsletterA(email: string): Promise<string> {
  const { sendEmail } = await import('@/lib/email/client');
  const esito = await sendEmail({ to: email, subject: 'Le novità di dicembre', html: '<p>Ciao!</p>', tipo: 'marketing' });
  expect(esito.ok).toBe(true);
  const corpo = JSON.parse(spedite[spedite.length - 1]) as { html: string };
  const trovato = /api\/unsubscribe\?token=([^"&]+)/.exec(corpo.html);
  expect(trovato, 'la newsletter non porta il link per smettere').toBeTruthy();
  return decodeURIComponent(trovato![1]);
}

async function clicca(gettone: string): Promise<string> {
  const { POST } = await import('@/app/api/unsubscribe/route');
  const r = await POST(new Request(`https://mycity.example/api/unsubscribe?token=${encodeURIComponent(gettone)}`, { method: 'POST' }));
  return r.headers.get('location') ?? '';
}

describe('onda 3 · R14-014 — il link della newsletter toglie dalla lista anche chi non ha un account', () => {
  it('IL CASO CHE ROMPEVA — Lucia (solo lista, niente account) clicca «annulla l iscrizione»: esce dalla lista', async () => {
    const gettone = await newsletterA('lucia@example.it');
    const dove = await clicca(gettone);

    expect(dove, 'Lucia finisce su «non trovato» e resta in lista').toContain('disiscrizione=fatta');
    expect(db.lista[0].active, 'Lucia resta iscritta e continua a ricevere').toBe(false);
  });

  it('chi ha un account e clicca da una email commerciale spegne le promozioni come prima', async () => {
    const gettone = await newsletterA('mario@example.it');
    expect(await clicca(gettone)).toContain('disiscrizione=fatta');
    expect(db.account[0].email_marketing).toBe(false);
  });

  it('chi spedisce può ancora chiedere il solo ambito dell account', async () => {
    const { sendEmail } = await import('@/lib/email/client');
    const { verificaDisiscrizione } = await import('@/lib/email/unsubscribe');
    await sendEmail({ to: 'mario@example.it', subject: 'x', html: '<p>x</p>', tipo: 'marketing', ambitoDisiscrizione: 'marketing' });
    const corpo = JSON.parse(spedite[spedite.length - 1]) as { html: string };
    const gettone = decodeURIComponent(/token=([^"&]+)/.exec(corpo.html)![1]);
    expect(verificaDisiscrizione(gettone)?.ambito).toBe('marketing');
  });
});
