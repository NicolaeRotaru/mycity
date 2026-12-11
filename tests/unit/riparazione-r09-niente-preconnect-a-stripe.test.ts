import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Il sito non carica js.stripe.com (niente @stripe/stripe-js): la testata non apre una connessione per niente. */
describe('testata del sito', () => {
  it('non fa il preconnect a js.stripe.com', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'layout.tsx'), 'utf8');
    expect(src).not.toMatch(/rel="preconnect"[^>]*js\.stripe\.com/);
  });
});
