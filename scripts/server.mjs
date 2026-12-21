/**
 * Buying, selling and shop management. Players cannot change the shop journal, so one active GM client
 * carries out every request it receives over the socket. Everything is checked again on the GM side.
 */
import { MOD, MEJ, AIM, SOCKET, LIMITED, t, esc, setting, coinLabels } from "./constants.mjs";
import * as L from "./logic.mjs";
import * as S from "./source-mej.mjs";

const pending = new Map();      // request id → { resolve }
let queue = Promise.resolve();  // GM: one request after the other

const OWNER = 3;

function isResponsibleGM() {
  return game.user.isGM && (game.users.activeGM?.id ?? game.user.id) === game.user.id;
}

// ------------------------------------------------------------------ socket

export function registerSocket() {
  game.socket.on(SOCKET, msg => onMessage(msg));
}

function emit(msg) {
  game.socket.emit(SOCKET, msg);
}

async function onMessage(msg) {
  switch ( msg?.type ) {
    case "request":
      if ( isResponsibleGM() ) {
        const result = await enqueue(msg);
        emit({ type: "result", id: msg.id, userId: msg.userId, ...result });
      }
      break;
    case "result":
      if ( msg.userId === game.user.id ) pending.get(msg.id)?.resolve(msg);
      break;
    case "open":
      if ( !msg.users?.length || msg.users.includes(game.user.id) ) Hooks.callAll(`${MOD}.open`, msg.pageUuid);
      break;
    case "close":
      Hooks.callAll(`${MOD}.close`, msg.pageUuid);
      break;
  }
}

/** Client side: send a buy or sell request and wait for the GM. */
export async function request(action, { pageUuid, actorUuid, lines }) {
  const msg = { type: "request", id: foundry.utils.randomID(), userId: game.user.id, action, pageUuid, actorUuid, lines };
  if ( game.user.isGM ) return enqueue(msg);
  if ( !game.users.activeGM ) return { ok: false, error: t("Error.NoGM") };
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      pending.delete(msg.id);
      resolve({ ok: false, error: t("Error.Timeout") });
    }, 10 * 60 * 1000);
    pending.set(msg.id, { resolve: r => { clearTimeout(timer); pending.delete(msg.id); resolve(r); } });
    emit(msg);
  });
}

function enqueue(msg) {
  const run = queue.then(() => handle(msg)).catch(err => {
    console.error(`${MOD} |`, err);
    return { ok: false, error: err.message ?? String(err) };
  });
  queue = run.catch(() => {});
  return run;
}

async function handle(msg) {
  if ( msg.action === "buy" ) return buy(msg);
  if ( msg.action === "sell" ) return sell(msg);
  return { ok: false, error: "unknown action" };
}

// ------------------------------------------------------------------ checks

async function context(msg) {
  const page = await fromUuid(msg.pageUuid);
  const actor = await fromUuid(msg.actorUuid);
  const user = game.users.get(msg.userId);
  if ( !S.isShopPage(page) || page.pack ) throw new Error(t("Error.NoShop"));
  if ( !user ) throw new Error("unknown user");
  if ( !user.isGM ) {
    if ( !S.isEnabled(page) || !page.parent.testUserPermission(user, LIMITED) ) throw new Error(t("Error.NotEnabled"));
    if ( !S.isOpen(page) ) throw new Error(t("Error.Closed"));
  }
  if ( !actor || actor.documentName !== "Actor" || !actor.testUserPermission(user, OWNER) ) {
    throw new Error(t("Error.NotYourCharacter"));
  }
  return { page, actor, user };
}

function checkBuy(page, actor, lines) {
  const items = S.shopItems(page);
  let total = 0;
  for ( const [id, qty] of Object.entries(lines ?? {}) ) {
    const it = items[id];
    const n = parseInt(qty) || 0;
    if ( n <= 0 ) continue;
    if ( !it || !L.buyable(it) ) throw new Error(t("Error.NotAvailable", { name: it?.name ?? id }));
    if ( n > L.stockOf(it) ) throw new Error(t("Error.Stock", { name: it.name, n: L.stockOf(it) }));
    total += L.itemCost(it) * n;
  }
  if ( L.purseCopper(actor.system.currency) < total ) throw new Error(t("Error.Money"));
  return { items, total };
}

function checkSell(page, actor, lines) {
  let total = 0;
  const factor = Number(setting("buybackFactor")) || 0.5;
  const rows = [];
  for ( const [id, qty] of Object.entries(lines ?? {}) ) {
    const item = actor.items.get(id);
    const n = parseInt(qty) || 0;
    if ( n <= 0 ) continue;
    if ( !item ) throw new Error(t("Error.ItemGone"));
    const reason = L.unsellableReason(item);
    if ( reason ) throw new Error(t(`Unsellable.${reason}`) + `: ${item.name}`);
    const have = Math.max(1, Number(item.system.quantity) || 1);
    if ( n > have ) throw new Error(t("Error.SellQuantity", { name: item.name }));
    const value = L.buybackValue(item, n, factor);
    rows.push({ item, n, value });
    total += value;
  }
  return { rows, total };
}

/** Selling limit of the current price level in copper, or null. */
function sellLimit(page) {
  const stufe = S.einstellung(page)?.stufe ?? "normal";
  return L.parseLimit(S.limits(page)?.verkaufslimit?.[stufe]);
}

function soldToday(page) {
  const v = page.getFlag(MOD, "verkauft");
  return v?.day === L.gameDay(game.time.worldTime) ? (v.copper ?? 0) : 0;
}

// ------------------------------------------------------------------ GM confirmation

async function confirm(title, html) {
  return foundry.applications.api.DialogV2.confirm({
    window: { title, icon: "fa-solid fa-cart-shopping" },
    content: html,
    yes: { label: t("Confirm.Accept"), icon: "fa-solid fa-check" },
    no: { label: t("Confirm.Decline"), icon: "fa-solid fa-xmark" },
    rejectClose: false,
  });
}

function linesHtml(rows) {
  const lab = coinLabels();
  return `<ul class="ms-confirm-lines">${rows.map(r =>
    `<li>${r.n} × ${esc(r.name)} <span>${esc(L.formatCopper(r.copper, lab))}</span></li>`).join("")}</ul>`;
}

// ------------------------------------------------------------------ buy

async function buy(msg) {
  const { page, actor, user } = await context(msg);
  let { items, total } = checkBuy(page, actor, msg.lines);
  if ( total <= 0 && !Object.keys(msg.lines ?? {}).length ) throw new Error(t("Error.EmptyCart"));
  const lab = coinLabels();

  const mode = S.purchasing(page);
  if ( !user.isGM && mode === "locked" ) throw new Error(t("Error.BuyLocked"));
  if ( !user.isGM && (mode === "confirm" || setting("confirmAlways")) ) {
    const rows = Object.entries(msg.lines).map(([id, n]) => ({ n, name: items[id].name, copper: L.itemCost(items[id]) * n }));
    const ok = await confirm(t("Confirm.BuyTitle", { shop: page.parent.name }),
      `<p>${t("Confirm.BuyText", { user: esc(user.name), actor: esc(actor.name) })}</p>${linesHtml(rows)}
       <p><strong>${t("Total")}: ${esc(L.formatCopper(total, lab))}</strong></p>`);
    if ( !ok ) return { ok: false, declined: true, error: t("Error.Declined") };
    ({ items, total } = checkBuy(page, actor, msg.lines));  // stock or money may have changed meanwhile
  }

  // money
  const purse = L.pay(actor.system.currency, total);
  if ( !purse ) throw new Error(t("Error.Money"));
  await actor.update({ "system.currency": purse });

  // items for the character
  const create = [];
  const receipt = [];
  for ( const [id, qty] of Object.entries(msg.lines) ) {
    const n = parseInt(qty) || 0;
    if ( n <= 0 ) continue;
    const shopItem = items[id];
    const service = L.isService(shopItem);
    if ( service ) {
      receipt.push({ name: shopItem.name, img: shopItem.img, n, copper: L.itemCost(shopItem) * n, service });
      continue;  // a service costs money only, the character receives no item
    }
    const data = L.itemForActor(shopItem, n);
    const stack = L.findStack(actor.items.contents, data);
    if ( stack ) await stack.update({ "system.quantity": (Number(stack.system.quantity) || 0) + data.system.quantity });
    else create.push(data);
    const stock = L.stockOf(shopItem);
    if ( Number.isFinite(stock) ) {
      shopItem.flags[MEJ].quantity = stock - n;
      shopItem.flags[MEJ].remaining = stock - n;
    }
    receipt.push({ name: shopItem.name, img: shopItem.img, n, copper: L.itemCost(shopItem) * n });
  }
  if ( create.length ) await actor.createEmbeddedDocuments("Item", create);

  await S.writeItems(page, items, [], {
    [`flags.${MOD}.log`]: addLog(page, "buy", user, actor, receipt, total),
    [`flags.${MOD}.kasse`]: S.cash(page) + total,
  });
  await chatReceipt("buy", page, actor, user, receipt, total);
  return { ok: true, receipt, total, purse: L.purseCopper(purse) };
}

// ------------------------------------------------------------------ sell

async function sell(msg) {
  const { page, actor, user } = await context(msg);
  let { rows, total } = checkSell(page, actor, msg.lines);
  if ( !rows.length ) throw new Error(t("Error.EmptyCart"));
  const lab = coinLabels();

  const mode = S.selling(page);
  if ( !user.isGM && mode === "locked" ) throw new Error(t("Error.SellLocked"));
  const checkCash = sum => {
    if ( sum > S.cash(page) ) throw new Error(t("Error.Cash", { cash: L.formatCopper(S.cash(page), lab) }));
  };
  checkCash(total);
  const limit = sellLimit(page);
  const over = limit !== null && soldToday(page) + total > limit;
  if ( !user.isGM && (mode === "confirm" || setting("confirmAlways") || over) ) {
    const warn = over ? `<p class="ms-warn">${t("Confirm.OverLimit", {
      limit: esc(L.formatCopper(limit, lab)), sold: esc(L.formatCopper(soldToday(page), lab)) })}</p>` : "";
    const ok = await confirm(t("Confirm.SellTitle", { shop: page.parent.name }),
      `<p>${t("Confirm.SellText", { user: esc(user.name), actor: esc(actor.name) })}</p>${warn}
       ${linesHtml(rows.map(r => ({ n: r.n, name: r.item.name, copper: r.value })))}
       <p><strong>${t("Payout")}: ${esc(L.formatCopper(total, lab))}</strong></p>`);
    if ( !ok ) return { ok: false, declined: true, error: t("Error.Declined") };
    ({ rows, total } = checkSell(page, actor, msg.lines));
    checkCash(total);
  }

  // shop: sold goods appear in the buy list
  const items = S.shopItems(page);
  const stufe = S.einstellung(page)?.stufe ?? "normal";
  for ( const r of rows ) {
    const data = r.item.toObject();
    const existing = L.findShopEntry(items, data);
    if ( existing ) {
      const it = items[existing];
      const stock = L.stockOf(it);
      if ( Number.isFinite(stock) ) {
        it.flags[MEJ].quantity = stock + r.n;
        it.flags[MEJ].remaining = stock + r.n;
      }
    } else {
      const id = foundry.utils.randomID();
      items[id] = L.shopEntryFromSold(data, r.n, { id, stufe, von: actor.name, am: game.time.worldTime });
    }
  }

  // character: money and items
  await actor.update({ "system.currency": L.credit(actor.system.currency, total) });
  const remove = [];
  for ( const r of rows ) {
    const have = Math.max(1, Number(r.item.system.quantity) || 1);
    if ( r.n >= have ) remove.push(r.item.id);
    else await r.item.update({ "system.quantity": have - r.n });
  }
  if ( remove.length ) await actor.deleteEmbeddedDocuments("Item", remove);

  const receipt = rows.map(r => ({ name: r.item.name, img: r.item.img, n: r.n, copper: r.value }));
  const day = L.gameDay(game.time.worldTime);
  await S.writeItems(page, items, [], {
    [`flags.${MOD}.log`]: addLog(page, "sell", user, actor, receipt, total),
    [`flags.${MOD}.verkauft`]: { day, copper: soldToday(page) + total },
    [`flags.${MOD}.kasse`]: Math.max(0, S.cash(page) - total),
  });
  await chatReceipt("sell", page, actor, user, receipt, total);
  return { ok: true, receipt, total, purse: L.purseCopper(actor.system.currency) };
}

// ------------------------------------------------------------------ log and chat

function addLog(page, art, user, actor, receipt, total) {
  const log = foundry.utils.deepClone(page.getFlag(MOD, "log") ?? []);
  log.unshift({ art, zeit: Date.now(), worldTime: game.time.worldTime, user: user.name, actor: actor.name,
    waren: receipt.map(r => ({ name: r.name, n: r.n, copper: r.copper })), copper: total });
  return log.slice(0, 200);
}

async function chatReceipt(art, page, actor, user, receipt, total) {
  if ( !setting("receiptChat") ) return;
  const lab = coinLabels();
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  const content = `<div class="ms-chat-receipt"><h3>${esc(t(art === "buy" ? "Receipt.Buy" : "Receipt.Sell",
    { shop: page.parent.name }))}</h3>${linesHtml(receipt)}<p><strong>${t(art === "buy" ? "Total" : "Payout")}:
    ${esc(L.formatCopper(total, lab))}</strong></p></div>`;
  await ChatMessage.create({ content, speaker: ChatMessage.getSpeaker({ actor }),
    whisper: [...new Set([user.id, ...gms])] });
}

// ------------------------------------------------------------------ GM tools

export async function setEnabled(journal, on) {
  const update = { [`flags.${MOD}.enabled`]: !!on };
  if ( on && (journal.ownership?.default ?? 0) < LIMITED ) update["ownership.default"] = LIMITED;
  await journal.update(update);
}

export async function openForAll(page, users = null) {
  if ( !game.user.isGM ) return;
  if ( !S.isEnabled(page) ) await setEnabled(page.parent, true);
  await page.setFlag(MOD, "pushed", { users: users?.length ? users : null });
  emit({ type: "open", pageUuid: page.uuid, users: users?.length ? users : null });
}

export async function closeForAll(page) {
  if ( !game.user.isGM ) return;
  await page.unsetFlag(MOD, "pushed");
  emit({ type: "close", pageUuid: page.uuid });
  Hooks.callAll(`${MOD}.close`, page.uuid);
}

const ORT_LABEL = () => ({ alle: t("Ort.alle"), begrenzt: t("Ort.begrenzt"), laendlich: t("Ort.laendlich"),
  staedtisch: t("Ort.staedtisch"), gehoben: t("Ort.gehoben") });
const STUFE_LABEL = () => ({ guenstig: t("Stufe.guenstig"), normal: t("Stufe.normal"), teuer: t("Stufe.teuer") });
export { ORT_LABEL, STUFE_LABEL };

async function rollTotal(formula) {
  if ( !formula || !String(formula).trim() ) return "";
  return (await new Roll(String(formula)).evaluate({ allowInteractive: false })).total;
}

/**
 * Location and price level, like the macro "Händler einstellen" (same fields).
 * vorrat: dice formula for a new stock, "" for unlimited, "keep" to leave the stock as it is.
 */
export async function configure(page, { ort = "alle", stufe = "normal", fehlend = "verstecken", vorrat = "keep" } = {}) {
  const keep = vorrat === "keep";
  const old = S.einstellung(page) ?? {};
  const formula = keep ? (old.formel ?? "") : String(vorrat ?? "").trim();
  const { items, available, missing } = await L.configureItems(S.shopItems(page),
    { ort, stufe, fehlend, vorrat: keep ? "keep" : !!formula }, () => rollTotal(formula));
  const hs = S.limits(page);
  const zeile = (titel, werte) => (werte?.[stufe] ? `<p><strong>${titel}:</strong> ${esc(werte[stufe])}</p>` : "");
  const kopf = `<div class="aim-haendler-einstellung"><p><strong>${t("Config.Set")}:</strong> ${esc(ORT_LABEL()[ort])}, ${esc(STUFE_LABEL()[stufe])}</p>`
    + zeile(t("Config.HeavySale"), hs.schwerer_verkauf) + zeile(t("Config.SellLimit"), hs.verkaufslimit) + "</div>";
  const text = (page.text?.content ?? "").replace(/<div class="aim-haendler-einstellung">[\s\S]*?<\/div>/, "");
  await S.writeItems(page, items, [], {
    "text.content": kopf + text,
    [`flags.${AIM}.einstellung`]: { ort, stufe, fehlend, vorrat: keep ? !!old.vorrat : !!formula, formel: formula },
    // a new shop type brings the standard cash of that type
    [`flags.${MOD}.kasse`]: (old.ort !== ort || old.stufe !== stufe) ? L.defaultCash(ort, stufe) : S.cash(page),
  });
  return { available, missing };
}

/** New random stock for all available items. */
export async function restock(page, { formula = "1d4", byRarity = null, removeUsed = true, onlyUsed = false } = {}) {
  const before = S.shopItems(page);
  const { items, rolled, removed } = await L.restockItems(before, rollTotal, { formula, byRarity, removeUsed, onlyUsed });
  const gone = Object.keys(before).filter(id => !(id in items));
  await S.writeItems(page, items, gone, onlyUsed ? {} : {
    [`flags.${MOD}.restock`]: { formula, byRarity, removeUsed },
    [`flags.${MOD}.kasse`]: L.defaultCash(S.einstellung(page)?.ort, S.einstellung(page)?.stufe),
  });
  await ChatMessage.create({
    content: `<p>${esc(t("Restock.Chat", { shop: page.parent.name, rolled, removed }))}</p>`,
    whisper: game.users.filter(u => u.isGM).map(u => u.id),
  });
  return { rolled, removed };
}

export async function setUnsellable(item, on) {
  return item.setFlag(MOD, "unsellable", !!on);
}
