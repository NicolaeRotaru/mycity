import type { SupabaseClient } from '@supabase/supabase-js';
import { coordinateDaIndirizziSalvati, type IndirizzoConsegna } from '@/lib/shipping-coordinate';
import { coordinateDiUnIndirizzo } from '@/lib/geocodifica';
import { fuoriZonaDiConsegna } from '@/lib/ordini/zona-di-consegna';
import { logger } from '@/lib/logger';

/**
 * 28/11/2026 (onda 3, R19-004) — LE COORDINATE DELLA RUBRICA SCRITTE DALLA RICERCA DI PRIMA.
 *
 * Le rotte d'ordine prendono per prime le coordinate dell'indirizzo salvato in rubrica, se via,
 * città e CAP combaciano (lib/shipping-coordinate.ts). Ma fino al 26/11 la ricerca dell'indirizzo
 * era a testo libero (lib/geocodifica.ts, R27-001): «Via Roma 10, 29121 Piacenza» finiva a
 * Podenzano. Chi aveva salvato l'indirizzo allora tiene quelle coordinate, e la rubrica non le
 * cambia se il testo resta uguale: la cassa lo diceva «troppo lontano» a ogni ordine, anche
 * scrivendo l'indirizzo a mano (il testo combacia, vincono le coordinate salvate).
 *
 * Qui la regola: le coordinate salvate valgono come prima, finché dicono «dentro la zona». Quando
 * dicono «fuori», prima di rifiutare si chiede alla ricerca di oggi, la stessa dell'indirizzo
 * scritto a mano. Se quella lo trova dentro la zona per ogni negozio, valgono le sue; e la rubrica
 * si corregge (solo le righe che hanno ancora le coordinate vecchie, mai una cambiata intanto),
 * così anche la cassa, al prossimo giro, smette di fermare il pulsante. Se la ricerca di oggi non
 * lo trova, o lo trova fuori, resta tutto come prima: le coordinate salvate, e il rifiuto.
 *
 * Le coordinate non entrano nel prezzo (lib/shipping.ts: la spedizione è zero, la consegna non
 * dipende dalla distanza): servono alla zona e alla mappa del fattorino.
 */
export type Coordinate = { lat: number; lng: number };
export type NegozioConPosizione = { store_lat?: number | null; store_lng?: number | null };

type ClientDellaRubrica = Pick<SupabaseClient, 'from'>;

function fuoriPerQualcuno(negozi: readonly NegozioConPosizione[], dove: Coordinate): boolean {
  return negozi.some((n) =>
    fuoriZonaDiConsegna({
      storeLat: n.store_lat ?? null,
      storeLng: n.store_lng ?? null,
      deliveryLat: dove.lat,
      deliveryLng: dove.lng,
    }),
  );
}

async function correggiLaRubrica(admin: ClientDellaRubrica, userId: string, vecchie: Coordinate, nuove: Coordinate): Promise<void> {
  try {
    const { error } = await admin
      .from('user_addresses')
      .update({ lat: nuove.lat, lng: nuove.lng })
      .eq('user_id', userId)
      .eq('lat', vecchie.lat)
      .eq('lng', vecchie.lng);
    if (error) logger.warn('[consegna] coordinate della rubrica non corrette', { message: error.message });
  } catch (e) {
    logger.warn('[consegna] coordinate della rubrica non corrette', { message: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * `salvate`: quelle da usare dove prima si usavano le coordinate della rubrica (il conto).
 * `perLaMappa`: quelle della zona e dell'ordine scritto (rubrica, o ricerca se la rubrica non le ha).
 */
export async function coordinateDellaConsegna(
  admin: ClientDellaRubrica,
  userId: string,
  indirizzo: IndirizzoConsegna,
  negozi: readonly NegozioConPosizione[],
  ritiroInNegozio: boolean,
): Promise<{ salvate: Coordinate | null; perLaMappa: Coordinate | null }> {
  const salvate = await coordinateDaIndirizziSalvati(admin, userId, indirizzo);
  if (!salvate) return { salvate: null, perLaMappa: await coordinateDiUnIndirizzo(indirizzo) };
  if (ritiroInNegozio || !fuoriPerQualcuno(negozi, salvate)) return { salvate, perLaMappa: salvate };

  const diOggi = await coordinateDiUnIndirizzo(indirizzo);
  if (!diOggi || fuoriPerQualcuno(negozi, diOggi)) return { salvate, perLaMappa: salvate };

  logger.info('[consegna] coordinate della rubrica fuori zona, la ricerca di oggi le trova dentro: valgono quelle nuove', { userId });
  await correggiLaRubrica(admin, userId, salvate, diOggi);
  return { salvate: diOggi, perLaMappa: diOggi };
}
