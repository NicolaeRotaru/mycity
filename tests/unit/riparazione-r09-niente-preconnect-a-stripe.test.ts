import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Il sito non carica js.stripe.com (niente @stripe/stripe-js) e il browser non chiama mai api.stripe.com:
 * si paga con un redirect. La testata non apre connessioni né risolve nomi per niente. Turnstile invece
 * carica davvero da challenges.cloudflare.com (components/Turnstile.tsx, modulo newsletter nel piede).
 */
const src = readFileSync(join(process.cwd(), 'app', 'layout.tsx'), 'utf8');
const link = [...src.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);
const verso = (rel: RegExp, host: RegExp) => link.filter((l) => rel.test(l) && host.test(l));

describe('testata del sito', () => {
  it('non fa il preconnect né il dns-prefetch a js.stripe.com o api.stripe.com', () => {
    expect(verso(/rel=["'{]*(preconnect|dns-prefetch)\b/, /(js|api)\.stripe\.com/)).toEqual([]);
  });

  it('tiene il dns-prefetch a challenges.cloudflare.com, che Turnstile usa', () => {
    expect(verso(/rel=["'{]*dns-prefetch\b/, /https:\/\/challenges\.cloudflare\.com/)).toHaveLength(1);
  });
});
