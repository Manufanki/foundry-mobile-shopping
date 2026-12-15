/**
 * All access to the shop data of Monk's Enhanced Journal lives here, so another data source can replace it later.
 * A shop is a JournalEntry with one page whose flags["monks-enhanced-journal"].type is "shop".
 */
import { MOD, MEJ, AIM, LIMITED } from "./constants.mjs";

export function isShopPage(page) {
  return page?.documentName === "JournalEntryPage" && page.getFlag(MEJ, "type") === "shop";
}

export function shopPage(journal) {
  if ( !journal?.pages ) return null;
  return journal.pages.find(isShopPage) ?? null;
}

/** Items as an object { id: itemData } (older shops store an array). */
export function shopItems(page) {
  const raw = page?.getFlag(MEJ, "items") ?? {};
  if ( Array.isArray(raw) ) return Object.fromEntries(raw.filter(i => i?._id || i?.id).map(i => [i._id ?? i.id, i]));
  return foundry.utils.deepClone(raw);
}

export function shopImage(page) {
  return page?.parent?.getFlag(MEJ, "img") || page?.src || "icons/svg/hanging-sign.svg";
}

export function isOpen(page) {
  return (page?.getFlag(MEJ, "state") ?? "open") !== "closed";
}

/** "confirm" | "free" | "locked" */
export function purchasing(page) {
  return page?.getFlag(MEJ, "purchasing") ?? "confirm";
}

export function selling(page) {
  return page?.getFlag(MEJ, "selling") ?? "confirm";
}

export function isEnabled(page) {
  return !!page?.parent?.getFlag(MOD, "enabled");
}

/** { users: null | [ids] } while the GM has opened the shop for the players, else null. */
export function pushedTo(page) {
  return page?.getFlag(MOD, "pushed") ?? null;
}

export function isPushedFor(page, user) {
  const p = pushedTo(page);
  if ( !p ) return false;
  return !Array.isArray(p.users) || !p.users.length || p.users.includes(user.id);
}

/** Setting chosen with "Händler einstellen": { ort, stufe, fehlend, vorrat }. */
export function einstellung(page) {
  return page?.getFlag(AIM, "einstellung") ?? null;
}

export function limits(page) {
  return page?.getFlag(AIM, "haendler") ?? {};
}

/** All shops of the world the user may use. In Mobile Character Sheet mode only pushed shops count. */
export function listShops(user, { pushedOnly = false } = {}) {
  const pages = [];
  for ( const journal of game.journal ) {
    const page = shopPage(journal);
    if ( !page ) continue;
    if ( !user.isGM ) {
      if ( !isEnabled(page) || !journal.testUserPermission(user, LIMITED) ) continue;
      if ( pushedOnly && !isPushedFor(page, user) ) continue;
    }
    pages.push(page);
  }
  return pages.sort((a, b) => a.parent.name.localeCompare(b.parent.name, "de"));
}

/** Update the shop items; ids in `removed` are deleted. */
export async function writeItems(page, items, removed = [], extra = {}) {
  const update = { [`flags.${MEJ}.items`]: items, ...extra };
  for ( const id of removed ) update[`flags.${MEJ}.items.-=${id}`] = null;
  return page.update(update);
}
