import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * R16-005 — Le dimensioni del testo devono stare sulla scala dichiarata in
 * app/globals.css (2xs…6xl), non su valori in pixel scritti a mano.
 */
const ROOT = join(__dirname, '..', '..');

/**
 * Misure a mano lasciate di proposito, perché altre prove le fissano per nome.
 * I cinque <h2> di admin/delivery, rider/help e seller/earnings restano a mano perché
 * il-titolo-che-nessuno-ha-misurato-non-grida conta la mediana dei titoli misurati sulla scala:
 * portarli sulla scala la sposta sotto i 20px dell'<h2> di partenza (scelta per Nicola).
 * Chiave: file + misura; valore: quante volte. Nessun'altra misura a mano è ammessa.
 */
const ECCEZIONI: Record<string, Record<string, number>> = {
  'app/admin/delivery/page.tsx': { 'text-[17px]': 2 },
  'app/lavora-con-noi/page.tsx': { 'text-[54px]': 1 },
  'app/rider/help/page.tsx': { 'text-[13px]': 1 },
  'app/rider/onboarding/page.tsx': { 'text-[22px]': 1 },
  'app/rider/orders/[id]/page.tsx': { 'text-[22px]': 1 },
  'app/seller/analytics/page.tsx': { 'text-[13px]': 1 },
  'app/seller/earnings/page.tsx': { 'text-[17px]': 2 },
  'components/MobileTabBar.tsx': { 'text-[11px]': 1 },
  'components/admin/AdminUI.tsx': { 'text-[26px]': 1 },
  'components/store-sections/HeroSection.tsx': { 'text-[34px]': 1 },
};

const FILE = [
  'app/accetta-condizioni/page.tsx',
  'app/admin/activity/page.tsx',
  'app/admin/bozze-sito/page.tsx',
  'app/admin/cod-remittance/page.tsx',
  'app/admin/delivery/page.tsx',
  'app/admin/funnel/page.tsx',
  'app/admin/page.tsx',
  'app/admin/today/page.tsx',
  'app/admin/users/page.tsx',
  'app/favorites/page.tsx',
  'app/globals.css',
  'app/lavora-con-noi/page.tsx',
  'app/messages/page.tsx',
  'app/notifications/page.tsx',
  'app/orders/page.tsx',
  'app/preventivo/[codice]/(demo)/servizi/[servizio]/page.tsx',
  'app/preventivo/[codice]/ConfermaAbbonamento.tsx',
  'app/profile/addresses/page.tsx',
  'app/profile/page.tsx',
  'app/promozioni/page.tsx',
  'app/regali/RegaliClient.tsx',
  'app/rider/availability/page.tsx',
  'app/rider/help/page.tsx',
  'app/rider/history/page.tsx',
  'app/rider/onboarding/page.tsx',
  'app/rider/orders/[id]/page.tsx',
  'app/rider/page.tsx',
  'app/rider/profile/page.tsx',
  'app/rider/reviews/page.tsx',
  'app/seller/abbonamento/page.tsx',
  'app/seller/analytics/page.tsx',
  'app/seller/earnings/page.tsx',
  'app/seller/orders/page.tsx',
  'app/seller/products/ai-batch/page.tsx',
  'app/seller/products/page.tsx',
  'app/seller/servizi/[servizio]/page.tsx',
  'app/sign-in/page.tsx',
  'components/DeliveryMap.tsx',
  'components/LocationPill.tsx',
  'components/MobileTabBar.tsx',
  'components/OrderTimeline.tsx',
  'components/ProductCard.tsx',
  'components/SearchBar.tsx',
  'components/Segnala.tsx',
  'components/account/AccountShell.tsx',
  'components/account/AccountSidebar.tsx',
  'components/admin/AdminUI.tsx',
  'components/admin/ExternalDataPanel.tsx',
  'components/home-sections/ReorderRail.tsx',
  'components/home/HeroStoreCard.tsx',
  'components/home/TrendingNow.tsx',
  'components/orders/ContactSheet.tsx',
  'components/preventivo/DemoShell.tsx',
  'components/products/AllergensAccordion.tsx',
  'components/products/SellerCard.tsx',
  'components/seller/AnalisiAziendale.tsx',
  'components/seller/AnalisiDelBusiness.tsx',
  'components/seller/CanaliAnalizzati.tsx',
  'components/seller/OffertaSuMisura.tsx',
  'components/seller/lavoro-consegnato/AnalisiConsegnata.tsx',
  'components/seller/lavoro-consegnato/PianoEditorialeConsegnato.tsx',
  'components/seller/lavoro-consegnato/SitoConsegnato.tsx',
  'components/seller/lavoro-consegnato/comuni.tsx',
  'components/seller/site/PageSectionsEditor.tsx',
  'components/seller/site/SitePreview.tsx',
  'components/store-sections/HeroSection.tsx',
  'components/store-sections/ReviewsSection.tsx',
  'components/ui/AuthShell.tsx',
  'components/ui/Badge.tsx',
  'components/ui/LegalLayout.tsx',
  'components/ui/MenuSezioni.tsx',
  'components/ui/QualityMarks.tsx',
];

describe('R16-005 scala del testo', () => {
  it.each(FILE)('%s: solo le misure a mano dell\'elenco delle eccezioni', (f) => {
    const src = readFileSync(join(ROOT, f), 'utf8');
    const trovate: Record<string, number> = {};
    for (const m of src.match(/text-\[\d+(?:\.\d+)?px\]/g) ?? []) trovate[m] = (trovate[m] ?? 0) + 1;
    expect(trovate).toEqual(ECCEZIONI[f] ?? {});
  });

  it('ogni file dell\'elenco delle eccezioni e fra i file della voce', () => {
    for (const f of Object.keys(ECCEZIONI)) expect(FILE).toContain(f);
  });

  it('ogni classe text-2xs…text-6xl usata e definita nella configurazione', () => {
    const cfg = readFileSync(join(ROOT, 'tailwind.config.ts'), 'utf8');
    const css = readFileSync(join(ROOT, 'app', 'globals.css'), 'utf8');
    const usate = new Set<string>();
    for (const f of FILE) {
      const src = readFileSync(join(ROOT, f), 'utf8');
      for (const m of src.matchAll(/(?<![\w-])text-(2xs|xs|sm|base|lg|xl|[2-6]xl)(?![\w-])/g)) usate.add(m[1]);
    }
    for (const g of usate) {
      const nelCss = new RegExp(`--text-${g}\\s*:`).test(css);
      const nelConfig = new RegExp(`['"]${g}['"]\\s*:`).test(cfg);
      // xs…4xl sono di serie in Tailwind; 2xs sta nella config; 5xl/6xl di serie e dichiarate nel CSS.
      const diSerie = g !== '2xs';
      expect(nelCss || nelConfig || diSerie, g).toBe(true);
      if (g === '2xs') expect(nelConfig).toBe(true);
    }
  });
});
