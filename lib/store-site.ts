import { z } from 'zod';
import { logger } from './logger';

/**
 * Sito vetrina multi-pagina — tipi, validazione (zod), cataloghi curati e helper puri.
 * Modulo "single source of truth" sul modello di lib/store-customization.ts e
 * lib/store-hours.ts.
 *
 * I dati vivono nella colonna JSONB profiles.store_site (migration 072). La validazione
 * (forma + limiti anti-abuso) è in app, non nel DB. La sanitizzazione del testo ricco e
 * la costruzione degli embed video NON avvengono qui: lo schema accetta/limita i valori,
 * ma l'HTML va sanitizzato a parte (lib/sanitize-html.ts) prima del salvataggio/render.
 *
 * Logica "Shopify": un negozio compone un SITO fatto di PAGINE; ogni pagina è una lista
 * ordinata di SEZIONI (strutturali = riusano i pezzi della vetrina attuale; contenuto =
 * blocchi liberi). Un MENU collega le pagine; un TEMA cambia il look. La HOME è pages[0]
 * con slug '' e si rende su /store/[id]; le pagine custom su /store/[id]/[slug].
 *
 * Retro-compatibilità: store_site assente/{} => `normalizeSite` ritorna `defaultSite()`,
 * una home che riproduce il layout fisso attuale (le sezioni strutturali leggono i dati
 * dove li legge oggi la pagina). Nessuna migrazione dati richiesta.
 */

/* ============================================================================
 * Limiti anti-abuso (esportati, come MAX_FEATURED ecc. di store-customization)
 * ========================================================================== */
export const MAX_PAGES = 8;
export const MAX_SECTIONS_PER_PAGE = 20;
export const MAX_MENU_LINKS = 8;
export const MAX_COLLECTION_PRODUCTS = 24;
export const MAX_GALLERY_ITEMS = 12;
export const MAX_FAQ_ITEMS = 20;
export const RICHTEXT_MAX = 4000;
export const MAX_SLUG = 40;
export const MAX_PAGE_TITLE = 60;
/** Guard sulla dimensione serializzata del sito (anti-abuso). Usata nella route API. */
export const MAX_SITE_BYTES = 65536;

/** Slug riservati per le pagine custom (collidono con file/route del framework). */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'opengraph-image',
  'icon',
  'apple-icon',
  'favicon',
  'sitemap',
  'sitemap.xml',
  'robots',
  'robots.txt',
  'preview',
]);

/* ============================================================================
 * Cataloghi curati (tema + sezioni)
 * ========================================================================== */

export const THEME_KEYS = ['classico', 'moderno', 'editoriale', 'caldo'] as const;
export type ThemeKey = (typeof THEME_KEYS)[number];

export const THEME_PRESETS: { key: ThemeKey; label: string; description: string }[] = [
  { key: 'classico',   label: 'Classico',   description: 'Caldo e tradizionale (default)' },
  { key: 'moderno',    label: 'Moderno',    description: 'Pulito, angoli netti, molto respiro' },
  { key: 'editoriale', label: 'Editoriale', description: 'Tipografia serif, da rivista' },
  { key: 'caldo',      label: 'Caldo',      description: 'Tinte crema, morbido' },
];

export const DEFAULT_THEME: ThemeKey = 'classico';

/** Tutti i tipi di sezione. Strutturali = riusano la vetrina attuale; contenuto = liberi. */
export const SECTION_TYPES = [
  'hero', 'contact', 'hours', 'reviews', 'featured', 'promotions', 'productGrid',
  'richText', 'banner', 'collection', 'gallery', 'video', 'faq',
] as const;
export type SectionType = (typeof SECTION_TYPES)[number];

export const SECTION_CATALOG: {
  type: SectionType; label: string; description: string; group: 'struttura' | 'contenuto';
}[] = [
  { type: 'hero',        label: 'Copertina',          description: 'Cover, logo, nome, badge e social', group: 'struttura' },
  { type: 'contact',     label: 'Contatti',           description: 'Telefono e indirizzo',              group: 'struttura' },
  { type: 'hours',       label: 'Orari',              description: 'Orari di apertura',                 group: 'struttura' },
  { type: 'reviews',     label: 'Recensioni',         description: 'Recensioni dei clienti',            group: 'struttura' },
  { type: 'featured',    label: 'In evidenza',        description: 'Prodotti in evidenza scelti',       group: 'struttura' },
  { type: 'promotions',  label: 'Promozioni',         description: 'Promozioni attive del negozio',     group: 'struttura' },
  { type: 'productGrid', label: 'Tutti i prodotti',   description: 'Griglia con ricerca e filtri',      group: 'struttura' },
  { type: 'richText',    label: 'Testo',              description: 'Titolo e testo formattato',         group: 'contenuto' },
  { type: 'banner',      label: 'Banner',             description: 'Immagine con titolo e pulsante',    group: 'contenuto' },
  { type: 'collection',  label: 'Collezione prodotti',description: 'Prodotti scelti o per categoria',   group: 'contenuto' },
  { type: 'gallery',     label: 'Galleria',           description: 'Galleria di immagini',              group: 'contenuto' },
  { type: 'video',       label: 'Video',              description: 'Video YouTube o Vimeo',             group: 'contenuto' },
  { type: 'faq',         label: 'FAQ',                description: 'Domande e risposte',                group: 'contenuto' },
];

export function sectionLabel(type: string): string {
  return SECTION_CATALOG.find((s) => s.type === type)?.label ?? type;
}
export function themeLabel(key: string): string {
  return THEME_PRESETS.find((t) => t.key === key)?.label ?? key;
}

/* ============================================================================
 * Schemi di validazione (zod)
 * ========================================================================== */

const idSchema = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'ID non valido');

/** URL assoluto https (immagini storage, link esterni). http e altri schemi rifiutati. */
const httpsUrlSchema = z
  .string()
  .trim()
  .url('URL non valido')
  .max(500)
  .refine((v) => /^https:\/\//i.test(v), 'Deve iniziare con https://');

/** URL https oppure stringa vuota (campo immagine non ancora compilato nell'editor). */
const optionalHttpsUrl = z.union([z.literal(''), httpsUrlSchema]);

const shortText = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Slug pagina: '' = home; altrimenti kebab-case, non riservato. */
const pageSlugSchema = z.union([
  z.literal(''),
  z
    .string()
    .trim()
    .max(MAX_SLUG)
    .regex(SLUG_RE, 'Solo lettere minuscole, numeri e trattini')
    .refine((s) => !RESERVED_SLUGS.has(s), 'Slug riservato dal sistema'),
]);

/* ---- Target di una CTA / link ---- */
const ctaTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('category'), categorySlug: z.string().trim().min(1, 'Scegli una categoria').max(80) }),
  z.object({ kind: z.literal('product'), productId: z.string().uuid('Scegli un prodotto') }),
  z.object({ kind: z.literal('page'), pageId: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('external'), url: httpsUrlSchema }),
]);
export type CTATarget = z.infer<typeof ctaTargetSchema>;

/* ---- Config per tipo di sezione ---- */
const emptyConfig = z.object({}).default({});

const heroConfig = z
  .object({
    showBadges: z.boolean().default(true),
    showSocials: z.boolean().default(true),
    showDescription: z.boolean().default(true),
  })
  .default({});

const richTextConfig = z.object({
  heading: shortText(120),
  // HTML vincolato; va sanitizzato prima di salvare/renderizzare (lib/sanitize-html.ts).
  body: z.string().max(RICHTEXT_MAX).default(''),
});

const bannerConfig = z.object({
  imageUrl: optionalHttpsUrl,
  // Testo alternativo della foto (facoltativo: i siti già salvati non lo hanno). Vuoto = foto di sfondo.
  alt: shortText(160),
  heading: shortText(120),
  subheading: shortText(200),
  overlay: z.enum(['light', 'dark', 'none']).default('dark'),
  cta: z
    .object({ label: z.string().trim().min(1).max(40), target: ctaTargetSchema })
    .optional(),
});

const collectionSourceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('manual'),
    productIds: z.array(z.string().uuid()).max(MAX_COLLECTION_PRODUCTS).default([]),
  }),
  z.object({
    kind: z.literal('category'),
    categoryId: z.string().uuid('Scegli una categoria'),
    limit: z.number().int().min(4).max(MAX_COLLECTION_PRODUCTS).default(12),
  }),
]);

const collectionConfig = z.object({
  heading: shortText(120),
  source: collectionSourceSchema,
  layout: z.enum(['grid', 'carousel']).default('grid'),
});

const galleryConfig = z.object({
  heading: shortText(120),
  items: z
    .array(z.object({ url: httpsUrlSchema, alt: shortText(120) }))
    .max(MAX_GALLERY_ITEMS)
    .default([]),
});

const videoConfig = z
  .object({
    heading: shortText(120),
    provider: z.enum(['youtube', 'vimeo']).default('youtube'),
    // ID solo (mai HTML embed): vuoto ammesso (sezione non ancora compilata).
    videoId: z.string().trim().max(32).default(''),
  })
  .superRefine((v, ctx) => {
    if (!v.videoId) return; // vuoto = sezione incompleta, il render la salta
    const ok = v.provider === 'youtube'
      ? /^[A-Za-z0-9_-]{11}$/.test(v.videoId)
      : /^[0-9]{6,12}$/.test(v.videoId);
    if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'ID video non valido', path: ['videoId'] });
  });

const faqConfig = z.object({
  heading: shortText(120),
  items: z
    .array(z.object({ q: z.string().trim().min(1).max(200), a: z.string().trim().min(1).max(1000) }))
    .max(MAX_FAQ_ITEMS)
    .default([]),
});

/** Costruttore di uno schema-sezione discriminato su `type`. */
function section<T extends SectionType, C extends z.ZodTypeAny>(type: T, config: C) {
  return z.object({
    id: idSchema,
    type: z.literal(type),
    enabled: z.boolean().default(true),
    config,
  });
}

const sectionSchema = z.discriminatedUnion('type', [
  section('hero', heroConfig),
  section('contact', emptyConfig),
  section('hours', emptyConfig),
  section('reviews', emptyConfig),
  section('featured', emptyConfig),
  section('promotions', emptyConfig),
  section('productGrid', emptyConfig),
  section('richText', richTextConfig),
  section('banner', bannerConfig),
  section('collection', collectionConfig),
  section('gallery', galleryConfig),
  section('video', videoConfig),
  section('faq', faqConfig),
]);
export type SiteSection = z.infer<typeof sectionSchema>;

const pageSchema = z.object({
  id: idSchema,
  slug: pageSlugSchema,
  title: z.string().trim().min(1).max(MAX_PAGE_TITLE),
  visibility: z.enum(['public', 'hidden']).default('public'),
  seo: z
    .object({
      title: shortText(70),
      description: shortText(180),
      noindex: z.boolean().default(false),
    })
    .default({}),
  sections: z.array(sectionSchema).max(MAX_SECTIONS_PER_PAGE).default([]),
});
export type SitePage = z.infer<typeof pageSchema>;

const menuLinkSchema = z.object({
  id: idSchema,
  label: z.string().trim().min(1).max(30),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('home') }),
    z.object({ kind: z.literal('page'), pageId: z.string().min(1).max(64) }),
    z.object({ kind: z.literal('external'), url: httpsUrlSchema }),
  ]),
});
export type MenuLink = z.infer<typeof menuLinkSchema>;

/**
 * Un link lasciato a metà nell'editor (nome vuoto, pagina non scelta, indirizzo non finito): la
 * stessa forma di un link, senza i controlli di completezza.
 */
const menuLinkBozzaSchema = z.object({
  id: idSchema,
  label: z.string().max(30),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('home') }),
    z.object({ kind: z.literal('page'), pageId: z.string().max(64) }),
    z.object({ kind: z.literal('external'), url: z.string().max(500) }),
  ]),
});

const menuSchema = z
  .object({
    enabled: z.boolean().default(false),
    links: z.array(menuLinkSchema).max(MAX_MENU_LINKS).default([]),
  })
  .default({ enabled: false, links: [] });

/**
 * Menu spento: i link non si vedono nell'editor, quindi uno lasciato a metà (nome vuoto)
 * non deve bloccare «Salva sito». Ma non deve nemmeno sparire in silenzio: si conserva com'è,
 * e quando il menu si riaccende torna nell'editor e il controllo è quello di sempre (a menu
 * acceso il salvataggio lo rifiuta e dice quale link completare). I link completi si
 * controllano come sempre.
 * Vale solo col menu spento in modo esplicito (`enabled: false`, come lo scrive l'editor):
 * se `enabled` manca o il menu è acceso, nessun cambio, il controllo resta com'è.
 */
const menuSpentoSchema = z.object({
  enabled: z.literal(false),
  links: z.array(z.union([menuLinkSchema, menuLinkBozzaSchema])).max(MAX_MENU_LINKS).default([]),
});

const menuLettoSchema = z.unknown().transform((menu, ctx): z.infer<typeof menuSchema> => {
  const spento = !!menu && typeof menu === 'object' && (menu as { enabled?: unknown }).enabled === false;
  const r = (spento ? menuSpentoSchema : menuSchema).safeParse(menu);
  if (r.success) return r.data;
  r.error.issues.forEach((issue) => ctx.addIssue(issue));
  return z.NEVER;
});

export const storeSiteSchema = z
  .object({
    theme: z.enum(THEME_KEYS).default(DEFAULT_THEME),
    pages: z.array(pageSchema).min(1).max(MAX_PAGES),
    menu: menuLettoSchema,
  })
  .superRefine((site, ctx) => {
    // Slug unici (collisione = pagine irraggiungibili in routing).
    const seen = new Set<string>();
    site.pages.forEach((p, i) => {
      if (seen.has(p.slug)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Slug duplicato: "${p.slug || 'home'}"`,
          path: ['pages', i, 'slug'],
        });
      }
      seen.add(p.slug);
    });
  });

export type StoreSite = z.infer<typeof storeSiteSchema>;

/* ============================================================================
 * Default + normalizzazione (retro-compatibilità)
 * ========================================================================== */

/** Le sezioni della home di default = layout fisso attuale, nello stesso ordine. */
export function defaultHomeSections(): SiteSection[] {
  return [
    { id: 'hero',        type: 'hero',        enabled: true, config: { showBadges: true, showSocials: true, showDescription: true } },
    { id: 'contact',     type: 'contact',     enabled: true, config: {} },
    { id: 'hours',       type: 'hours',       enabled: true, config: {} },
    { id: 'reviews',     type: 'reviews',     enabled: true, config: {} },
    { id: 'featured',    type: 'featured',    enabled: true, config: {} },
    { id: 'promotions',  type: 'promotions',  enabled: true, config: {} },
    { id: 'productGrid', type: 'productGrid', enabled: true, config: {} },
  ];
}

/** Sito di default: una sola pagina home che riproduce la vetrina attuale. */
export function defaultSite(): StoreSite {
  return {
    theme: DEFAULT_THEME,
    pages: [
      {
        id: 'home',
        slug: '',
        title: 'Home',
        visibility: 'public',
        seo: { noindex: false },
        sections: defaultHomeSections(),
      },
    ],
    menu: { enabled: false, links: [] },
  };
}

/** Una parte del sito salvato lasciata fuori alla lettura perché non valida. */
export type ParteScartata = { dove: string; motivo: string };

const primoMotivo = (e: z.ZodError) => e.issues[0]?.message ?? 'non valido';

/**
 * Legge il sito salvato PARTE PER PARTE e dice cosa ha dovuto lasciare fuori.
 * Prima un solo blocco fuori regola (un testo che la pulizia del server aveva allungato oltre il
 * tetto) faceva tornare TUTTO il sito quello di partenza: pagine in «non trovata», menu spento,
 * tema «classico», e il primo «Salva sito» dall'editor lo scriveva nel database. Ora si scarta
 * solo il blocco (o il link, o la pagina) che non va, come fa la home del sito.
 */
export function leggiSito(raw: unknown): { site: StoreSite; scartate: ParteScartata[] } {
  if (isDefaultSite(raw)) return { site: defaultSite(), scartate: [] };
  const intero = storeSiteSchema.safeParse(raw);
  if (intero.success && intero.data.pages.length > 0) return { site: intero.data, scartate: [] };

  const grezzo = raw as { theme?: unknown; pages?: unknown; menu?: unknown };
  const scartate: ParteScartata[] = [];

  const tema = z.enum(THEME_KEYS).default(DEFAULT_THEME).safeParse(grezzo.theme);
  if (!tema.success) scartate.push({ dove: 'tema', motivo: primoMotivo(tema.error) });

  const pages: SitePage[] = [];
  const slugs = new Set<string>();
  (Array.isArray(grezzo.pages) ? grezzo.pages : []).forEach((p: unknown, i: number) => {
    const obj = p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
    const guscio = pageSchema.safeParse({ ...obj, sections: [] });
    if (!guscio.success) {
      scartate.push({ dove: `pagina ${i + 1}`, motivo: primoMotivo(guscio.error) });
      return;
    }
    const dove = `pagina «${guscio.data.title}»`;
    // R09-015 — La home valida non la taglia mai il limite: se le pagine sono già al massimo, si toglie
    // l'ultima pagina letta (che non è la home, perché la home non c'è ancora) e la home prende il suo posto.
    if (guscio.data.slug === '' && !slugs.has('') && pages.length >= MAX_PAGES) {
      const fuori = pages.pop() as SitePage;
      slugs.delete(fuori.slug);
      scartate.push({ dove: `pagina «${fuori.title}»`, motivo: `oltre il massimo di ${MAX_PAGES} pagine: tolta per tenere la home` });
    }
    if (slugs.has(guscio.data.slug) || pages.length >= MAX_PAGES) {
      scartate.push({ dove, motivo: pages.length >= MAX_PAGES ? `oltre il massimo di ${MAX_PAGES} pagine` : 'indirizzo doppio' });
      return;
    }
    const sections: SiteSection[] = [];
    (Array.isArray(obj.sections) ? obj.sections : []).forEach((s: unknown, k: number) => {
      const letta = sectionSchema.safeParse(s);
      if (!letta.success) scartate.push({ dove: `${dove}, blocco ${k + 1}`, motivo: primoMotivo(letta.error) });
      else if (sections.length >= MAX_SECTIONS_PER_PAGE) scartate.push({ dove: `${dove}, blocco ${k + 1}`, motivo: `oltre il massimo di ${MAX_SECTIONS_PER_PAGE} blocchi` });
      else sections.push(letta.data);
    });
    slugs.add(guscio.data.slug);
    pages.push({ ...guscio.data, sections });
  });

  // Se la home salvata è stata scartata, non la sostituisce la prima pagina personalizzata (homePage
  // ripiega sulla prima pagina): si rimette la home di partenza e si dice che l'originale è stata tolta.
  const avevaLaHome = (Array.isArray(grezzo.pages) ? grezzo.pages : []).some(
    (p: unknown) => !!p && typeof p === 'object' && (p as { slug?: unknown }).slug === '',
  );
  if (avevaLaHome && pages.length > 0 && !pages.some((p) => p.slug === '')) {
    const home = defaultSite().pages[0];
    const ids = new Set(pages.map((p) => p.id));
    let n = 1;
    while (ids.has(home.id)) home.id = `home-${n++}`;
    if (pages.length >= MAX_PAGES) {
      const fuori = pages.pop() as SitePage;
      scartate.push({ dove: `pagina «${fuori.title}»`, motivo: `oltre il massimo di ${MAX_PAGES} pagine, dopo aver rimesso la home` });
    }
    pages.unshift(home);
    scartate.push({ dove: 'home', motivo: 'la home salvata non era valida: al suo posto la home di partenza' });
  }

  let menu: StoreSite['menu'] = { enabled: false, links: [] };
  const menuLetto = menuLettoSchema.safeParse(grezzo.menu);
  if (menuLetto.success) {
    menu = menuLetto.data;
  } else {
    const m = grezzo.menu && typeof grezzo.menu === 'object' ? (grezzo.menu as { enabled?: unknown; links?: unknown }) : {};
    const linkSchema = m.enabled === false ? z.union([menuLinkSchema, menuLinkBozzaSchema]) : menuLinkSchema;
    const links: MenuLink[] = [];
    (Array.isArray(m.links) ? m.links : []).forEach((l: unknown, k: number) => {
      const letto = linkSchema.safeParse(l);
      if (!letto.success) scartate.push({ dove: `menu, link ${k + 1}`, motivo: primoMotivo(letto.error) });
      else if (links.length >= MAX_MENU_LINKS) scartate.push({ dove: `menu, link ${k + 1}`, motivo: `oltre il massimo di ${MAX_MENU_LINKS} link` });
      else links.push(letto.data as MenuLink);
    });
    menu = { enabled: m.enabled === true, links };
  }

  const finale = storeSiteSchema.safeParse({
    theme: tema.success ? tema.data : DEFAULT_THEME,
    pages: pages.length > 0 ? pages : defaultSite().pages,
    menu,
  });
  if (!finale.success) return { site: defaultSite(), scartate: [...scartate, { dove: 'sito', motivo: primoMotivo(finale.error) }] };
  return { site: finale.data, scartate };
}

/** Normalizza un valore qualsiasi (incl. JSONB dal DB) a uno StoreSite renderizzabile. */
export function normalizeSite(raw: unknown): StoreSite {
  const { site, scartate } = leggiSito(raw);
  // Una parte lasciata fuori non sparisce in silenzio: resta scritto quale e perché.
  if (scartate.length > 0) logger.warn('[vetrina] parti del sito salvato scartate perché non valide', { scartate });
  return site;
}

/** Vero se il sito è "vuoto" (nessuna personalizzazione salvata): render = default. */
export function isDefaultSite(raw: unknown): boolean {
  return !raw || typeof raw !== 'object' || Object.keys(raw as object).length === 0;
}

/* ============================================================================
 * Helper puri (unit-testabili)
 * ========================================================================== */

export function homePage(site: StoreSite): SitePage {
  return site.pages.find((p) => p.slug === '') ?? site.pages[0];
}

export function pageBySlug(site: StoreSite, slug: string): SitePage | undefined {
  if (slug === '') return homePage(site);
  return site.pages.find((p) => p.slug === slug);
}

export function pageById(site: StoreSite, id: string): SitePage | undefined {
  return site.pages.find((p) => p.id === id);
}

/** Sezioni effettivamente da renderizzare (solo quelle attive). */
export function enabledSections(page: SitePage | undefined): SiteSection[] {
  return (page?.sections ?? []).filter((s) => s.enabled);
}

export type ResolvedMenuLink = {
  id: string;
  label: string;
  href: string;
  external: boolean;
  /** slug della pagina interna ('' = home), null per link esterni. Per evidenziare l'attivo. */
  slug: string | null;
};

/** Costruisce i link del menu risolti e validati (scarta pagine assenti/nascoste). */
export function resolveMenu(site: StoreSite, storeId: string): ResolvedMenuLink[] {
  if (!site.menu.enabled) return [];
  const base = `/store/${storeId}`;
  const out: ResolvedMenuLink[] = [];
  for (const l of site.menu.links) {
    if (l.target.kind === 'home') {
      out.push({ id: l.id, label: l.label, href: base, external: false, slug: '' });
    } else if (l.target.kind === 'page') {
      const p = pageById(site, l.target.pageId);
      if (p && p.visibility === 'public') {
        out.push({
          id: l.id,
          label: l.label,
          href: p.slug === '' ? base : `${base}/${p.slug}`,
          external: false,
          slug: p.slug,
        });
      }
    } else {
      out.push({ id: l.id, label: l.label, href: l.target.url, external: true, slug: null });
    }
  }
  return out;
}

/** href risolto di una CTA (banner). null se la pagina target non esiste. */
export function ctaHref(target: CTATarget, storeId: string, site: StoreSite): string | null {
  switch (target.kind) {
    case 'external':
      return target.url;
    case 'product':
      return `/product/${target.productId}`;
    case 'category':
      // Il pulsante resta nel negozio: /category/<slug> è la pagina di tutta la città, con i
      // prodotti degli altri negozi, e la vetrina portava via i suoi clienti. Si apre la vetrina
      // del negozio, con la categoria scritta nell'indirizzo.
      return `/store/${storeId}?categoria=${encodeURIComponent(target.categorySlug)}`;
    case 'page': {
      const p = pageById(site, target.pageId);
      if (!p) return null;
      return p.slug === '' ? `/store/${storeId}` : `/store/${storeId}/${p.slug}`;
    }
    default:
      return null;
  }
}

/** Dimensione serializzata del sito (per il guard anti-abuso). */
export function siteByteSize(site: unknown): number {
  try {
    return JSON.stringify(site).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** ID breve sicuro per chiavi React / id di pagine e sezioni (editor). */
export function newId(): string {
  const raw =
    (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function')
      ? globalThis.crypto.randomUUID()
      : `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return raw.replace(/[^A-Za-z0-9_-]/g, '');
}

/** Genera uno slug kebab-case sicuro da un titolo (accenti rimossi, lunghezza limitata). */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG);
}

/** Crea una nuova pagina con slug unico derivato dal titolo (mai riservato/duplicato). */
export function newPage(title: string, site: StoreSite): SitePage {
  const taken = new Set(site.pages.map((p) => p.slug));
  const base = slugify(title) || 'pagina';
  let slug = base;
  let n = 2;
  while (taken.has(slug) || RESERVED_SLUGS.has(slug)) slug = `${base}-${n++}`;
  return {
    id: newId(),
    slug,
    title: title.trim().slice(0, MAX_PAGE_TITLE) || 'Pagina',
    visibility: 'public',
    seo: { noindex: false },
    sections: [],
  };
}

/** Crea una nuova sezione del tipo dato con config di default sensata (editor). */
export function newSection(type: SectionType): SiteSection {
  const id = newId();
  switch (type) {
    case 'hero':
      return { id, type, enabled: true, config: { showBadges: true, showSocials: true, showDescription: true } };
    case 'richText':
      return { id, type, enabled: true, config: { heading: '', body: '' } };
    case 'banner':
      return { id, type, enabled: true, config: { imageUrl: '', heading: '', subheading: '', overlay: 'dark' } };
    case 'collection':
      return { id, type, enabled: true, config: { heading: '', source: { kind: 'manual', productIds: [] }, layout: 'grid' } };
    case 'gallery':
      return { id, type, enabled: true, config: { heading: '', items: [] } };
    case 'video':
      return { id, type, enabled: true, config: { heading: '', provider: 'youtube', videoId: '' } };
    case 'faq':
      return { id, type, enabled: true, config: { heading: '', items: [] } };
    default:
      // strutturali senza config (contact/hours/reviews/featured/promotions/productGrid)
      return { id, type, enabled: true, config: {} } as SiteSection;
  }
}
