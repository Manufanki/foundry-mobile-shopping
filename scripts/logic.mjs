/**
 * Pure helpers without Foundry dependencies (tested with node:test in tests/).
 * Money is handled in copper pieces (cp) internally.
 */

export const COIN = { pp: 1000, gp: 100, ep: 50, sp: 10, cp: 1 };
export const COIN_ORDER = ["pp", "gp", "ep", "sp", "cp"];
export const STUFEN = ["guenstig", "normal", "teuer"];
export const ORTE = ["begrenzt", "laendlich", "staedtisch", "gehoben"];
export const STUFEN_FAKTOR = { guenstig: 0.75, normal: 1, teuer: 1.5 };

const GERMAN_COIN = { PM: "pp", GM: "gp", EM: "ep", SM: "sp", KM: "cp" };

/** "45 gp", "1.500 GM", "0.5 gp", "3 SM" → { value, currency, copper }. Unknown → copper 0. */
export function parsePrice(text) {
  const s = String(text ?? "").trim();
  const m = s.match(/(-?[\d.,]+)\s*([a-zA-Z]{2})?/);
  if ( !m ) return { value: 0, currency: "gp", copper: 0 };
  let num = m[1];
  // German thousands separator "1.500" vs decimal "0.5"
  if ( /^\d{1,3}(\.\d{3})+$/.test(num) ) num = num.replace(/\./g, "");
  num = num.replace(",", ".");
  const value = parseFloat(num) || 0;
  let currency = (m[2] ?? "gp");
  currency = GERMAN_COIN[currency.toUpperCase()] ?? currency.toLowerCase();
  if ( !(currency in COIN) ) currency = "gp";
  return { value, currency, copper: Math.round(value * COIN[currency]) };
}

export function toCopper(value, denomination = "gp") {
  return Math.round((Number(value) || 0) * (COIN[denomination] ?? 100));
}

/** Copper → price string in the largest coin that fits evenly ("45 gp", "5 sp", "3 cp"). */
export function priceString(copper) {
  copper = Math.max(0, Math.round(copper));
  if ( copper % 100 === 0 ) return `${copper / 100} gp`;
  if ( copper % 10 === 0 ) return `${copper / 10} sp`;
  return `${copper} cp`;
}

/** Copper → { gp, sp, cp } (no pp, no ep): how change and payouts are given. */
export function splitCopper(copper) {
  copper = Math.max(0, Math.floor(copper));
  const gp = Math.floor(copper / 100);
  const sp = Math.floor((copper % 100) / 10);
  return { gp, sp, cp: copper % 10 };
}

/** Copper → "1 GM 5 SM 3 KM" with the given labels. */
export function formatCopper(copper, labels = { gp: "GM", sp: "SM", cp: "KM" }) {
  const p = splitCopper(copper);
  const parts = ["gp", "sp", "cp"].filter(k => p[k]).map(k => `${p[k]} ${labels[k]}`);
  return parts.length ? parts.join(" ") : `0 ${labels.gp}`;
}

export function purseCopper(currency = {}) {
  return COIN_ORDER.reduce((sum, k) => sum + (Number(currency[k]) || 0) * COIN[k], 0);
}

/**
 * Pay `copper` from a purse. Uses small coins first, then breaks the smallest coin that covers the rest
 * and gives change in gp/sp/cp. Returns the new purse or null if the money is not enough.
 */
export function pay(currency, copper) {
  copper = Math.round(copper);
  const have = Object.fromEntries(COIN_ORDER.map(k => [k, Math.max(0, Number(currency?.[k]) || 0)]));
  if ( copper <= 0 ) return have;
  if ( purseCopper(have) < copper ) return null;
  let rest = copper;
  for ( const k of [...COIN_ORDER].reverse() ) {
    const use = Math.min(have[k], Math.floor(rest / COIN[k]));
    have[k] -= use;
    rest -= use * COIN[k];
  }
  while ( rest > 0 ) {
    // break the smallest coin that is worth more than the rest
    const k = [...COIN_ORDER].reverse().find(c => have[c] > 0 && COIN[c] > rest)
      ?? [...COIN_ORDER].reverse().find(c => have[c] > 0);
    if ( !k ) return null;
    have[k] -= 1;
    const value = COIN[k];
    if ( value >= rest ) {
      const change = splitCopper(value - rest);
      for ( const c of ["gp", "sp", "cp"] ) have[c] += change[c];
      rest = 0;
    } else rest -= value;
  }
  return have;
}

/** Add `copper` to a purse in gp/sp/cp. */
export function credit(currency, copper) {
  const have = Object.fromEntries(COIN_ORDER.map(k => [k, Math.max(0, Number(currency?.[k]) || 0)]));
  const add = splitCopper(copper);
  for ( const c of ["gp", "sp", "cp"] ) have[c] += add[c];
  return have;
}

// ------------------------------------------------------------------ shop items (Monk's Enhanced Journal data)

export function mejFlags(item) {
  return item?.flags?.["monks-enhanced-journal"] ?? {};
}

/** Monk's bug: the eye toggle sets `hidden`, the player filter checks `hide`. Either one hides the item. */
export function isHidden(item) {
  return item?.hidden === true || item?.hide === true;
}

export function isLocked(item) {
  return item?.lock === true;
}

/**
 * A service (Dienstleistung): bought for money only, the character receives no item; never runs out.
 * Marked by flags["mobile-shopping"].service or flags["abenteuer-in-mittelerde"].haendler.dienst.
 */
export function isService(item) {
  return item?.flags?.["mobile-shopping"]?.service === true
    || item?.flags?.["abenteuer-in-mittelerde"]?.haendler?.dienst === true;
}

/** Stock: Infinity for unlimited ("" / null / undefined) and for services, otherwise a number ≥ 0. */
export function stockOf(item) {
  if ( isService(item) ) return Infinity;
  const q = mejFlags(item).quantity;
  if ( q === "" || q === null || q === undefined ) return Infinity;
  const n = parseInt(q);
  return Number.isNaN(n) ? Infinity : Math.max(0, n);
}

/** Price the player pays per unit in copper: `cost`, else `price`. */
export function itemCost(item) {
  const f = mejFlags(item);
  return parsePrice(f.cost ?? f.price).copper;
}

/** Can a player buy this item right now? */
export function buyable(item) {
  return !isHidden(item) && !isLocked(item) && stockOf(item) > 0;
}

/** Items a player may see, sorted by name. */
export function visibleItems(items) {
  return Object.entries(items ?? {})
    .filter(([, it]) => it && !isHidden(it))
    .map(([id, it]) => ({ id, ...it }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "de"));
}

/** lines: { itemId: qty } → total in copper (unknown items count 0). */
export function cartTotal(items, lines) {
  return Object.entries(lines ?? {}).reduce((sum, [id, qty]) => {
    const it = items?.[id];
    return it ? sum + itemCost(it) * Math.max(0, qty) : sum;
  }, 0);
}

/**
 * Clamp cart lines to what the shop has: drops hidden, locked and missing items, cuts to stock.
 * Returns { lines, changed }.
 */
export function clampCart(items, lines) {
  const out = {};
  let changed = false;
  for ( const [id, qty] of Object.entries(lines ?? {}) ) {
    const it = items?.[id];
    const max = it && buyable(it) ? stockOf(it) : 0;
    const n = Math.min(Math.max(0, parseInt(qty) || 0), max);
    if ( n !== qty ) changed = true;
    if ( n > 0 ) out[id] = n;
  }
  return { lines: out, changed };
}

// ------------------------------------------------------------------ selling

/** Full value of one unit of an actor item in copper (catalog normal price wins). */
export function unitValue(item) {
  const katalog = item?.flags?.["abenteuer-in-mittelerde"]?.haendler?.preise?.normal;
  if ( katalog ) return parsePrice(katalog).copper;
  const p = item?.system?.price ?? {};
  return toCopper(p.value, p.denomination || "gp");
}

/** What the merchant pays for `qty` units: value × factor, rounded down to whole copper. */
export function buybackValue(item, qty, factor = 0.5) {
  return Math.floor(unitValue(item) * Math.max(0, qty) * factor);
}

export const SELLABLE_TYPES = ["weapon", "equipment", "consumable", "tool", "loot", "container"];

/** Why an actor item cannot be sold, or null. */
export function unsellableReason(item) {
  if ( !SELLABLE_TYPES.includes(item?.type) ) return "type";
  if ( item?.flags?.["mobile-shopping"]?.unsellable ) return "unsellable";
  if ( item?.system?.equipped ) return "equipped";
  if ( unitValue(item) <= 0 ) return "worthless";
  return null;
}

// ------------------------------------------------------------------ limits

/** "bis 2.000 GM" / "ab 1.000 GM" / "1.500 GM" → copper, or null. */
export function parseLimit(text) {
  if ( !text ) return null;
  const m = String(text).match(/([\d.,]+)\s*(PM|GM|EM|SM|KM|pp|gp|ep|sp|cp)/i);
  return m ? parsePrice(`${m[1]} ${m[2]}`).copper : null;
}

export function gameDay(worldTime) {
  return Math.floor((Number(worldTime) || 0) / 86400);
}

// ------------------------------------------------------------------ configuration (location and price level)

/** Price string of an item for a price level: catalog price, else base price × factor. */
export function priceForLevel(item, stufe) {
  const h = item?.flags?.["abenteuer-in-mittelerde"]?.haendler;
  if ( h?.preise?.[stufe] ) return h.preise[stufe];
  const base = item?.flags?.["mobile-shopping"]?.basePrice ?? mejFlags(item).price;
  const copper = parsePrice(base).copper;
  const faktor = STUFEN_FAKTOR[stufe] ?? 1;
  return faktor === 1 ? (base ?? priceString(copper)) : priceString(roundCoin(copper * faktor));
}

/** Round to whole coins of the size of the value (≥1 gp → gp, ≥1 sp → sp, else cp). */
export function roundCoin(copper) {
  if ( copper >= 100 ) return Math.round(copper / 100) * 100;
  if ( copper >= 10 ) return Math.round(copper / 10) * 10;
  return Math.max(1, Math.round(copper));
}

export function availableAt(item, ort) {
  if ( !ort || ort === "alle" ) return true;
  const orte = item?.flags?.["abenteuer-in-mittelerde"]?.haendler?.orte;
  return !Array.isArray(orte) || orte.includes(ort);
}

/**
 * Apply location and price level to shop items (same fields as the macro "Händler einstellen").
 * rollStock(item) → number or "" (unlimited); called only for available items when `vorrat` is set.
 * Returns { items, available, missing }.
 */
export async function configureItems(items, { ort = "alle", stufe = "normal", fehlend = "verstecken", vorrat = false },
  rollStock = null) {
  const out = structuredClone(items ?? {});
  let available = 0, missing = 0;
  for ( const it of Object.values(out) ) {
    const mej = (it.flags ??= {})["monks-enhanced-journal"] ??= {};
    const ms = it.flags["mobile-shopping"] ??= {};
    ms.basePrice ??= mej.price;
    const da = availableAt(it, ort);
    const preis = priceForLevel(it, stufe);
    mej.price = preis;
    mej.cost = preis;
    const hide = !da && fehlend === "verstecken";
    it.hidden = hide;
    it.hide = hide;
    // "gesperrt" in the catalog data: visible but not for sale until the GM unlocks it
    it.lock = it.flags["abenteuer-in-mittelerde"]?.haendler?.gesperrt === true || (!da && fehlend === "sperren");
    if ( ms.gebraucht ) {
      // second-hand goods from players keep their stock
    } else if ( vorrat && rollStock ) {
      const n = (da && !isService(it)) ? await rollStock(it) : "";
      mej.quantity = n;
      mej.remaining = n;
    } else if ( vorrat === false ) {
      mej.quantity = "";
      mej.remaining = "";
    }
    da ? available++ : missing++;
  }
  return { items: out, available, missing };
}

/** Stock formula for an item: per-rarity map wins, else the default formula. */
export function stockFormula(item, defaultFormula = "1d4", byRarity = null) {
  const r = item?.system?.rarity || "common";
  return (byRarity && byRarity[r]) || defaultFormula;
}

/**
 * Restock: new random stock for every available item (not hidden, not locked).
 * roll(formula) → number. Second-hand goods are removed when `removeUsed` is set.
 */
export async function restockItems(items, roll, { formula = "1d4", byRarity = null, removeUsed = true, onlyUsed = false } = {}) {
  const out = structuredClone(items ?? {});
  let rolled = 0, removed = 0;
  for ( const [id, it] of Object.entries(out) ) {
    if ( removeUsed && it?.flags?.["mobile-shopping"]?.gebraucht ) {
      delete out[id];
      removed++;
      continue;
    }
    if ( onlyUsed || isHidden(it) || isLocked(it) || isService(it) ) continue;
    const n = Math.max(0, Math.floor(await roll(stockFormula(it, formula, byRarity))));
    const mej = (it.flags ??= {})["monks-enhanced-journal"] ??= {};
    mej.quantity = n;
    mej.remaining = n;
    rolled++;
  }
  return { items: out, rolled, removed };
}

// ------------------------------------------------------------------ bought / sold item data

const SHOP_ONLY = ["uuid", "hidden", "hide", "lock", "_id", "folder", "sort", "ownership", "_stats"];

/** Item data for the actor from a shop item: without shop fields, quantity = bought units × pack size. */
export function itemForActor(shopItem, qty) {
  const data = structuredClone(shopItem);
  const source = data.uuid ?? null;
  for ( const k of SHOP_ONLY ) delete data[k];
  if ( data.flags ) {
    delete data.flags["monks-enhanced-journal"];
    if ( data.flags["mobile-shopping"] ) delete data.flags["mobile-shopping"];
    if ( data.flags["abenteuer-in-mittelerde"]?.haendler ) delete data.flags["abenteuer-in-mittelerde"].haendler;
  }
  data.system ??= {};
  data.system.quantity = Math.max(1, Number(shopItem?.system?.quantity) || 1) * qty;
  data.system.equipped = false;
  if ( "container" in data.system ) data.system.container = null;
  for ( const e of data.effects ?? [] ) delete e._id;
  if ( source ) data._stats = { compendiumSource: source };
  return data;
}

export function sourceOf(item) {
  return item?._stats?.compendiumSource ?? item?.flags?.core?.sourceId ?? item?.uuid ?? null;
}

export const STACKABLE_TYPES = ["consumable", "loot"];

/** Find an item in a list that a new item of the same kind should stack onto. */
export function findStack(list, data) {
  if ( !STACKABLE_TYPES.includes(data?.type) ) return null;
  const src = sourceOf(data);
  return list.find(i => i.type === data.type && i.name === data.name
    && (!src || !sourceOf(i) || sourceOf(i) === src)) ?? null;
}

/**
 * A sold actor item as shop entry: full price of the current price level, stock = sold units,
 * marked as second hand, available everywhere.
 */
export function shopEntryFromSold(actorItem, qty, { id, stufe = "normal", von = "", am = 0 } = {}) {
  const data = structuredClone(actorItem);
  const source = sourceOf(actorItem);
  for ( const k of ["_id", "folder", "sort", "ownership", "_stats"] ) delete data[k];
  data._id = id;
  if ( source ) data.uuid = source;
  data.system ??= {};
  data.system.quantity = 1;
  data.system.equipped = false;
  if ( "container" in data.system ) data.system.container = null;
  const base = priceString(unitValue(actorItem));
  data.flags ??= {};
  data.flags["mobile-shopping"] = { gebraucht: { von, am }, basePrice: base };
  const preis = priceForLevel({ flags: data.flags }, stufe);
  data.flags["monks-enhanced-journal"] = { price: preis, cost: preis, quantity: qty, remaining: qty };
  const h = data.flags["abenteuer-in-mittelerde"]?.haendler;
  if ( h ) h.orte = [...ORTE];
  data.hidden = false;
  data.hide = false;
  data.lock = false;
  return data;
}

/** Find an existing shop entry for a sold item (same source, else same name and type). */
export function findShopEntry(items, actorItem) {
  const src = sourceOf(actorItem);
  for ( const [id, it] of Object.entries(items ?? {}) ) {
    if ( src && sourceOf(it) === src ) return id;
  }
  for ( const [id, it] of Object.entries(items ?? {}) ) {
    if ( it.name === actorItem.name && it.type === actorItem.type ) return id;
  }
  return null;
}

// ------------------------------------------------------------------ merchant's cash

/**
 * Standard cash of a merchant in gp by location and price level. A merchant can only pay for goods with the
 * cash he has: selling to him lowers it, buying from him raises it. Premium shops can pay the 100,000 gp a
 * legendary item fetches at half its value (200,000 gp), premium expensive shops even two of them.
 */
export const KASSE_ORT = { begrenzt: 100, laendlich: 400, alle: 10000, staedtisch: 4000, gehoben: 100000 };
export const KASSE_STUFE = { guenstig: 0.5, normal: 1, teuer: 2 };

export function defaultCash(ort = "alle", stufe = "normal") {
  const gp = (KASSE_ORT[ort] ?? KASSE_ORT.alle) * (KASSE_STUFE[stufe] ?? 1);
  return Math.round(gp * 100);
}
