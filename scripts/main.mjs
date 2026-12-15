import { MOD, t, esc, setting, mcsActive } from "./constants.mjs";
import * as S from "./source-mej.mjs";
import * as Server from "./server.mjs";
import { ShopApp } from "./app.mjs";

Hooks.once("init", () => {
  const reg = (key, data) => game.settings.register(MOD, key, { name: `MOBILESHOPPING.Settings.${key}.name`,
    hint: `MOBILESHOPPING.Settings.${key}.hint`, ...data });
  reg("buybackFactor", { scope: "world", config: true, type: Number, default: 0.5,
    range: { min: 0, max: 1, step: 0.05 } });
  reg("confirmAlways", { scope: "world", config: true, type: Boolean, default: false });
  reg("receiptChat", { scope: "world", config: true, type: Boolean, default: true });
  reg("playerButton", { scope: "world", config: true, type: Boolean, default: true,
    onChange: () => ui.journal?.render() });
  reg("mobileWidth", { scope: "client", config: true, type: Number, default: 800 });

  game.modules.get(MOD).api = {
    open: (shopId = null) => ShopApp.open(resolveUuid(shopId)),
    openForAll: async (shopId, { users = null } = {}) => Server.openForAll(await pageOf(shopId), users),
    closeForAll: async shopId => Server.closeForAll(await pageOf(shopId)),
    configure: async (shopId, options) => Server.configure(await pageOf(shopId), options),
    restock: async (shopId, options) => Server.restock(await pageOf(shopId), options),
    getShops: (user = game.user) => S.listShops(user, { pushedOnly: mcsActive() && !user.isGM }),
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

Hooks.once("ready", () => {
  Server.registerSocket();
  Hooks.on(`${MOD}.open`, uuid => {
    if ( game.user.isGM ) return;
    ShopApp.open(uuid, { pushed: true });
    renderBanner();
  });
  Hooks.on(`${MOD}.close`, uuid => {
    ShopApp.closeShop(uuid);
    renderBanner();
  });
  renderBanner();
  window.addEventListener("resize", foundry.utils.debounce(() => {
    const app = ShopApp.instance;
    if ( app?.rendered ) app.element.classList.toggle("ms-full", app.isMobileView());
  }, 200));
});

// ------------------------------------------------------------------ live updates

function rerenderFor(page) {
  const app = ShopApp.instance;
  if ( !app?.rendered ) return;
  if ( page && app.state.pageUuid === page.uuid ) app.clampToShop();
  app.render();
}

Hooks.on("updateJournalEntryPage", page => {
  if ( !S.isShopPage(page) ) return;
  rerenderFor(page);
  renderBanner();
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

// ------------------------------------------------------------------ entry points

Hooks.on("renderJournalDirectory", (app, html) => {
  const root = html instanceof HTMLElement ? html : html[0];
  if ( !root || root.querySelector(".ms-dir-button") ) return;
  if ( !game.user.isGM && (!setting("playerButton") || mcsActive()) ) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ms-dir-button";
  btn.innerHTML = `<i class="fa-solid fa-store"></i> ${esc(t("Shops"))}`;
  btn.addEventListener("click", () => ShopApp.open());
  const target = root.querySelector(".header-actions") ?? root.querySelector("header") ?? root;
  target.append(btn);
});

function contextOptions(app, options) {
  const page = li => S.shopPage(game.journal.get(li?.dataset?.entryId ?? li?.dataset?.documentId));
  const gm = li => game.user.isGM && !!page(li);
  options.push(
    { name: "MOBILESHOPPING.Menu.Open", icon: '<i class="fa-solid fa-store"></i>', condition: gm,
      callback: li => ShopApp.open(page(li).uuid) },
    { name: "MOBILESHOPPING.Menu.Enable", icon: '<i class="fa-solid fa-toggle-on"></i>',
      condition: li => gm(li) && !S.isEnabled(page(li)), callback: li => Server.setEnabled(page(li).parent, true) },
    { name: "MOBILESHOPPING.Menu.Disable", icon: '<i class="fa-solid fa-toggle-off"></i>',
      condition: li => gm(li) && S.isEnabled(page(li)), callback: li => Server.setEnabled(page(li).parent, false) },
    { name: "MOBILESHOPPING.Menu.OpenAll", icon: '<i class="fa-solid fa-door-open"></i>', condition: gm,
      callback: async li => {
        await Server.openForAll(page(li));
        ui.notifications.info(t("Info.Pushed", { shop: page(li).parent.name }));
      } },
    { name: "MOBILESHOPPING.Menu.CloseAll", icon: '<i class="fa-solid fa-door-closed"></i>',
      condition: li => gm(li) && !!S.pushedTo(page(li)), callback: li => Server.closeForAll(page(li)) },
    { name: "MOBILESHOPPING.Menu.Restock", icon: '<i class="fa-solid fa-dice"></i>', condition: gm,
      callback: async li => {
        const app = await ShopApp.open(page(li).uuid);
        app.state.tab = "admin";
        app.render();
      } },
  );
}
Hooks.on("getJournalEntryContextOptions", contextOptions);

// ------------------------------------------------------------------ Mobile Character Sheet: banner while the GM keeps a shop open

function renderBanner() {
  document.getElementById("ms-banner")?.remove();
  if ( game.user.isGM || !mcsActive() ) return;
  const pages = S.listShops(game.user, { pushedOnly: true });
  if ( !pages.length ) return;
  const bar = document.createElement("div");
  bar.id = "ms-banner";
  bar.className = "application ms-banner-bar"; // ".application" keeps it visible in Mobile Character Sheet mode
  for ( const p of pages ) {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<i class="fa-solid fa-store"></i> ${esc(t("Banner", { shop: p.parent.name }))}`;
    b.addEventListener("click", () => ShopApp.open(p.uuid, { pushed: true }));
    bar.append(b);
  }
  document.body.append(bar);
}
