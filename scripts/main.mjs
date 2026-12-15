import { MOD, LIMITED, t } from "./constants.mjs";
import * as S from "./source-mej.mjs";
import * as Server from "./server.mjs";
import { ShopApp } from "./app.mjs";
import { injectShopSheet } from "./mej-sheet.mjs";

Hooks.once("init", () => {
  const reg = (key, data) => game.settings.register(MOD, key, { name: `MOBILESHOPPING.Settings.${key}.name`,
    hint: `MOBILESHOPPING.Settings.${key}.hint`, ...data });
  reg("buybackFactor", { scope: "world", config: true, type: Number, default: 0.5,
    range: { min: 0, max: 1, step: 0.05 } });
  reg("confirmAlways", { scope: "world", config: true, type: Boolean, default: false });
  reg("receiptChat", { scope: "world", config: true, type: Boolean, default: true });
  reg("mobileWidth", { scope: "client", config: true, type: Number, default: 800 });

  game.modules.get(MOD).api = {
    open: shopId => ShopApp.open(resolveUuid(shopId)),
    openForAll: async (shopId, { users = null } = {}) => Server.openForAll(await pageOf(shopId), users),
    closeForAll: async shopId => Server.closeForAll(await pageOf(shopId)),
    configure: async (shopId, options) => Server.configure(await pageOf(shopId), options),
    restock: async (shopId, options) => Server.restock(await pageOf(shopId), options),
    purchase: req => Server.request("buy", req),
    sell: req => Server.request("sell", req),
  };
});

/** Journal id, journal uuid or page uuid → page uuid. */
function resolveUuid(shopId) {
  if ( !shopId ) return null;
  const journal = game.journal.get(shopId);
  if ( journal ) return S.shopPage(journal)?.uuid ?? null;
  const doc = fromUuidSync(shopId);
  if ( doc?.documentName === "JournalEntry" ) return S.shopPage(doc)?.uuid ?? null;
  return doc?.uuid ?? shopId;
}

async function pageOf(shopId) {
  const page = await fromUuid(resolveUuid(shopId));
  if ( !S.isShopPage(page) ) throw new Error(t("Error.NoShop"));
  return page;
}

// ------------------------------------------------------------------ map notes: players open the shop by clicking its note

/** The shop page behind a map note, if players may shop there. */
function shopOfNote(note) {
  const page = S.isShopPage(note?.page) ? note.page : S.shopPage(note?.entry);
  if ( !page || !S.isEnabled(page) ) return null;
  if ( !page.parent.testUserPermission(game.user, LIMITED) ) return null;
  return page;
}

Hooks.on("activateNote", (note, options) => {
  if ( game.user.isGM ) return true;
  const page = shopOfNote(note);
  if ( !page ) return true;
  ShopApp.open(page.uuid);
  return false;
});

Hooks.once("setup", () => {
  // Players with "Limited" permission may click the note of an enabled shop (Monk's and core need "Observer").
  const path = "foundry.canvas.placeables.Note.prototype._canView";
  const canView = function(wrapped, ...args) {
    if ( !game.user.isGM && shopOfNote(this) ) return true;
    return wrapped(...args);
  };
  if ( game.modules.get("lib-wrapper")?.active ) libWrapper.register(MOD, path, canView, "MIXED");
  else {
    const proto = foundry.canvas.placeables.Note.prototype;
    const old = proto._canView;
    proto._canView = function(...args) {
      return canView.call(this, old.bind(this), ...args);
    };
  }
});

// ------------------------------------------------------------------ GM opens / closes the shop for everyone

Hooks.once("ready", () => {
  Server.registerSocket();
  Hooks.on(`${MOD}.open`, uuid => {
    if ( !game.user.isGM ) ShopApp.open(uuid);
  });
  Hooks.on(`${MOD}.close`, uuid => ShopApp.closeShop(uuid));
  window.addEventListener("resize", foundry.utils.debounce(() => {
    const app = ShopApp.instance;
    if ( app?.rendered ) app.element.classList.toggle("ms-full", app.isMobileView());
  }, 200));
});

// ------------------------------------------------------------------ settings inside Monk's shop sheet

// standalone sheet, and the sheet inside Monk's journal window (Monk's calls renderJournalPageSheet there)
Hooks.on("renderShopSheet", (app, element) => injectShopSheet(app, element));
Hooks.on("renderJournalPageSheet", (app, element) => injectShopSheet(app, element));

// ------------------------------------------------------------------ live updates

function rerenderFor(page) {
  const app = ShopApp.instance;
  if ( !app?.rendered ) return;
  if ( page && app.state.pageUuid === page.uuid ) app.clampToShop();
  app.render();
}

Hooks.on("updateJournalEntryPage", page => {
  if ( S.isShopPage(page) ) rerenderFor(page);
});
Hooks.on("updateJournalEntry", journal => {
  const page = S.shopPage(journal);
  if ( page ) rerenderFor(page);
});
for ( const hook of ["updateActor", "createItem", "updateItem", "deleteItem"] ) {
  Hooks.on(hook, doc => {
    const actor = doc.documentName === "Actor" ? doc : doc.parent;
    const app = ShopApp.instance;
    if ( app?.rendered && actor && app.actor?.id === actor.id ) app.render();
  });
}
