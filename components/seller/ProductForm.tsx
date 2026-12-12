'use client';

import { QUANDO_SI_PUO_LA_VELOCE, VELOCE_IN_MINUTI } from '@/lib/promessa-consegna';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Eye, Image as ImageIcon, ScanLine, Trash2, Save, FileText, Bike, Truck, Wand2, ArrowUpDown, Loader2 } from 'lucide-react';
import PhotoFillButton, { ExtractedProduct } from '@/components/seller/PhotoFillButton';
import ProductChatAssistant, {
  type ProductChatSnapshot,
  type ProductEditPatch,
} from '@/components/seller/ProductChatAssistant';
import ImproveAllPanel from '@/components/seller/ImproveAllPanel';
import QuickAiTools from '@/components/seller/QuickAiTools';
import VoiceProductButton from '@/components/seller/VoiceProductButton';
import ProductImagesField from '@/components/seller/ProductImagesField';
import AttributesFields from '@/components/seller/AttributesFields';
import BarcodeScanner from '@/components/seller/BarcodeScanner';
import AIDescriptionButton from '@/components/AIDescriptionButton';
import { Button } from '@/components/ui/Button';
import { Input, Textarea, Select, Checkbox } from '@/components/ui/Field';
import { getAttributesForCategory, AI_ATTR_TO_FIELD, attributoSpuntato, findLabelForKey, NESSUN_ALLERGENE } from '@/lib/category-attributes';
import { cn } from '@/lib/cn';
import { supabase } from '@/lib/supabase/client';
import { apiErrorMessage, friendlyError } from '@/lib/errors';
import { formatPrice } from '@/lib/format';
import { scontoMostrato } from '@/lib/sconto-mostrato';
import { uploadProductImages } from '@/lib/products/uploadImages';
import { cosaMancaDopoLaModifica } from '@/lib/products/prontoPerLaVendita';
import {
  avvisoDopoIlPatch,
  chiaveCampo,
  esitoDelPiano,
  patchAiPerIlForm,
  pianoPatchPerIlModulo,
  propostaPerIlModulo,
  separaCampiDichiarativi,
  unisciVociDaControllare,
  type EsitoPatchModulo,
  type VoceDaControllare,
} from '@/lib/products/aiPatch';
import { dilloDopoIlPatch } from '@/components/seller/dilloDopoIlPatch';
import { colonneDelPatchAi } from '@/lib/products/salvataggio-tracciato';
import { categoriaAlimentare } from '@/lib/ordini/recesso';
import { SCEGLI_LA_SOTTOCATEGORIA } from '@/lib/ordini/recesso-per-categoria';
import { useFormAutosave } from '@/lib/hooks/useFormAutosave';
import { AI_NEGOZI_ACCESA, SFONDO_BIANCO_ACCESO } from '@/lib/funzioni-al-lancio';
import {
  createProductSchema,
  buildProductPayload,
  durataValida,
  scortaCambiata,
  condizioneDalSuggerimento,
  UNIT_OPTIONS,
  UNIT_SUFFIX,
  CONDITION_LABELS,
  CONDIZIONI_DA_SCEGLIERE,
  condizioneDaScegliere,
  NOME_PRODOTTO_MAX,
  lunghezzaNomeProdotto,
  type ProductUnit,
  type ProductCondition,
  type ProductFormValues,
} from '@/lib/products/schema';
import {
  type ProductVariant,
  totalVariantStock,
  reconcileVariants,
  deriveOptionGroups,
  contaCombinazioni,
  MAX_VARIANTS,
  MAX_OPTION_TYPES,
  MAX_OPTION_VALUES,
  type VariantOptionType,
} from '@/lib/products/variants';
import { leggiPrezzo } from '@/app/seller/products/import/csv';
import {
  DOVE_SI_FA,
  DURATA_MASSIMA,
  DURATA_MINIMA,
  ETICHETTE_DOVE,
  type DoveSiFa,
  type TipoDiAnnuncio,
} from '@/lib/products/servizio';

/**
 * R02-021 — Perché questi assi non entrano nei tetti di lib/products/variants.ts, o `null` se entrano.
 * `reconcileVariants` (via buildCombinations) taglia in silenzio quello che sta sopra: assi oltre
 * MAX_OPTION_TYPES, valori oltre MAX_OPTION_VALUES (contati come li conta lui: puliti e senza doppioni),
 * combinazioni oltre MAX_VARIANTS. `etichetta` dà il nome del campo da mostrare.
 */
function assiOltreITetti(types: VariantOptionType[], etichetta: (chiave: string) => string): string | null {
  const assi = types
    .map((t) => ({ name: t.name, quanti: new Set(t.values.map((v) => v.trim().toLowerCase()).filter(Boolean)).size }))
    .filter((t) => t.name.trim() && t.quanti > 0);
  if (assi.length > MAX_OPTION_TYPES) {
    return `Al massimo ${MAX_OPTION_TYPES} caratteristiche possono cambiare da una variante all'altra.`;
  }
  const lungo = assi.find((t) => t.quanti > MAX_OPTION_VALUES);
  if (lungo) return `${etichetta(lungo.name)}: ${lungo.quanti} valori, il massimo è ${MAX_OPTION_VALUES}. Togli qualche valore.`;
  const quante = contaCombinazioni(types);
  if (quante > MAX_VARIANTS) return `${quante} combinazioni, il massimo è ${MAX_VARIANTS}. Togli qualche valore.`;
  return null;
}

/** R03-022 — Anteprima e salvataggio leggono il prezzo come lo schema: all'italiana. */
function prezzoDelCampo(v: unknown): number {
  if (typeof v === 'number') return v;
  const n = leggiPrezzo(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
}

type Category = { id: string; name: string; slug: string; parent_id: string | null; richiede_dichiarazioni_alimentari?: boolean | null };

/** Una voce che non dice niente: testo vuoto, casella non spuntata, elenco vuoto. */
function voceVuota(v: unknown): boolean {
  return v === null || v === undefined || v === false || (typeof v === 'string' && v.trim() === '') ||
    (Array.isArray(v) && v.length === 0);
}

/**
 * 2/12/2026 — Gli attributi che il modulo deve scrivere, o `undefined` se non vanno scritti.
 *
 * Il modulo mandava sempre gli attributi. Una casella spuntata e poi tolta
 * lascia `bio: false`, una chiave in piu': per il database gli attributi sono
 * diversi e il guardiano degli alimenti (migrazione 195) ricontrolla la scheda.
 * Chi cambiava solo il prezzo di una focaccia vecchia senza allergeni si vedeva
 * rifiutare il salvataggio. Qui si confrontano voce per voce, per significato:
 * se non dicono niente di nuovo non partono, e in banca dati restano quelli di
 * prima. Nel dubbio (un valore annidato in un altro ordine) partono, e decide
 * `cosaMancaDopoLaModifica`, che li confronta come il database.
 */
function attributiDaScrivere(
  prima: Record<string, unknown> | null | undefined,
  dopo: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const piene = (a: Record<string, unknown> | null | undefined) => Object.entries(a ?? {}).filter(([, v]) => !voceVuota(v));
  const vecchie = new Map(piene(prima).map(([k, v]) => [k, JSON.stringify(v)]));
  const nuove = piene(dopo);
  const uguali = nuove.length === vecchie.size && nuove.every(([k, v]) => vecchie.get(k) === JSON.stringify(v));
  return uguali ? undefined : dopo;
}

const PER_SALVARE_GLI_ALLERGENI = `Per salvare aggiungi gli allergeni. Se non ne contiene, scrivi «${NESSUN_ALLERGENE}».`;
const PER_SALVARE_GLI_INGREDIENTI = 'Per salvare aggiungi gli ingredienti.';

/** La frase accanto al tasto, quando il salvataggio verrebbe rifiutato. `null` = si salva. */
function frasePerSalvare(mancanti: string[]): string | null {
  if (mancanti.length === 0) return null;
  if (mancanti.includes(findLabelForKey('allergeni'))) return PER_SALVARE_GLI_ALLERGENI;
  if (mancanti.includes(findLabelForKey('ingredienti'))) return PER_SALVARE_GLI_INGREDIENTI;
  return `Per salvare compila: ${mancanti.join(', ')}.`;
}

/**
 * R33-025 — «COMPILA CON UNA FOTO» NON SCRIVE SOPRA LA MANO DEL NEGOZIANTE.
 *
 * Il pulsante c'e' anche quando il prodotto si modifica. `handleExtracted` scriveva nome e
 * descrizione senza guardare se erano pieni, e passava ogni attributo letto dall'etichetta,
 * allergeni e ingredienti compresi, dritto nei campi: il fornaio rifotografava la focaccia per
 * cambiare la foto e «glutine, sesamo», scritti a mano, diventavano quello che il modello aveva
 * letto male. Le altre porte dell'assistente (applyPatch) le dichiarazioni le mettono in «Da
 * controllare»; questa no.
 *
 * Qui si decide, senza toccare lo stato del modulo: nome, descrizione e attributi entrano solo nei
 * campi ancora vuoti; le dichiarazioni (allergeni, ingredienti, … — `separaCampiDichiarativi`) non
 * entrano mai e diventano righe di «Da controllare», col pulsante «Usa questo valore» se la scheda
 * ha quel campo. Prezzo (la banda), categoria, condizione e tag restano alle loro regole.
 */
function campoVuoto(v: unknown): boolean {
  return v === undefined || v === null || v === false || (typeof v === 'string' && v.trim() === '');
}

function pianoDallaFoto(
  estratto: { name?: string | null; description?: string | null; attributes?: Record<string, unknown> | null },
  attuali: { name?: string | null; description?: string | null; attributes?: Record<string, unknown> | null },
  campi: { key: string; type: string }[],
): { name?: string; description?: string; attributi: Record<string, unknown>; daControllare: VoceDaControllare[] } {
  const piano: ReturnType<typeof pianoDallaFoto> = { attributi: {}, daControllare: [] };
  const nome = (estratto.name ?? '').trim();
  if (nome && campoVuoto(attuali.name)) piano.name = nome;
  const descrizione = (estratto.description ?? '').trim();
  if (descrizione && campoVuoto(attuali.description)) piano.description = descrizione;
  if (estratto.attributes && typeof estratto.attributes === 'object') {
    const { patch, scartati } = separaCampiDichiarativi({ attributes: estratto.attributes });
    for (const s of scartati) {
      if (s.azione !== 'scrivi' || !s.valore) continue;
      const motivo = `${s.etichetta} letto dalla foto: NON scritto nella scheda, controllalo sull'etichetta (proposta: «${s.valore}»)`;
      const { valore } = propostaPerIlModulo({ chiave: s.chiave, valore: s.valore, motivo }, campi);
      piano.daControllare.push(
        valore === undefined
          ? { id: `proposta:${s.chiave}`, motivo }
          : { id: `proposta:${s.chiave}`, motivo, chiave: s.chiave, valore },
      );
    }
    for (const [aiKey, valore] of Object.entries(patch.attributes ?? {})) {
      if (!campoVuoto(attuali.attributes?.[chiaveCampo(aiKey)])) continue;
      piano.attributi[aiKey] = valore;
    }
  }
  return piano;
}

export interface ProductInitialValues {
  name?: string;
  description?: string;
  price?: number | string;
  compareAtPrice?: number | string | null;
  unit?: ProductUnit | null;
  condition?: ProductCondition | null;
  stock?: number | null;
  category_id?: string | null;
  images?: string[];
  attributes?: Record<string, unknown>;
  tags?: string[];
  expressEnabled?: boolean | null;
  status?: string;
  variants?: ProductVariant[];
  /** Escluso dal recesso (art. 59 Cod. Cons.): fresco che si deteriora in fretta o su ordinazione. */
  nonRecedibile?: boolean | null;
  /** 27/11/2026 — Prodotto o servizio (migrazione 999g), con i due dettagli del servizio. */
  tipo?: TipoDiAnnuncio | null;
  durataMinuti?: number | null;
  doveServizio?: DoveSiFa | null;
}

/** `non_recedibile` parte solo se il negoziante l'ha cambiato (vedi sotto, nel salvataggio). */
export type ProductPayload = ReturnType<typeof buildProductPayload> & { non_recedibile?: boolean };

interface ProductFormProps {
  mode: 'create' | 'edit';
  categories: Category[];
  initialValues?: ProductInitialValues;
  submitting?: boolean;
  onSubmit: (
    payload: ProductPayload,
    ctx: {
      intent: 'publish' | 'draft' | 'save';
      variants: ProductVariant[];
      /**
       * Le colonne che ha proposto l'assistente AI e che il negoziante non ha
       * riscritto a mano. Vanno nel registro insieme alla modifica: e' la
       * risposta alla domanda «quel prezzo l'ha messo lui o glielo ha suggerito
       * la macchina?».
       */
      campiDallAi: string[];
      /**
       * La scorta di ogni variante gia' salvata, com'era all'apertura del
       * modulo (id → pezzi). Chi salva le varianti la usa per non riscrivere
       * le scorte che il negoziante non ha toccato: nel frattempo le vendite
       * le hanno abbassate (vedi `scortaCambiata`).
       */
      scorteViste: Record<string, number>;
    },
  ) => void | Promise<unknown>;
  onDelete?: () => void;
  /** 27/8/2026 (R029) — nel pannello venditore il tasto NASCONDE, non cancella;
   *  in quello dell'amministratore cancella davvero. L'etichetta deve dire
   *  quello che succede, quindi la decide chi passa la funzione. */
  deleteLabel?: string;
  deleting?: boolean;
  /** create: scarta la bozza in corso (svuota l'autosalvataggio e torna indietro). */
  onDiscard?: () => void;
  productId?: string;
  sellerOffersExpress?: boolean | null;
  /**
   * 6/9/2026 — «NON SO SE IL NEGOZIO OFFRE LA CONSEGNA VELOCE» non è «non la
   * offre». Quando la lettura delle impostazioni del negozio fallisce, il
   * modulo lo dice invece di mostrare l'avviso sbagliato («attivala dal
   * profilo») a chi l'ha già attiva.
   */
  consegnaDelNegozioNonLetta?: boolean;
  /** create: chiave localStorage per l'autosalvataggio della bozza. */
  autosaveKey?: string;
  /**
   * Gli strumenti AI del modulo. Le pagine non lo passano: vale l'interruttore
   * AI_NEGOZI_ACCESA (carta #209). Lo passano le prove che verificano i
   * pulsanti AI per il giorno in cui si riaccendono.
   */
  aiAccesa?: boolean;
  /**
   * 31/10/2026 — LA SPUNTA «ESCLUSO DAL RECESSO» SI MOSTRA SOLO SE ARRIVA IN BANCA DATI.
   * La passa a true la pagina che sa due cose: la colonna c'e' (migrazione 180)
   * e la sua strada di salvataggio la porta. Senza, la spunta non compare:
   * prima della 180 la creazione falliva (PGRST204), e in modifica la porta
   * unica del venditore la buttava via mentre il negoziante leggeva «Modifiche
   * salvate». Una spunta che non si salva e' una promessa falsa, sul recesso.
   */
  recessoSegnabile?: boolean;
  /**
   * 11/12/2026 — Il negozio è in modalità demo: approvato, ma la sua vetrina non è sul marketplace (lib/modalita-demo.ts).
   * I clienti non vedono niente, quindi il modulo non dice «Pubblica» né «come la vede il cliente». Spenta, tutto com'è.
   */
  vetrinaNonVisibile?: boolean;
}

export default function ProductForm({
  mode,
  categories,
  initialValues,
  submitting = false,
  onSubmit,
  onDelete,
  deleteLabel = 'Elimina prodotto',
  deleting = false,
  onDiscard,
  recessoSegnabile = false,
  vetrinaNonVisibile = false,
  productId,
  sellerOffersExpress = false,
  consegnaDelNegozioNonLetta = false,
  autosaveKey,
  aiAccesa = AI_NEGOZI_ACCESA,
}: ProductFormProps) {
  const schema = useMemo(
    () => createProductSchema({ minDescription: mode === 'create' ? 30 : 10 }),
    [mode],
  );

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    getValues,
    formState: { errors },
  } = useForm<ProductFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: initialValues?.name ?? '',
      description: initialValues?.description ?? '',
      price: (initialValues?.price as number | undefined) ?? undefined,
      compareAtPrice: (initialValues?.compareAtPrice as number | undefined) ?? undefined,
      stock: initialValues?.stock === null ? undefined : (initialValues?.stock ?? 1),
      category_id: initialValues?.category_id ?? '',
    },
  });

  // Campi "ricchi" come stato del componente (pattern già usato per immagini/attributi).
  const [imageUrls, setImageUrls] = useState<string[]>(initialValues?.images ?? []);
  const [imageError, setImageError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [attributes, setAttributes] = useState<Record<string, unknown>>(initialValues?.attributes ?? {});
  const [tags, setTags] = useState<string[]>(initialValues?.tags ?? []);
  // R03-006 — Il testo di «Genera con AI» sopra una descrizione già scritta: resta una proposta
  // finché il negoziante non sceglie.
  const [propostaDescrizione, setPropostaDescrizione] = useState<string | null>(null);
  // Il testo che c'era quando la proposta è comparsa: se cambia, «Usa questa» chiede conferma.
  const descrizioneAllaProposta = useRef('');
  // R08-007 — La proposta e' costruita sul testo che c'era quando si e' premuto «Genera», non su
  // quello di quando la risposta arriva: le correzioni fatte durante l'attesa non ci sono dentro.
  const descrizioneAllaRichiesta = useRef('');
  const idTag = useId();
  const [tagInput, setTagInput] = useState('');
  const [unit, setUnit] = useState<ProductUnit>((initialValues?.unit as ProductUnit) ?? 'pezzo');
  const [condition, setCondition] = useState<ProductCondition | ''>((initialValues?.condition as ProductCondition) ?? '');
  const [unlimitedStock, setUnlimitedStock] = useState<boolean>(initialValues?.stock === null);
  /**
   * 27/11/2026 — «Cosa vuoi mettere in vendita? Un prodotto · Un servizio». Un servizio non ha
   * scorta, varianti, condizione, consegna veloce, codice a barre né recesso: quei campi spariscono.
   * Ha due dettagli facoltativi, la durata e dove si fa (lib/products/servizio.ts).
   */
  const [tipo, setTipo] = useState<TipoDiAnnuncio>(initialValues?.tipo === 'servizio' ? 'servizio' : 'prodotto');
  const [eraServizio] = useState<boolean>(() => initialValues?.tipo === 'servizio');
  const [durataMinuti, setDurataMinuti] = useState<string>(
    initialValues?.durataMinuti != null ? String(initialValues.durataMinuti) : '',
  );
  const [doveServizio, setDoveServizio] = useState<DoveSiFa | ''>(initialValues?.doveServizio ?? '');
  const eUnServizio = tipo === 'servizio';
  // Tempo di consegna (scelta binaria) salvato in express_enabled. 29/10/2026: per ora non cambia
  // cosa vede il cliente — la cassa offre la fascia oraria, e la veloce con le regole di `veloceSiPuo`.
  // Un valore storico null ("eredita") viene risolto sul default del negozio.
  const [fastDelivery, setFastDelivery] = useState<boolean>(
    initialValues?.expressEnabled === true
      ? true
      : initialValues?.expressEnabled === false
        ? false
        : Boolean(sellerOffersExpress),
  );
  /**
   * 6/9/2026 — IL TEMPO DI CONSEGNA L'HA SCELTO IL NEGOZIANTE, O L'ABBIAMO
   * INDOVINATO NOI?
   *
   * Serve a distinguere le due cose al momento del salvataggio. Quando il
   * prodotto eredita la consegna dal negozio (`express_enabled` a NULL) e le
   * impostazioni del negozio non si sono lette, quello che si vede a video è un
   * ripiego, non una scelta: salvarlo scriverebbe un «no» che nessuno ha
   * chiesto. Diventa vero solo se il negoziante tocca davvero il selettore.
   */
  const [consegnaSceltaDalNegoziante, setConsegnaSceltaDalNegoziante] = useState(false);
  const scegliTempoDiConsegna = (veloce: boolean) => {
    setFastDelivery(veloce);
    setConsegnaSceltaDalNegoziante(true);
  };
  const [status, setStatus] = useState<string>(initialValues?.status ?? 'available');
  /** La frase accanto al tasto quando il salvataggio verrebbe rifiutato (vedi sotto, nell'invio). */
  const [perSalvare, setPerSalvare] = useState<string | null>(null);
  // R13-014 — il valore dell'apertura si legge UNA volta: la spunta parte da qui e il salvataggio
  // la confronta con questo. Ricalcolato a ogni disegno, se `initialValues` cambiava dopo (una
  // rilettura del prodotto) il confronto si spostava e una spunta mai toccata riscriveva la banca dati.
  const [recedibileAllApertura] = useState<boolean>(() => initialValues?.nonRecedibile === true);
  const [nonRecedibile, setNonRecedibile] = useState<boolean>(recedibileAllApertura);
  const [variants, setVariants] = useState<ProductVariant[]>(initialValues?.variants ?? []);
  // Assi di variante attivi (chiave campo → valori). Ricostruiti dalle varianti
  // esistenti in modifica; in creazione partono vuoti.
  const [variantAxes, setVariantAxes] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(deriveOptionGroups(initialValues?.variants ?? []).map((g) => [g.name, g.values])),
  );
  const [scanOpen, setScanOpen] = useState(false);
  const [aiVariantsBusy, setAiVariantsBusy] = useState(false);
  const [aiPhotosBusy, setAiPhotosBusy] = useState(false);
  // Le proposte dell'assistente rimaste fuori dalla scheda: il riquadro «Da
  // controllare». Restano finche' il negoziante non decide (vedi applyPatch).
  const [daControllare, setDaControllare] = useState<VoceDaControllare[]>([]);
  const idDaControllare = useId();
  const hasVariants = variants.length > 0;
  /**
   * La scorta com'era quando il modulo si e' aperto. Un `ref`: il modulo non
   * si ricarica mentre resta aperto, e questo e' il numero che il negoziante
   * ha davanti — non quello del database, che le vendite abbassano.
   */
  // Il negoziante ha scritto nel campo della scorta (anche lo stesso numero).
  const scortaToccata = useRef(false);
  const scortaAllApertura = useRef({
    prodotto: initialValues?.stock,
    varianti: Object.fromEntries(
      (initialValues?.variants ?? []).filter((v) => v.id).map((v) => [v.id as string, v.stock]),
    ) as Record<string, number>,
  });

  // ---- Categoria a due livelli (il DB ha già parent_id) ---------------------
  const currentCategoryId = watch('category_id') || '';
  // R09-013 — La frase rossa accanto al tasto vale per il salvataggio appena rifiutato: se poi si
  // scrivono gli attributi (allergeni), si cambia categoria o si sceglie un altro stato («Esaurito»),
  // non descrive più niente e si toglie; l'invio dopo la rimette se serve ancora.
  useEffect(() => { setPerSalvare(null); }, [attributes, currentCategoryId, status]);
  // R13-002 — «Escluso dal recesso» si offre solo su un alimento (fatto legale.recesso-esclusi).
  const recessoAmmesso = categoriaAlimentare(categories, currentCategoryId);
  const topCategories = useMemo(() => categories.filter((c) => !c.parent_id), [categories]);
  const resolveTop = (catId: string): string => {
    let cur = categories.find((c) => c.id === catId);
    // R07-012 — Se le categorie formano un cerchio (A dentro B dentro A) il giro si ferma alla
    // prima già vista: prima il modulo restava appeso.
    const viste = new Set<string>();
    while (cur?.parent_id && !viste.has(cur.id)) {
      viste.add(cur.id);
      const parent = categories.find((c) => c.id === cur!.parent_id);
      if (!parent) break;
      cur = parent;
    }
    return cur?.id ?? '';
  };
  const currentTopId = currentCategoryId ? resolveTop(currentCategoryId) : '';
  const subcategories = useMemo(
    () => (currentTopId ? categories.filter((c) => c.parent_id === currentTopId) : []),
    [categories, currentTopId],
  );
  const topName = categories.find((c) => c.id === currentTopId)?.name;
  /**
   * 28/11/2026 (R04-001, onda 2) — UN ALIMENTARE NUOVO DICE LA SUA SOTTOCATEGORIA.
   * Un pane salvato sulla sola radice «Alimentari», senza spunta del recesso, accettava «Ho
   * cambiato idea»: nessun dato lo distingueva dalla dispensa. Il recesso dei freschi si decide
   * dalla sottocategoria (Panificio, Salumeria, Latticini…: app/api/returns/create/route.ts),
   * quindi in creazione la si sceglie. In modifica resta facoltativa: un prodotto già in vendita
   * non si blocca per un campo che prima non c'era.
   *
   * 28/11/2026 (onda 3, CUC-R04-001) — LA BOZZA CHE VA IN VENDITA LA SCEGLIE ANCHE LEI.
   * Il caricamento da file e le proposte dell'assistente creano bozze, anche sulla sola radice: il
   * buco restava alla pubblicazione della bozza dal modulo in modifica. Quando lo stato passa da
   * bozza a pubblicato la sottocategoria è obbligatoria come in creazione (la porta del server,
   * lib/products/salvataggio-tracciato.ts, ripete la regola per «Attiva» dall'elenco).
   */
  /**
   * 11/12/2026 — IL MODULO DICE PRIMA QUELLO CHE IL SERVER PRETENDE.
   * La porta del server (lib/products/salvataggio-tracciato.ts) chiede la sottocategoria a ogni prodotto che
   * finisce «In vendita» senza esserlo già (da bozza o da esaurito) e a uno in vendita che cambia categoria. Il
   * modulo la chiedeva solo alla bozza: un esaurito sulla sola radice «Alimentari» rimesso in vendita leggeva
   * «Sottocategoria (opzionale)» e poi il server rifiutava. Esaurito che resta esaurito e bozza che resta bozza
   * non si fermano: il server li lascia passare.
   */
  const statoDiPartenza = initialValues?.status ?? 'available';
  const bozzaCheSiPubblica = mode !== 'create' && status === 'available' && statoDiPartenza !== 'available';
  const inVenditaCheCambiaCategoria =
    mode !== 'create' && status === 'available' && statoDiPartenza === 'available' && currentCategoryId !== (initialValues?.category_id ?? '');
  const sottocategoriaObbligatoria =
    (mode === 'create' || bozzaCheSiPubblica || inVenditaCheCambiaCategoria) &&
    categories.find((c) => c.id === currentTopId)?.slug === 'alimentari' &&
    subcategories.length > 0;
  const mancaSottocategoria = sottocategoriaObbligatoria && currentCategoryId === currentTopId;
  const [erroreSottocategoria, setErroreSottocategoria] = useState<string | null>(null);

  const { fields: attrFields, topSlug } = getAttributesForCategory(categories, currentCategoryId);
  const topCategoryLabel = topSlug ? categories.find((c) => c.slug === topSlug)?.name : undefined;
  const hasEanField = attrFields.some((f) => f.key === 'ean');

  const setAttribute = (key: string, value: unknown) => {
    setAttributes((prev) => {
      const next = { ...prev };
      if (value === undefined || value === '' || value === null) delete next[key];
      else next[key] = value;
      return next;
    });
  };

  // ---- Varianti (assi inline dentro le caratteristiche) ---------------------
  // Rigenera le combinazioni dagli assi, preservando lo stock già inserito.
  // R02-021 — Sopra i tetti (100 combinazioni, 30 valori per asse) reconcileVariants ne teneva una
  // parte in silenzio: il capo si salvava senza le ultime combinazioni, e il cliente che le sceglieva
  // non poteva comprarle. Adesso gli assi oltre un tetto non si applicano e il modulo dice perché.
  const tipiDegliAssi = (next: Record<string, string[]>): VariantOptionType[] => {
    const order = attrFields.map((f) => f.key);
    return Object.entries(next)
      .filter(([, vals]) => vals.length > 0)
      .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
      .map(([name, values]) => ({ name, values }));
  };
  const applyAxes = (next: Record<string, string[]>): boolean => {
    const types = tipiDegliAssi(next);
    const oltre = assiOltreITetti(types, (k) => attrFields.find((f) => f.key === k)?.label ?? k);
    if (oltre) {
      toast.error(oltre, { id: 'varianti-oltre-il-tetto' });
      return false;
    }
    setVariantAxes(next);
    setVariants((cur) => reconcileVariants(types, cur));
    return true;
  };
  const toggleVariantAxis = (key: string, on: boolean) => {
    const next = { ...variantAxes };
    if (on) {
      next[key] = next[key] ?? [];
      setAttribute(key, ''); // la caratteristica ora varia per variante
    } else {
      delete next[key];
    }
    applyAxes(next);
  };
  const setAxisValues = (key: string, values: string[]) => applyAxes({ ...variantAxes, [key]: values });
  // R02-020 — Cambiando categoria gli assi della vecchia restavano: un capo passato da Abbigliamento a
  // Casa teneva la «Taglia» fra le varianti, che il modulo non mostra più (il campo non c'è) e che
  // nessuno poteva togliere, e le combinazioni si moltiplicavano per un asse invisibile. Al cambio di
  // categoria restano solo gli assi che la categoria nuova fa variare. Si aggiusta lo stato durante il
  // disegno (niente effetto): la categoria che gli assi conoscono si ricorda, e si guarda solo quando
  // la categoria cambia davvero e le categorie sono lette.
  const [categoriaDegliAssi, setCategoriaDegliAssi] = useState(currentCategoryId);
  if (categoriaDegliAssi !== currentCategoryId) {
    setCategoriaDegliAssi(currentCategoryId);
    if (currentCategoryId && categories.length > 0) {
      const ammessi = new Set(attrFields.filter((f) => f.variantable).map((f) => f.key));
      if (Object.keys(variantAxes).some((k) => !ammessi.has(k))) {
        const tenuti = Object.fromEntries(Object.entries(variantAxes).filter(([k]) => ammessi.has(k)));
        setVariantAxes(tenuti);
        setVariants((cur) => reconcileVariants(tipiDegliAssi(tenuti), cur));
      }
    }
  }
  const setVariantStock = (idx: number, stock: number) =>
    setVariants((prev) =>
      prev.map((v, i) => (i === idx ? { ...v, stock: Math.max(0, Math.trunc(stock || 0)) } : v)),
    );

  // ---- Autosave (solo creazione) -------------------------------------------
  const watched = watch();
  const snapshot = useMemo(
    () => ({ ...watched, imageUrls, attributes, tags, unit, condition, fastDelivery, unlimitedStock }),
    [watched, imageUrls, attributes, tags, unit, condition, fastDelivery, unlimitedStock],
  );
  useFormAutosave(autosaveKey ?? 'mc_product_unused', snapshot, {
    enabled: mode === 'create' && !!autosaveKey,
  });

  // ---- Foto AI → immagini prodotto -----------------------------------------
  const handlePhotoImages = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const urls = await uploadProductImages(files);
      if (urls.length) {
        setImageUrls((prev) => [...prev, ...urls]);
        setImageError(null);
        toast.success('Foto aggiunte al prodotto');
      }
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setUploading(false);
    }
  };

  /**
   * 8/9/2026 — CHI HA SCRITTO QUESTO CAMPO: IL NEGOZIANTE O LA MACCHINA?
   *
   * Ogni volta che un suggerimento entra nei campi ne segniamo le colonne. Al
   * salvataggio l'elenco parte insieme al prodotto e finisce nel registro:
   * senza, un prezzo sbagliato in vetrina resta senza padre — non si sa se
   * l'aveva battuto lui o proposto il modello, e non si sa a quanto tornare.
   *
   * Un `ref` e non uno stato: non deve ridisegnare niente, deve solo ricordare.
   */
  const campiDallAi = useRef<Set<string>>(new Set());
  const segnaCampiDallAi = (colonne: string[]) => {
    for (const c of colonne) campiDallAi.current.add(c);
  };

  const handleExtracted = (data: ExtractedProduct) => {
    // R33-025 — Nome, descrizione e attributi letti dalla foto entrano solo nei campi vuoti; allergeni,
    // ingredienti e le altre dichiarazioni vanno in «Da controllare», come dalle altre porte
    // dell'assistente (`pianoDallaFoto`, qui sopra).
    const dallaFotoNelModulo = pianoDallaFoto(
      data,
      { name: getValues('name'), description: getValues('description'), attributes },
      data.category_id ? getAttributesForCategory(categories, data.category_id).fields : attrFields,
    );
    if (dallaFotoNelModulo.name) setValue('name', dallaFotoNelModulo.name, { shouldValidate: true });
    if (dallaFotoNelModulo.description) setValue('description', dallaFotoNelModulo.description, { shouldValidate: true });
    if (dallaFotoNelModulo.daControllare.length > 0) {
      setDaControllare((prima) => unisciVociDaControllare(prima, dallaFotoNelModulo.daControllare));
    }
    /**
     * 3/9/2026 — ANCHE IL PREZZO CHE ESCE DALLA FOTO PASSA DALLA BANDA.
     *
     * R145 aveva portato la banda del 30% dentro `applyPatch`, cioe' sulla
     * porta dell'assistente. Ma le porte sono due: questa — «riempi dalla
     * foto» — scriveva nel campo prezzo il numero che il modello legge
     * dall'immagine, qualunque fosse, e senza dirlo. Il pulsante c'e' anche
     * quando il prodotto si MODIFICA: il negoziante rifotografa la vetrina
     * per aggiornare le immagini e si ritrova il prezzo vero sostituito dalla
     * stima del modello. Stessa malattia della porta di prima, stessa cura:
     * la banda e' la stessa funzione, e il prezzo scartato si dice.
     */
    const { patch: dallaFoto, rifiutati: prezzoScartato } = patchAiPerIlForm(
      { price: data.suggested_price && data.suggested_price > 0 ? data.suggested_price : undefined },
      { prezzoAttuale: prezzoDelCampo(getValues('price')) },
    );
    if (typeof dallaFoto.price === 'number') {
      setValue('price', dallaFoto.price as unknown as number, { shouldValidate: true });
    }
    for (const motivo of prezzoScartato) toast.warning(motivo);
    segnaCampiDallAi(
      colonneDelPatchAi({
        name: dallaFotoNelModulo.name,
        description: dallaFotoNelModulo.description,
        price: dallaFoto.price,
        category_id: data.subcategory_id ?? data.category_id,
        tags: Array.isArray(data.tags) && data.tags.length > 0 ? data.tags : undefined,
        attributes: Object.keys(dallaFotoNelModulo.attributi).length > 0 ? dallaFotoNelModulo.attributi : undefined,
      }),
    );
    // Se l'AI ha riconosciuto una sottocategoria figlia, selezionala: resolveTop
    // ricava da sola la categoria di primo livello. Altrimenti resta sul top.
    const resolvedCategory = data.subcategory_id ?? data.category_id;
    if (resolvedCategory) setValue('category_id', resolvedCategory, { shouldValidate: true });
    // Tag/parole chiave suggeriti: uniti ai correnti, dedupe, max 15.
    if (Array.isArray(data.tags) && data.tags.length > 0) {
      setTags((prev) => {
        const next = [...prev];
        for (const raw of data.tags!) {
          const t = String(raw).trim().toLowerCase().replace(/,+$/, '');
          if (t && !next.includes(t) && next.length < 15) next.push(t);
        }
        return next;
      });
    }
    if (data.attributes) {
      const cond = data.attributes['condizione'];
      if (typeof cond === 'string') {
        // Come il menu: «usato» e «ricondizionato» letti dalla foto non entrano.
        const norm = condizioneDalSuggerimento(cond);
        if (norm) setCondition(norm);
        // Come per il prezzo scartato: il negoziante deve sapere perché la condizione è vuota.
        else if (cond.trim()) toast.warning(`La foto dice «${cond.trim()}»: la condizione la scegli tu dal menu (su MyCity si vendono solo prodotti nuovi).`);
      }
      if (data.category_id) {
        const { fields } = getAttributesForCategory(categories, data.category_id);
        for (const [aiKey, rawValue] of Object.entries(dallaFotoNelModulo.attributi)) {
          if (aiKey === 'condizione') continue; // ora è campo di primo livello
          const value =
            typeof rawValue === 'string'
              ? rawValue.trim()
              : typeof rawValue === 'number'
                ? String(rawValue)
                : '';
          if (!value) continue;
          const targetKey = AI_ATTR_TO_FIELD[aiKey] ?? aiKey;
          const field = fields.find((f) => f.key === targetKey);
          if (!field) continue;
          if (field.type === 'select') {
            // Match insensibile a maiuscole → valore canonico dell'opzione.
            const opt = (field.options ?? []).find((o) => o.toLowerCase() === value.toLowerCase());
            if (!opt) continue;
            setAttribute(targetKey, opt);
          } else if (field.type === 'checkbox') {
            setAttribute(targetKey, attributoSpuntato(value));
          } else {
            setAttribute(targetKey, value);
          }
        }
      }
    }
    if (data.alt_text) setAttribute('alt_text', data.alt_text);
  };

  // ---- Assistente AI in chat ------------------------------------------------
  // Snapshot dei campi correnti (DATO inviato al modello).
  const chatSnapshot: ProductChatSnapshot = {
    name: watch('name') ?? '',
    description: watch('description') ?? '',
    price: prezzoDelCampo(watch('price')) || null,
    compareAtPrice: prezzoDelCampo(watch('compareAtPrice')) || null,
    unit,
    condition,
    stock: unlimitedStock ? null : Number(watch('stock')) || null,
    unlimitedStock,
    categorySlug: categories.find((c) => c.id === currentTopId)?.slug ?? null,
    subcategoryName:
      currentCategoryId && currentCategoryId !== currentTopId
        ? categories.find((c) => c.id === currentCategoryId)?.name ?? null
        : null,
    tags,
    attributes,
    status,
  };

  // Applica un patch dell'AI allo stato del form. Ritorna l'esito: le
  // etichette dei campi scritti DAVVERO (chi chiama legge «vuoto» come «non e'
  // cambiato niente» e non dice «aggiornato»), quanti avvisi restano aperti su
  // cose da decidere a mano (allora non dice nemmeno «niente da fare») e il
  // pezzo del suggerimento da poter rivedere.
  const applyPatch = (proposta: ProductEditPatch): EsitoPatchModulo => {
    /**
     * 27/8/2026 (R145) — IL PREZZO PASSA DALLA BANDA ANCHE QUI.
     *
     * Prima questa funzione scriveva nel campo prezzo qualunque numero
     * arrivasse dal modello, mentre il gemello che gira sul server (
     * `resolveAiPatch`) un freno ce l'aveva. I suggerimenti di «migliora
     * tutto», della diagnosi e della chat tornano al browser e finiscono qui:
     * uno zero perso — 20 € che diventano 2 € — entrava in vetrina al primo
     * salvataggio. Adesso la banda e' la stessa funzione per tutti e due, e il
     * prezzo scartato si dice invece di sparire.
     *
     * 16/10/2026 — Cosa si scrive e cosa si dice lo decide
     * `pianoPatchPerIlModulo`: qui si esegue soltanto. Un patch fatto solo di
     * allergeni (o di un prezzo fuori banda) non scrive niente e restituisce
     * una lista vuota: prima restituiva i motivi dello scarto, e la chat
     * mostrava «Campi aggiornati nel form» accanto all'avviso «Allergeni NON
     * compilato».
     */
    const piano = pianoPatchPerIlModulo(proposta, {
      prezzoAttuale: prezzoDelCampo(getValues('price')),
      categorie: categories,
      categoriaAttuale: currentCategoryId,
      modo: mode,
      // R01-003 — le due regole di R04-020 valgono anche qui: con le varianti la disponibilità
      // non si scrive, e si «toglie» solo un attributo che nel modulo c'è.
      haVarianti: hasVariants,
      attributiAttuali: attributes,
    });
    // R41 — Quello che l'assistente proponeva e non entra nei campi si dice, col
    // valore proposto: una riga nel riquadro «Da controllare» per ogni cosa (il
    // prezzo fuori banda, le dichiarazioni col pulsante per usarle). Prima era
    // un avviso a comparsa per ognuna, a tempo: se ne vedevano tre, e le altre
    // scadevano senza essere mai comparse.
    setDaControllare((prima) => unisciVociDaControllare(prima, piano.daControllare));
    // Quello che segniamo qui e' solo cio' che e' passato dai filtri.
    segnaCampiDallAi(colonneDelPatchAi(piano.patch as unknown as Record<string, unknown>));

    for (const s of piano.scritture) {
      switch (s.campo) {
        case 'name':
        case 'description':
          setValue(s.campo, s.valore, { shouldValidate: true });
          break;
        case 'price':
          setValue('price', s.valore as unknown as number, { shouldValidate: true });
          break;
        case 'compareAtPrice':
          setValue('compareAtPrice', (s.valore ?? undefined) as unknown as number, { shouldValidate: true });
          break;
        case 'unit':
          setUnit(s.valore);
          break;
        case 'condition':
          // Il suggerimento non può rimettere fra le scelte una condizione che il modulo non offre;
          // può però toglierla («togli la condizione», 2284), come fa il server.
          if (s.valore === '') setCondition('');
          else if (condizioneDaScegliere(s.valore)) setCondition(s.valore);
          break;
        case 'stock':
          if (s.valore === null) {
            setUnlimitedStock(true);
          } else {
            setUnlimitedStock(false);
            setValue('stock', s.valore as unknown as number, { shouldValidate: true });
          }
          break;
        case 'category_id':
          setValue('category_id', s.valore, { shouldValidate: true });
          break;
        case 'tags':
          setTags(s.valore);
          break;
        case 'attributo':
          setAttribute(s.chiave, s.valore);
          break;
        case 'status':
          setStatus(s.valore);
          break;
      }
    }

    return esitoDelPiano(piano);
  };

  // R41 — Allergeni, ingredienti e le altre dichiarazioni proposte restano una
  // PROPOSTA: il campo si riempie solo se il negoziante preme «Usa questo
  // valore» sulla riga, e anche allora resta davanti ai suoi occhi fino al
  // salvataggio.
  const togliDaControllare = (id: string) => setDaControllare((prima) => prima.filter((v) => v.id !== id));
  const usaProposta = (voce: VoceDaControllare) => {
    if (voce.chiave === undefined || voce.valore === undefined) return;
    setAttribute(voce.chiave, voce.valore);
    togliDaControllare(voce.id);
  };

  // ---- Codice a barre → lookup AI -------------------------------------------
  // Alla scansione imposta l'EAN (come prima) e, in più, prova a identificare il
  // prodotto online per precompilare la scheda. Best-effort: se fallisce, resta
  // almeno l'EAN. Il patch viene applicato allo stato del form (l'utente rivede).
  const handleBarcodeDetected = async (code: string) => {
    setAttribute('ean', code);
    // AI spenta al lancio (carta #209): il codice si salva, la ricerca AI no.
    if (!aiAccesa) { toast.success('Codice EAN salvato'); return; }
    const tid = toast.loading('Cerco il prodotto dal codice EAN…');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) { toast.dismiss(tid); return; }
      const res = await fetch('/api/ai/barcode-lookup', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          ean: code,
          attributeSchema: attrFields,
          topCategories: topCategories.map((c) => ({ name: c.name, slug: c.slug })),
        }),
      });
      const json = await res.json();
      // Un errore del server (AI spenta, troppe richieste, guasto) non è «non trovato».
      if (!res.ok) { toast.error(apiErrorMessage(json, 'Il codice EAN è salvato, ma la ricerca online non è riuscita.'), { id: tid }); return; }
      if (json.found && json.patch) {
        const esito = applyPatch(json.patch as ProductEditPatch);
        const testi = { applicato: 'Compilato dal codice EAN — controlla e salva', niente: 'Codice EAN salvato' };
        // 17/11/2026 — Quando non cambia niente `dilloDopoIlPatch` dice la frase neutra con
        // `toast(msg, { id })`, e in sonner 1.7.4 un caricamento ripreso così resta «loading»,
        // senza X e senza scadenza (vedi sotto): quella frase la diciamo qui, come informazione.
        const avviso = avvisoDopoIlPatch(esito, testi);
        if (avviso.tono === 'neutro') toast.info(avviso.testo, { id: tid });
        else dilloDopoIlPatch(esito, testi, { id: tid });
      } else {
        // 17/11/2026 — `toast.info`, non `toast(msg, { id })`: sonner 1.7.4 aggiorna l'avviso
        // dello stesso id tenendone il tipo, e un «loading» non scade mai e non ha la X. Il negoziante
        // restava con «Codice EAN salvato…» fisso sullo schermo, accanto a una rotella che girava.
        toast.info('Codice EAN salvato. Non ho trovato il prodotto online: compila a mano.', { id: tid });
      }
    } catch {
      // R09-012 — Rete caduta: il caricamento si chiude con un avviso, non sparisce in silenzio.
      toast.error('Il codice EAN è salvato, ma la ricerca online non è riuscita. Compila a mano.', { id: tid });
    }
  };

  // ---- Varianti AI ----------------------------------------------------------
  // Propone gli assi di variante (es. Taglia, Colore) e li applica al sistema
  // varianti del form. L'utente rivede le combinazioni e imposta lo stock.
  const variantableFields = useMemo(() => attrFields.filter((f) => f.variantable), [attrFields]);
  const handleSuggestVariants = async () => {
    if (variantableFields.length === 0) {
      toast('Questa categoria non ha campi che diventano varianti.');
      return;
    }
    setAiVariantsBusy(true);
    const tid = toast.loading('Cerco le varianti adatte…');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) { toast.dismiss(tid); return; }
      const res = await fetch('/api/ai/variants', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          product: chatSnapshot,
          imageUrls,
          variantableFields: variantableFields.map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options })),
        }),
      });
      const json = await res.json();
      if (!res.ok) { toast.error(apiErrorMessage(json, 'Non sono riuscito a proporre le varianti.'), { id: tid }); return; }
      if (Array.isArray(json.axes) && json.axes.length > 0) {
        const next = { ...variantAxes };
        for (const a of json.axes as { key: string; values: string[] }[]) next[a.key] = a.values;
        // R02-021 — Oltre i tetti applyAxes non applica e dice già perché: niente «Proposte».
        if (applyAxes(next)) toast.success(`Proposte ${json.axes.length} varianti — controlla le combinazioni e lo stock`, { id: tid });
        else toast.dismiss(tid);
      } else {
        // 17/11/2026 — `toast.info` e non `toast(msg, { id })`: il caricamento deve diventare un
        // avviso che scade e si chiude con la X (sopra, il codice EAN).
        toast.info('Nessuna variante sensata per questo prodotto.', { id: tid });
      }
    } catch (err) {
      toast.dismiss(tid);
      toast.error(friendlyError(err));
    } finally {
      setAiVariantsBusy(false);
    }
  };

  // ---- Ordine foto AI -------------------------------------------------------
  // Riordina le immagini mettendo per prima la copertina migliore.
  const handleOrderPhotos = async () => {
    if (imageUrls.length < 2) return;
    setAiPhotosBusy(true);
    const tid = toast.loading('Scelgo copertina e ordine…');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) { toast.dismiss(tid); return; }
      const res = await fetch('/api/vision/photo-order', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ imageUrls }),
      });
      const json = await res.json();
      if (!res.ok) { toast.error(apiErrorMessage(json, 'Non sono riuscito a ordinare le foto.'), { id: tid }); return; }
      if (Array.isArray(json.order)) {
        const reordered = (json.order as number[]).map((i) => imageUrls[i]).filter((u): u is string => !!u);
        // «Riordinate» solo se l'ordine è stato davvero applicato: con una lista diversa dalla nostra
        // gli indici non valgono, e l'esito non è un successo.
        if (reordered.length === imageUrls.length) {
          setImageUrls(reordered);
          const tip = Array.isArray(json.tips) && json.tips.length ? ` Consiglio: ${json.tips[0]}` : '';
          toast.success(`Foto riordinate, copertina scelta.${tip}`, { id: tid });
        } else {
          toast.error('Non sono riuscito a riordinare le foto: l’ordine proposto non corrisponde alle tue. Riprova.', { id: tid });
        }
      } else {
        toast.dismiss(tid);
      }
    } catch (err) {
      toast.dismiss(tid);
      toast.error(friendlyError(err));
    } finally {
      setAiPhotosBusy(false);
    }
  };

  // ---- Tag ------------------------------------------------------------------
  const addTag = (raw: string) => {
    const t = raw.trim().replace(/,+$/, '').toLowerCase();
    if (!t) return;
    if (tags.includes(t)) { setTagInput(''); return; }
    if (tags.length >= 15) { toast('Massimo 15 tag'); return; }
    setTags([...tags, t]);
    setTagInput('');
  };

  // ---- Submit ---------------------------------------------------------------
  /**
   * R01-012 — UN DOPPIO CLIC SU «PUBBLICA» NON METTE IN VENDITA DUE PRODOTTI.
   * Il pulsante si spegneva solo con `submitting`, cioè dopo la convalida
   * asincrona e dopo che l'inserimento era partito: nel frattempo un secondo
   * clic rifaceva il giro e inviava di nuovo. Questa guardia sincrona chiude il
   * modulo dal primo clic fino alla fine dell'invio (anche se l'invio cade).
   *
   * LA PROVA: tests/unit/riparazione-r01-doppio-clic-pubblica.test.tsx
   */
  const invioInCorso = useRef(false);
  const makeSubmit = (intent: 'publish' | 'draft' | 'save') => {
    const invia = handleSubmit(async (values) => {
      if (imageUrls.length === 0) {
        setImageError('Aggiungi almeno una foto: senza immagini il prodotto non vende.');
        document.getElementById('image-dropzone')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      if (mancaSottocategoria) {
        const messaggio = SCEGLI_LA_SOTTOCATEGORIA;
        setErroreSottocategoria(messaggio);
        toast.error(messaggio);
        document.getElementById('sottocategoria-prodotto')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      /**
       * 22/8/2026 — UN ALIMENTARE NON SI PUBBLICA SENZA ALLERGENI.
       *
       * Si poteva pubblicare e vendere un prodotto alimentare senza dichiarare
       * gli allergeni: la scheda restava vuota e nessuno lo impediva. Non e' un
       * dettaglio di completezza — il regolamento 1169/2011 vuole
       * quell'informazione PRIMA dell'acquisto anche nella vendita a distanza, e
       * per chi e' allergico e' la differenza fra una spesa e un ricovero.
       *
       * La bozza resta libera: si blocca la PUBBLICAZIONE, cioe' il momento in
       * cui il prodotto diventa comprabile.
       */
      const finalStatus = mode === 'create' ? (intent === 'draft' ? 'draft' : 'available') : status;
      /**
       * 2/12/2026 — UN ALIMENTO GIA' IN VENDITA SI SALVA SE IL DATABASE LO ACCETTA.
       *
       * Il modulo pretendeva la scheda intera anche da una focaccia vecchia gia'
       * in vendita, salvata prima che gli allergeni fossero obbligatori: non si
       * poteva cambiarle nemmeno il prezzo. E mandava sempre gli attributi, cosi'
       * una casella spuntata e tolta bastava al database per rifiutarla. Ora la
       * regola e' quella del database (migrazione 195, in `cosaMancaDopoLaModifica`):
       * un prezzo passa; un attributo o la categoria cambiati vogliono Allergeni e
       * Ingredienti, e la frase accanto al tasto dice cosa aggiungere. Niente parte
       * se il database lo rifiuterebbe.
       */
      setPerSalvare(null);
      const attributiNuovi = mode === 'create' ? attributes : attributiDaScrivere(initialValues?.attributes, attributes);
      const statoAllApertura = initialValues?.status ?? 'available';
      if (mode === 'edit' && statoAllApertura === 'available' && finalStatus === 'available') {
        const frase = frasePerSalvare(cosaMancaDopoLaModifica({
          prima: {
            status: statoAllApertura,
            name: initialValues?.name ?? null,
            description: initialValues?.description ?? null,
            price: initialValues?.price ?? null,
            category_id: initialValues?.category_id ?? null,
            images: initialValues?.images ?? null,
            attributes: initialValues?.attributes ?? null,
          },
          update: { status: finalStatus, category_id: values.category_id || null, ...(attributiNuovi ? { attributes } : {}) },
          categories: categories as unknown as Parameters<typeof cosaMancaDopoLaModifica>[0]['categories'],
        }));
        if (frase) {
          setPerSalvare(frase);
          toast.error(frase);
          return;
        }
      } else if (finalStatus === 'available') {
        // 3/12/2026 — Solo chi diventa comprabile. «Esaurito» non si compra: il database (195)
        // e la rotta lo accettano anche senza allergeni, e il modulo non lo fermava a ragione.
        const mancanti = attrFields
          .filter((f) => f.required && !String(attributes[f.key] ?? '').trim())
          .map((f) => f.label);
        if (mancanti.length > 0) {
          if (mode === 'edit') setPerSalvare(frasePerSalvare(mancanti));
          toast.error(
            mancanti.length === 1
              ? `Prima di pubblicare devi compilare «${mancanti[0]}».`
              : `Prima di pubblicare devi compilare: ${mancanti.join(', ')}.`,
          );
          document.getElementById('attributi-categoria')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          return;
        }
      }
      // 27/11/2026 — Un servizio non ha varianti: se ce ne sono, prima si tolgono.
      if (eUnServizio && hasVariants) {
        toast.error('Un servizio non ha opzioni (taglie, colori): togli prima le varianti, oppure salvalo come prodotto.');
        return;
      }
      if (eUnServizio && durataMinuti.trim() !== '' && durataValida(durataMinuti) === null) {
        toast.error(`La durata va scritta in minuti, fra ${DURATA_MINIMA} e ${DURATA_MASSIMA} (es. 45).`);
        return;
      }
      const payload: ProductPayload = buildProductPayload({
        values,
        imageUrls,
        attributes,
        unit,
        condition,
        tags,
        expressEnabled: fastDelivery,
        // Con varianti lo stock prodotto è la SOMMA delle varianti (e mai illimitato):
        // viene comunque riallineato dal trigger DB dopo l'insert delle varianti.
        unlimitedStock: hasVariants ? false : unlimitedStock,
        status: finalStatus,
        servizio: { tipo, durataMinuti: durataValida(durataMinuti), dove: doveServizio, eraServizio },
      });
      if (hasVariants) payload.stock = totalVariantStock(variants);
      // Attributi che non dicono niente di nuovo: non partono (vedi `attributiDaScrivere`).
      if (mode === 'edit' && attributiNuovi === undefined) delete (payload as Partial<ProductPayload>).attributes;
      /**
       * 31/10/2026 — IL NEGOZIO DICE QUALI PRODOTTI SONO ESCLUSI DAL RECESSO.
       * Pane e freschi, e cio' che si fa su ordinazione, non si rendono per
       * ripensamento (art. 59 lett. c-d Cod. Cons.; scelta di Nicola del 31/10).
       * Parte solo se il negoziante l'ha cambiato: un «no» mai toccato non
       * riscrive la banca dati, e un modulo aperto prima della migrazione 180
       * continua a salvare.
       */
      // In creazione (anche «Duplica», che parte con la spunta del prodotto copiato) il
      // confronto è col default della banca dati (false): una spunta già messa deve partire.
      const recessoDiPartenza = mode === 'create' ? false : recedibileAllApertura;
      // 28/11/2026 (R13-002) — Fuori dagli alimenti la spunta non vale (né si vede): un maglione segnato
      // da prima, o un alimento spostato in un'altra categoria, si salva recedibile.
      const nonRecedibileDaSalvare = categoriaAlimentare(categories, values.category_id) ? nonRecedibile : false;
      if (recessoSegnabile && !eUnServizio && nonRecedibileDaSalvare !== recessoDiPartenza) {
        payload.non_recedibile = nonRecedibileDaSalvare;
      }
      /**
       * 28/10/2026 — CHI CORREGGE LA DESCRIZIONE NON RIMETTE IN MAGAZZINO LA
       * MERCE VENDUTA. La scorta partiva sempre, col numero visto all'apertura:
       * cinque focacce lette alle 9, due vendute alle 9:05, una parola corretta
       * alle 9:10 — e in vetrina tornavano cinque. Se il negoziante non l'ha
       * cambiata, la scorta non parte e in banca dati resta quella vera. Con le
       * varianti la somma la riallinea il trigger quando cambia una variante.
       *
       * LA PROVA: tests/unit/chi-corregge-la-descrizione-non-rimette-in-magazzino-la-merce-venduta.test.ts
       */
      // Riscritta uguale a quella vista (es. ha sfornato e rimesso 5): parte, e la
      // porta la scrive solo se in banca dati c'è ancora quel numero; se le vendite
      // l'hanno mossa lo dice, invece di rispondere «salvato» senza salvare.
      const scortaRiscritta = mode === 'edit' && scortaToccata.current && !unlimitedStock && !eUnServizio && 'stock' in payload;
      if (mode === 'edit' && !scortaRiscritta && !scortaCambiata(payload.stock, scortaAllApertura.current.prodotto)) {
        delete (payload as Partial<ProductPayload>).stock;
      }
      /**
       * 31/10/2026 — E QUELLA CAMBIATA SI SCRIVE SOLO SE NESSUNO L'HA MOSSA.
       * Accanto alla scorta nuova parte quella vista all'apertura: la porta di
       * scrittura la confronta con la banca dati e, se nel frattempo e' arrivato
       * un ordine, non salva e lo dice. Con le varianti la scorta del prodotto
       * non parte proprio: e' la somma delle varianti, e la tiene il trigger.
       *
       * LA PROVA: tests/unit/la-scorta-si-scrive-solo-se-in-banca-dati-c-e-ancora-quella-vista.test.ts
       */
      if (mode === 'edit' && hasVariants) delete (payload as Partial<ProductPayload>).stock;
      if (mode === 'edit' && 'stock' in payload && typeof scortaAllApertura.current.prodotto === 'number') {
        // La chiave e' `SCORTA_VISTA` di lib/products/salvataggio-tracciato.
        (payload as unknown as Record<string, unknown>).stock_visto = scortaAllApertura.current.prodotto;
        if (scortaRiscritta) (payload as unknown as Record<string, unknown>).stock_confermato = true;
      }
      /**
       * 6/9/2026 — UN SALVATAGGIO SCRIVE SOLO QUELLO CHE L'UTENTE HA CHIESTO.
       *
       * Il modulo avvisava del rischio e lasciava il pulsante acceso: chi
       * entrava per cambiare il prezzo, con le impostazioni del negozio non
       * lette, usciva col prodotto tolto dalla consegna veloce. Il selettore
       * mostrava «Spedizione 2-3 giorni», ma era un ripiego, non una scelta —
       * e il salvataggio lo scriveva in banca dati come se fosse una scelta.
       *
       * Un avviso non è un freno. Se non sappiamo cosa offre il negozio e il
       * negoziante non ha toccato il selettore, il campo non parte proprio: in
       * banca dati resta quello che c'era, e il prezzo si salva lo stesso.
       * Disabilitare il pulsante l'avrebbe lasciato senza poter salvare niente
       * per colpa di una lettura che non c'entra col suo lavoro.
       *
       * LA PROVA: tests/unit/il-salvataggio-non-scrive-quello-che-nessuno-ha-toccato.test.ts
       */
      if (consegnaDelNegozioNonLetta && !consegnaSceltaDalNegoziante && !eUnServizio) {
        delete (payload as Partial<ProductPayload>).express_enabled;
      }
      await onSubmit(payload, {
        intent,
        variants,
        campiDallAi: [...campiDallAi.current],
        scorteViste: { ...scortaAllApertura.current.varianti },
      });
    });
    return async (e?: React.BaseSyntheticEvent) => {
      if (invioInCorso.current) { e?.preventDefault(); return; }
      invioInCorso.current = true;
      try {
        await invia(e);
      } finally {
        invioInCorso.current = false;
      }
    };
  };

  // ---- Anteprima prezzo -----------------------------------------------------
  const priceNum = prezzoDelCampo(watch('price')) || 0;
  const cmpNum = prezzoDelCampo(watch('compareAtPrice')) || 0;
  // R10-004 (onda 2) — L'anteprima segue la regola della scheda vera (`scontoMostrato`): un listino
  // che al centesimo è uguale al prezzo non si barra, e il bollino non scrive «-0%».
  const scontoAnteprima = scontoMostrato({ prezzo: priceNum, prezzoDiListino: cmpNum });
  const hasDiscount = scontoAnteprima.barratoCents !== null;
  const discountPct = scontoAnteprima.percento;

  const busy = submitting || uploading;
  const primaryIntent: 'publish' | 'save' = mode === 'create' ? 'publish' : 'save';

  return (
    <div className="space-y-6">
      {/* AI per i negozi spenta al lancio (carta #209): questi strumenti chiamano
          /api/ai/* e /api/vision/* e risponderebbero «servizio non configurato». */}
      {aiAccesa && (<>
      <PhotoFillButton onFilled={handleExtracted} onImages={(files) => void handlePhotoImages(files)} />

      <VoiceProductButton
        attributeSchema={attrFields}
        topCategories={topCategories.map((c) => ({ name: c.name, slug: c.slug }))}
        onApplyPatch={applyPatch}
      />

      <ImproveAllPanel
        product={chatSnapshot}
        attributeSchema={attrFields}
        topCategories={topCategories.map((c) => ({ name: c.name, slug: c.slug }))}
        imageUrls={imageUrls}
        onApplyPatch={applyPatch}
        disabled={!(watch('name') ?? '').trim() && imageUrls.length === 0}
      />

      <QuickAiTools
        product={chatSnapshot}
        attributeSchema={attrFields}
        topCategories={topCategories.map((c) => ({ name: c.name, slug: c.slug }))}
        imageUrls={imageUrls}
        onApplyPatch={applyPatch}
        disabled={!(watch('name') ?? '').trim() && imageUrls.length === 0}
        accesa={aiAccesa}
      />

      <ProductChatAssistant
        product={chatSnapshot}
        attributeSchema={attrFields}
        topCategories={topCategories.map((c) => ({ name: c.name, slug: c.slug }))}
        imageUrls={imageUrls}
        onApplyPatch={applyPatch}
      />
      </>)}

      {daControllare.length > 0 && (
        <section
          aria-labelledby={`${idDaControllare}-titolo`}
          className="rounded-lg border border-accent-200 bg-accent-50 p-3"
        >
          <h2 id={`${idDaControllare}-titolo`} className="text-sm font-semibold text-accent-700">
            Da controllare
          </h2>
          <p className="mt-0.5 text-xs text-ink-600">
            L&apos;assistente proponeva queste cose, ma nella scheda NON sono state scritte. Decidi tu.
          </p>
          <ul className="mt-2 space-y-2">
            {daControllare.map((v, i) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 text-sm text-ink-800">
                <span id={`${idDaControllare}-${i}`} className="min-w-0 flex-1">
                  {v.motivo}
                </span>
                {v.valore !== undefined && (
                  <button
                    type="button"
                    onClick={() => usaProposta(v)}
                    aria-describedby={`${idDaControllare}-${i}`}
                    className="shrink-0 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-700"
                  >
                    Usa questo valore
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => togliDaControllare(v.id)}
                  aria-describedby={`${idDaControllare}-${i}`}
                  className="shrink-0 rounded-lg border border-accent-200 px-3 py-1.5 text-xs font-semibold text-accent-700 transition-colors hover:bg-accent-100"
                >
                  {v.valore !== undefined ? 'Non usarlo' : 'Ho capito'}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <form onSubmit={makeSubmit(primaryIntent)} className="bg-white border rounded-lg p-6 space-y-4">
        <fieldset>
          <legend className="text-sm font-medium text-ink-700 mb-2">Cosa vuoi mettere in vendita?</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['prodotto', 'servizio'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTipo(t)}
                aria-pressed={tipo === t}
                className={cn(
                  'rounded-lg border-2 p-3 text-left text-sm font-semibold transition',
                  tipo === t ? 'border-primary-500 bg-primary-50 text-ink-900' : 'border-cream-300 bg-white text-ink-700 hover:border-primary-300',
                )}
              >
                {t === 'prodotto' ? 'Un prodotto' : 'Un servizio'}
                <span className="block text-xs font-normal text-ink-500">
                  {t === 'prodotto' ? 'Si compra col carrello e si consegna' : 'Es. taglio, riparazione, servizio fotografico: il cliente lo prenota scrivendoti'}
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <Input
          label={eUnServizio ? 'Nome del servizio' : 'Nome prodotto'}
          {...register('name')}
          placeholder="Es. Pomodori biologici"
          hint={`Al massimo ${NOME_PRODOTTO_MAX} caratteri (${lunghezzaNomeProdotto(watch('name') ?? '')}/${NOME_PRODOTTO_MAX}).`}
          error={typeof errors.name?.message === 'string' ? errors.name.message : undefined}
        />

        <Textarea
          label="Descrizione"
          labelAction={aiAccesa ? (
            <span className="contents" onClickCapture={() => { descrizioneAllaRichiesta.current = getValues('description') ?? ''; }}>
            <AIDescriptionButton
              productName={watch('name') ?? ''}
              categoryName={categories.find((c) => c.id === currentCategoryId)?.name}
              currentText={watch('description') ?? ''}
              // R03-006 — Prima il testo generato (al massimo 3 frasi) prendeva il posto della
              // descrizione del negoziante, e i dettagli scritti da lui sparivano. Sopra un campo
              // vuoto entra com'era; sopra un testo già scritto si mostra come proposta.
              onResult={(text) => {
                if ((getValues('description') ?? '').trim()) {
                  descrizioneAllaProposta.current = descrizioneAllaRichiesta.current;
                  setPropostaDescrizione(text);
                }
                else setValue('description', text, { shouldValidate: true });
              }}
            />
            </span>
          ) : undefined}
          {...register('description')}
          rows={4}
          placeholder="Cosa è, materiali, dimensioni/taglia, condizione, cosa lo rende speciale…"
          error={typeof errors.description?.message === 'string' ? errors.description.message : undefined}
        />
        {propostaDescrizione !== null && (
          <div role="region" aria-label="Descrizione proposta dall'AI" className="space-y-2 rounded-lg border border-secondary-200 bg-secondary-50 p-3">
            <p className="text-xs font-semibold text-secondary-800">
              Proposta dell&apos;AI: la tua descrizione resta com&apos;è finché non scegli.
            </p>
            <p className="whitespace-pre-line text-sm text-gray-800">{propostaDescrizione}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  if (
                    (getValues('description') ?? '') !== descrizioneAllaProposta.current &&
                    !window.confirm('Hai cambiato la descrizione mentre la proposta era aperta: usando la proposta le tue correzioni vanno perse. Vuoi usarla lo stesso?')
                  ) return;
                  setValue('description', propostaDescrizione, { shouldValidate: true });
                  setPropostaDescrizione(null);
                }}
                className="rounded-lg border border-secondary-200 bg-white px-3 py-1.5 text-xs font-semibold text-secondary-800 hover:bg-secondary-100"
              >
                Usa questa
              </button>
              <button
                type="button"
                onClick={() => setPropostaDescrizione(null)}
                className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100"
              >
                Tieni la mia
              </button>
            </div>
          </div>
        )}

        {/* Prezzo + unità + prezzo pieno barrato */}
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Prezzo (€)"
            type="text"
            inputMode="decimal"
            {...register('price')}
            error={typeof errors.price?.message === 'string' ? errors.price.message : undefined}
          />
          <Select label="Unità" value={unit} onChange={(e) => setUnit(e.target.value as ProductUnit)}>
            {UNIT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Prezzo pieno (barrato)"
            type="text"
            inputMode="decimal"
            placeholder="Opzionale"
            hint="Mostra lo sconto rispetto a questo prezzo"
            {...register('compareAtPrice')}
            error={typeof errors.compareAtPrice?.message === 'string' ? errors.compareAtPrice.message : undefined}
          />
          {!eUnServizio && (
          <Select label="Condizione" value={condition} onChange={(e) => setCondition(e.target.value as ProductCondition | '')}>
            <option value="">— non specificata</option>
            {/* 30/10/2026 — Niente usato fra le scelte (MyCity non lo vende). Il valore di un
                prodotto vecchio si mostra com è e si salva com è: non si riscrive da solo. */}
            {condition && !condizioneDaScegliere(condition) && (
              <option value={condition}>{CONDITION_LABELS[condition] ?? condition}</option>
            )}
            {CONDIZIONI_DA_SCEGLIERE.map((c) => (
              <option key={c} value={c}>{CONDITION_LABELS[c]}</option>
            ))}
          </Select>
          )}
        </div>

        {/* Disponibilità + illimitato — nascosto quando ci sono varianti
            (la disponibilità è gestita per variante, vedi sotto). */}
        {eUnServizio ? (
          <div className="grid grid-cols-2 gap-4 items-start">
            <Input
              label="Durata in minuti (facoltativa)"
              type="number"
              inputMode="numeric"
              min={DURATA_MINIMA}
              max={DURATA_MASSIMA}
              placeholder="Es. 45"
              value={durataMinuti}
              onChange={(e) => setDurataMinuti(e.target.value)}
            />
            <Select label="Dove si fa (facoltativo)" value={doveServizio} onChange={(e) => setDoveServizio(e.target.value as DoveSiFa | '')}>
              <option value="">— non specificato</option>
              {DOVE_SI_FA.map((d) => (
                <option key={d} value={d}>{ETICHETTE_DOVE[d]}</option>
              ))}
            </Select>
            <p className="col-span-2 text-xs text-ink-500">
              Un servizio non si paga online: il cliente ti scrive dalla chat del sito per prenotare, e
              giorno, ora e pagamento li concordate voi.
            </p>
          </div>
        ) : hasVariants ? (
          <p className="rounded-lg bg-cream-50 px-3 py-2.5 text-sm text-ink-600">
            Disponibilità gestita per variante (totale: <strong>{totalVariantStock(variants)} pezzi</strong>).
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-4 items-start">
            <Input
              label="Disponibilità (pezzi)"
              type="number"
              inputMode="numeric"
              disabled={unlimitedStock}
              {...register('stock', { onChange: () => { scortaToccata.current = true; } })}
              error={typeof errors.stock?.message === 'string' ? errors.stock.message : undefined}
            />
            <div className="pt-7">
              <Checkbox
                label="Disponibilità illimitata"
                checked={unlimitedStock}
                onChange={(e) => setUnlimitedStock(e.target.checked)}
              />
            </div>
          </div>
        )}

        {recessoSegnabile && !eUnServizio && recessoAmmesso && (
          <Checkbox
            label="Escluso dal recesso: alimento fresco che si deteriora in fretta, o preparato su ordinazione"
            checked={nonRecedibile}
            onChange={(e) => setNonRecedibile(e.target.checked)}
          />
        )}

        {/* Categoria + sottocategoria (a due livelli) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select
            label="Categoria"
            value={currentTopId}
            onChange={(e) => setValue('category_id', e.target.value, { shouldValidate: true })}
            error={typeof errors.category_id?.message === 'string' ? errors.category_id.message : undefined}
          >
            <option value="">Seleziona...</option>
            {topCategories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
          {currentTopId && subcategories.length > 0 && (
            <Select
              id="sottocategoria-prodotto"
              label={sottocategoriaObbligatoria ? 'Sottocategoria' : 'Sottocategoria (opzionale)'}
              value={currentCategoryId !== currentTopId ? currentCategoryId : ''}
              onChange={(e) => {
                setErroreSottocategoria(null);
                setValue('category_id', e.target.value || currentTopId, { shouldValidate: true });
              }}
              error={mancaSottocategoria ? (erroreSottocategoria ?? undefined) : undefined}
            >
              <option value="">{sottocategoriaObbligatoria ? 'Seleziona...' : `— tutta «${topName}»`}</option>
              {subcategories.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          )}
        </div>

        {/* Attributi per categoria (+ scan EAN se previsto) */}
        <div id="attributi-categoria" className="border-t pt-4 space-y-3">
          {hasEanField && !eUnServizio && (
            <button
              type="button"
              onClick={() => setScanOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-cream-300 bg-white px-3 py-2 text-sm font-semibold text-ink-700 hover:border-primary-300 hover:bg-primary-50"
            >
              <ScanLine size={16} strokeWidth={2.2} aria-hidden /> Scansiona codice EAN
            </button>
          )}
          {aiAccesa && !eUnServizio && variantableFields.length > 0 && (
            <button
              type="button"
              onClick={() => void handleSuggestVariants()}
              disabled={aiVariantsBusy}
              className="inline-flex items-center gap-2 rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm font-semibold text-secondary-800 hover:bg-secondary-100 disabled:opacity-50"
            >
              {aiVariantsBusy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Wand2 size={16} strokeWidth={2.2} aria-hidden />}
              Suggerisci varianti con l&apos;AI
            </button>
          )}
          <AttributesFields
            fields={attrFields}
            values={attributes}
            onChange={setAttribute}
            categoryLabel={topCategoryLabel}
            variantAxes={eUnServizio ? undefined : variantAxes}
            onToggleVariant={eUnServizio ? undefined : toggleVariantAxis}
            onAxisValuesChange={setAxisValues}
          />

          {/* Disponibilità per variante: appare quando un campo è stato reso
              "varianti" qui sopra. Resta dentro la sezione Caratteristiche. */}
          {variants.length > 0 && (
            <div className="rounded-lg border border-cream-300 overflow-hidden">
              <div className="flex items-center justify-between bg-cream-50 px-3 py-2 text-xs font-semibold text-ink-600">
                {/* R02-021 — Il conto delle combinazioni, col tetto, prima di salvare. */}
                <span>Variante · {variants.length} di {MAX_VARIANTS} combinazioni</span>
                <span>Disponibilità</span>
              </div>
              <div className="divide-y divide-cream-200">
                {variants.map((v, idx) => (
                  <div key={v.label || idx} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="text-sm font-medium text-ink-800">{v.label || '—'}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={v.stock}
                      onChange={(e) => setVariantStock(idx, Number(e.target.value))}
                      aria-label={`Disponibilità ${v.label}`}
                      className="w-24 rounded-lg border border-cream-300 px-2 py-1 text-sm text-right focus-visible:ring-2 focus-visible:ring-primary-700 focus:outline-none focus:ring-1 focus:ring-primary-200"
                    />
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between bg-cream-50 px-3 py-2 text-sm font-semibold text-ink-700">
                <span>Totale</span>
                <span>{totalVariantStock(variants)} pezzi</span>
              </div>
            </div>
          )}
        </div>

        {/* Tag / parole chiave */}
        <div className="border-t pt-4">
          <label htmlFor={idTag} className="block text-sm font-medium text-ink-700 mb-1">Tag / parole chiave</label>
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-cream-300 p-2">
            {tags.map((t) => (
              <span key={t} className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2 py-0.5 text-xs font-semibold text-primary-700">
                {t}
                <button type="button" onClick={() => setTags(tags.filter((x) => x !== t))} aria-label={`Rimuovi ${t}`} className="text-primary-500 hover:text-primary-800">×</button>
              </span>
            ))}
            <input
              id={idTag}
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(tagInput); }
                else if (e.key === 'Backspace' && !tagInput && tags.length) setTags(tags.slice(0, -1));
              }}
              onBlur={() => addTag(tagInput)}
              placeholder={tags.length === 0 ? 'Es. regalo, artigianale, bio…' : 'Aggiungi tag'}
              className="flex-1 min-w-[8rem] border-0 p-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-700 focus-visible:ring-inset"
            />
          </div>
          <p className="text-xs text-ink-400 mt-1">Invio o virgola per aggiungere. Aiutano i clienti a trovarti.</p>
        </div>

        {/* Tempo di consegna — scelta binaria sempre visibile (non per un servizio: non si consegna) */}
        {!eUnServizio && (
        <div className="border-t pt-4">
          <p className="text-sm font-medium text-ink-700 mb-2">Tempo di consegna</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => scegliTempoDiConsegna(true)}
              aria-pressed={fastDelivery}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border-2 p-3 text-left transition',
                fastDelivery
                  ? 'border-primary-500 bg-primary-50'
                  : 'border-cream-300 bg-white hover:border-primary-300',
              )}
            >
              <Bike size={18} strokeWidth={2.2} className="mt-0.5 shrink-0 text-primary-600" aria-hidden />
              <span>
                <span className="block text-sm font-semibold text-ink-800">Consegna veloce</span>
                <span className="block text-xs text-ink-500">Se c&apos;è un fattorino in servizio</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => scegliTempoDiConsegna(false)}
              aria-pressed={!fastDelivery}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border-2 p-3 text-left transition',
                !fastDelivery
                  ? 'border-primary-500 bg-primary-50'
                  : 'border-cream-300 bg-white hover:border-primary-300',
              )}
            >
              <Truck size={18} strokeWidth={2.2} className="mt-0.5 shrink-0 text-ink-500" aria-hidden />
              <span>
                <span className="block text-sm font-semibold text-ink-800">Fascia oraria</span>
                <span className="block text-xs text-ink-500">All&apos;ora che sceglie il cliente</span>
              </span>
            </button>
          </div>
          <p className="text-xs text-ink-500 mt-1.5">
            Per ora questa scelta non cambia cosa vede il cliente: in cassa sceglie l&apos;ora della
            consegna, e la {VELOCE_IN_MINUTI} gliela proponiamo solo {QUANDO_SI_PUO_LA_VELOCE}.
          </p>
          {consegnaDelNegozioNonLetta ? (
            <p className="text-xs text-accent-700 mt-1.5">
              Non riesco a leggere le impostazioni di consegna del tuo negozio. Il resto lo salvi
              tranquillo: il tempo di consegna di questo prodotto resta com&apos;è, a meno che tu non
              scelga qui sopra. Per vederlo giusto, ricarica la pagina.
            </p>
          ) : (
            // 2291 — Qui c'era «la veloce richiede l'Express attivo: attivalo dal profilo»,
            // subito sotto «questa scelta non cambia cosa vede il cliente». Oggi la veloce
            // la decide il sito (ora, negozi aperti, fattorino libero), non l'interruttore:
            // la frase chiedeva di fare una cosa che non serve.
            null
          )}
        </div>
        )}

        <ProductImagesField
          value={imageUrls}
          onChange={setImageUrls}
          error={imageError}
          onUploadingChange={setUploading}
          onUploadSuccess={() => setImageError(null)}
          label={<>Foto del prodotto <span className="text-ink-400 font-normal">— almeno 1, consigliate 3</span></>}
          dropzoneHint="Trascina qui le foto o clicca per selezionarle"
          hint="Luce naturale, sfondo pulito, prodotto centrato — è la prima cosa che convince chi compra."
          showCoverBadge
          sfondoBiancoAcceso={aiAccesa && SFONDO_BIANCO_ACCESO}
        />

        {aiAccesa && imageUrls.length >= 2 && (
          <button
            type="button"
            onClick={() => void handleOrderPhotos()}
            disabled={aiPhotosBusy}
            className="inline-flex items-center gap-2 rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm font-semibold text-secondary-800 hover:bg-secondary-100 disabled:opacity-50"
          >
            {aiPhotosBusy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <ArrowUpDown size={16} strokeWidth={2.2} aria-hidden />}
            Ordina foto e scegli la copertina con l&apos;AI
          </button>
        )}

        {/* ANTEPRIMA */}
        <div className="border-t pt-4 space-y-f1">
          <h2 className="text-sm font-semibold text-ink-500 flex items-center gap-1.5">
            <Eye size={15} strokeWidth={2.2} aria-hidden />{' '}
            {vetrinaNonVisibile ? 'Anteprima — come lo vedranno i clienti quando la vetrina sarà visibile' : 'Anteprima — come la vede il cliente'}
          </h2>
          <div className="bg-white border border-cream-300 rounded-xl overflow-hidden shadow-warm max-w-[16rem]">
            <div className="aspect-square bg-cream-100">
              {imageUrls[0] ? (
                <img src={imageUrls[0]} alt={typeof attributes.alt_text === 'string' ? attributes.alt_text : ''} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-ink-300">
                  <ImageIcon size={40} strokeWidth={1.5} aria-hidden />
                </div>
              )}
            </div>
            <div className="p-3">
              <p className="font-semibold text-ink-900 line-clamp-1">{watch('name') || 'Nome prodotto'}</p>
              <p className="text-sm text-ink-500 line-clamp-2 mt-0.5">{watch('description') || 'La descrizione apparirà qui…'}</p>
              <p className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-bold text-primary-700">
                  {priceNum ? formatPrice(priceNum) : '€—'}
                  <span className="text-xs font-normal text-ink-400">{UNIT_SUFFIX[unit]}</span>
                </span>
                {hasDiscount && <span className="text-xs text-ink-400 line-through">{formatPrice(cmpNum)}</span>}
                {discountPct !== null && <span className="text-xs font-bold text-secondary-600">-{discountPct}%</span>}
              </p>
            </div>
          </div>
        </div>

        {perSalvare && (
          <p role="alert" className="text-sm font-semibold text-rose-700">{perSalvare}</p>
        )}
        {/* AZIONI */}
        {mode === 'create' ? (
          <div className="flex flex-col sm:flex-row gap-2">
            <Button type="submit" loading={submitting} disabled={busy} fullWidth size="lg">
              {vetrinaNonVisibile ? 'Salva il prodotto' : 'Pubblica prodotto'}
            </Button>
            <button
              type="button"
              onClick={makeSubmit('draft')}
              disabled={busy}
              className="sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg font-semibold text-ink-700 bg-white border-2 border-cream-300 hover:bg-cream-50 disabled:opacity-50"
            >
              <FileText size={16} aria-hidden /> Salva come bozza
            </button>
            {onDiscard && (
              <button
                type="button"
                onClick={onDiscard}
                disabled={busy}
                className="sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg font-semibold text-rose-700 bg-white border-2 border-rose-200 hover:bg-rose-50 disabled:opacity-50"
              >
                <Trash2 size={16} aria-hidden /> Elimina
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 pt-2 border-t">
            <Select label="Stato" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="available">In vendita</option>
              <option value="draft">Bozza (non visibile)</option>
              <option value="sold">Esaurito</option>
            </Select>
            <div className="flex flex-col-reverse sm:flex-row gap-2">
              {onDelete && (
                <button
                  type="button"
                  onClick={onDelete}
                  disabled={deleting}
                  className="sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg font-semibold text-rose-700 bg-white border-2 border-rose-200 hover:bg-rose-50 disabled:opacity-50"
                >
                  <Trash2 size={16} aria-hidden /> {deleteLabel}
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                className="flex-1 inline-flex items-center justify-center gap-2 bg-gradient-to-r from-primary-600 to-secondary-600 hover:from-primary-700 hover:to-secondary-700 disabled:opacity-40 text-white py-3 rounded-lg font-bold shadow-warm"
              >
                <Save size={18} aria-hidden /> {submitting ? 'Salvataggio…' : 'Salva modifiche'}
              </button>
            </div>
          </div>
        )}
      </form>

      {productId && (
        <Link
          href={`/product/${productId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm inline-flex items-center gap-1.5 text-primary-700 hover:underline"
        >
          <Eye size={15} strokeWidth={2.2} aria-hidden /> {vetrinaNonVisibile ? 'Apri la pagina del prodotto (i clienti non la vedono ancora)' : "Apri l'anteprima cliente"}
        </Link>
      )}

      <BarcodeScanner
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onDetected={(code) => void handleBarcodeDetected(code)}
      />
    </div>
  );
}
