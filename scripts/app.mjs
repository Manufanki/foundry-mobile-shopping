/**
 * The shop window: one ApplicationV2 for PC (window) and mobile (full screen), same logic and markup.
 */
import { MOD, t, esc, setting, mcsActive, coinLabels } from "./constants.mjs";
import * as L from "./logic.mjs";
import * as S from "./source-mej.mjs";
import * as Server from "./server.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const RARITIES = ["common", "uncommon", "rare", "veryRare", "legendary", "artifact"];

function money(copper) {
  return L.formatCopper(copper, coinLabels());
}

function typeLabel(type) {
  const k = CONFIG.Item.typeLabels?.[type];
  return k ? game.i18n.localize(k) : type;
}

function rarityLabel(r) {
  const v = CONFIG.DND5E?.itemRarity?.[r];
  return v ? game.i18n.localize(typeof v === "string" ? v : v.label) : "";
}

export class ShopApp extends ApplicationV2 {
  static #instance = null;

  static DEFAULT_OPTIONS = {
    id: "mobile-shopping",
    classes: ["mobile-shopping"],
    tag: "div",
    window: { title: "MOBILESHOPPING.Title", icon: "fa-solid fa-store", resizable: true },
    position: { width: 940, height: 720 },
    actions: {
      view: ShopApp.#onView,
      openShop: ShopApp.#onOpenShop,
      tab: ShopApp.#onTab,
      add: ShopApp.#onAdd,
      dec: ShopApp.#onDec,
      remove: ShopApp.#onRemove,
      detail: ShopApp.#onDetail,
      closeDetail: ShopApp.#onCloseDetail,
      sellAdd: ShopApp.#onSellAdd,
      sellDec: ShopApp.#onSellDec,
      checkout: ShopApp.#onCheckout,
      dismiss: ShopApp.#onDismiss,
      backToSheet: ShopApp.#onBackToSheet,
      unsellable: ShopApp.#onUnsellable,
      adminEnable: ShopApp.#onAdminEnable,
      adminOpen: ShopApp.#onAdminOpen,
      adminClose: ShopApp.#onAdminClose,
      adminConfigure: ShopApp.#onAdminConfigure,
      adminRestock: ShopApp.#onAdminRestock,
    },
  };

  state = {
    view: "shops",     // shops | shop | cart | receipt
    tab: "buy",        // buy | sell | admin
    pageUuid: null,
    actorId: null,
    search: "",
    type: "",
    sort: "name",
    detail: null,      // { id, html }
    busy: false,
    error: null,
    notice: null,
    receipt: null,
  };

  // ---------------------------------------------------------------- opening

  static get instance() {
    return ShopApp.#instance;
  }

  /** Open the shop list or a shop. Players in Mobile Character Sheet mode only reach shops the GM pushed. */
  static async open(pageUuid = null, { pushed = false } = {}) {
    if ( !game.user.isGM && mcsActive() && !pushed ) {
      const page = pageUuid ? await fromUuid(pageUuid) : null;
      if ( !page || !S.isPushedFor(page, game.user) ) {
        ui.notifications.info(t("Info.OnlyGM"));
        return null;
      }
    }
    const app = ShopApp.#instance ??= new ShopApp();
    if ( pageUuid ) {
      app.state.pageUuid = pageUuid;
      app.state.view = "shop";
      app.state.tab = "buy";
    } else if ( !app.state.pageUuid ) app.state.view = "shops";
    app.state.detail = null;
    app.state.error = null;
    await app.render({ force: true });
    app.bringToFront?.();
    return app;
  }

  static closeShop(pageUuid) {
    const app = ShopApp.#instance;
    if ( !app?.rendered ) return;
    if ( game.user.isGM ) return;
    if ( !pageUuid || app.state.pageUuid === pageUuid ) {
      if ( mcsActive() ) app.close();
      else {
        app.state.view = "shops";
        app.state.pageUuid = null;
        app.render();
      }
    }
  }

  async close(options) {
    const r = await super.close(options);
    return r;
  }

  get title() {
    const page = this.page;
    return page ? page.parent.name : t("Title");
  }

  get page() {
    if ( !this.state.pageUuid ) return null;
    const page = fromUuidSync(this.state.pageUuid);
    return S.isShopPage(page) ? page : null;
  }

  // ---------------------------------------------------------------- characters and carts

  get actors() {
    return game.actors.filter(a => a.type === "character" && a.isOwner)
      .sort((a, b) => a.name.localeCompare(b.name, "de"));
  }

  get actor() {
    const list = this.actors;
    return list.find(a => a.id === this.state.actorId)
      ?? (game.user.character?.isOwner ? game.user.character : null)
      ?? list[0] ?? null;
  }

  #cartKey(page = this.page, actor = this.actor) {
    return `${MOD}.cart.${game.user.id}.${page?.uuid}.${actor?.id}`;
  }

  getCart(page = this.page, actor = this.actor) {
    try {
      const c = JSON.parse(localStorage.getItem(this.#cartKey(page, actor)) ?? "null");
      return { buy: c?.buy ?? {}, sell: c?.sell ?? {} };
    } catch {
      return { buy: {}, sell: {} };
    }
  }

  setCart(cart, page = this.page, actor = this.actor) {
    localStorage.setItem(this.#cartKey(page, actor), JSON.stringify(cart));
  }

  /** After the shop changed (restock, purchase of others): cut the cart to the stock and tell the player. */
  clampToShop() {
    const page = this.page;
    if ( !page ) return;
    const cart = this.getCart();
    const { lines, changed } = L.clampCart(S.shopItems(page), cart.buy);
    if ( changed ) {
      cart.buy = lines;
      this.setCart(cart);
      this.state.notice = t("Info.CartAdjusted");
    }
  }

  cartCount() {
    const c = this.getCart();
    return Object.values(c.buy).reduce((s, n) => s + n, 0) + Object.values(c.sell).reduce((s, n) => s + n, 0);
  }

  // ---------------------------------------------------------------- rendering

  isMobileView() {
    return mcsActive() || window.innerWidth <= (Number(setting("mobileWidth")) || 800);
  }

  async _renderHTML() {
    return this.#html();
  }

  _replaceHTML(result, content) {
    content.innerHTML = result;
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;
    el.classList.toggle("ms-full", this.isMobileView());
    el.classList.toggle("ms-mcs", mcsActive());
    const q = s => el.querySelector(s);
    q(".ms-search")?.addEventListener("input", ev => {
      this.state.search = ev.currentTarget.value;
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(() => this.render().then(() => {
        const s = this.element.querySelector(".ms-search");
        s?.focus();
        s?.setSelectionRange?.(s.value.length, s.value.length);
      }), 250);
    });
    q(".ms-type")?.addEventListener("change", ev => { this.state.type = ev.currentTarget.value; this.render(); });
    q(".ms-sort")?.addEventListener("change", ev => { this.state.sort = ev.currentTarget.value; this.render(); });
    q(".ms-actor")?.addEventListener("change", ev => { this.state.actorId = ev.currentTarget.value; this.render(); });
    el.querySelectorAll(".ms-qty-input").forEach(inp => inp.addEventListener("change", ev => {
      const { id, kind } = ev.currentTarget.dataset;
      const cart = this.getCart();
      const n = Math.max(0, parseInt(ev.currentTarget.value) || 0);
      if ( n ) cart[kind][id] = n;
      else delete cart[kind][id];
      if ( kind === "buy" ) cart.buy = L.clampCart(S.shopItems(this.page), cart.buy).lines;
      this.setCart(cart);
      this.render();
    }));
  }

  #html() {
    const page = this.page;
    if ( this.state.view !== "shops" && !page ) this.state.view = "shops";
    const actor = this.actor;
    const parts = [];
    parts.push(this.#header(actor));
    if ( this.state.error ) parts.push(`<div class="ms-msg ms-error"><span>${esc(this.state.error)}</span><button type="button" data-action="dismiss" aria-label="OK"><i class="fa-solid fa-xmark"></i></button></div>`);
    if ( this.state.notice ) parts.push(`<div class="ms-msg ms-notice"><span>${esc(this.state.notice)}</span><button type="button" data-action="dismiss" aria-label="OK"><i class="fa-solid fa-xmark"></i></button></div>`);
    parts.push(`<main class="ms-main">`);
    if ( !actor && !game.user.isGM ) parts.push(`<p class="ms-empty">${t("Info.NoCharacter")}</p>`);
    else if ( this.state.view === "shops" ) parts.push(this.#shops());
    else if ( this.state.view === "shop" ) parts.push(this.#shop(page, actor));
    else if ( this.state.view === "cart" ) parts.push(this.#cart(page, actor));
    else if ( this.state.view === "receipt" ) parts.push(this.#receipt());
    parts.push(`</main>`);
    parts.push(this.#nav(page));
    if ( this.state.detail ) parts.push(this.#detail(page));
    if ( this.state.busy ) parts.push(`<div class="ms-busy"><div><i class="fa-solid fa-spinner fa-spin"></i><p>${esc(this.state.busy === true ? t("Info.Working") : this.state.busy)}</p></div></div>`);
    return parts.join("");
  }

  #header(actor) {
    const actors = this.actors;
    const select = actors.length > 1
      ? `<select class="ms-actor" aria-label="${esc(t("Character"))}">${actors.map(a =>
        `<option value="${a.id}" ${a.id === actor?.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>`
      : `<span class="ms-actor-name">${esc(actor?.name ?? "")}</span>`;
    const purse = actor ? money(L.purseCopper(actor.system.currency)) : "–";
    const back = mcsActive() ? `<button type="button" class="ms-back" data-action="backToSheet"><i class="fa-solid fa-arrow-left"></i> ${t("BackToSheet")}</button>` : "";
    const page = this.page;
    const badge = page ? this.#badge(page) : "";
    return `<header class="ms-head">${back}
      <div class="ms-head-title">${page ? `<img src="${esc(S.shopImage(page))}" alt="">` : `<i class="fa-solid fa-store"></i>`}
        <span>${esc(page && this.state.view !== "shops" ? page.parent.name : t("Shops"))}</span>${this.state.view !== "shops" ? badge : ""}</div>
      <div class="ms-purse" title="${esc(t("YourMoney"))}"><i class="fa-solid fa-coins"></i> <strong>${esc(purse)}</strong> ${select}</div>
    </header>`;
  }

  #badge(page) {
    const e = S.einstellung(page);
    if ( !e ) return "";
    const o = Server.ORT_LABEL()[e.ort] ?? "";
    const s = Server.STUFE_LABEL()[e.stufe] ?? "";
    return `<span class="ms-badge">${esc(o)} · ${esc(s)}</span>`;
  }

  #nav(page) {
    const n = page ? this.cartCount() : 0;
    const btn = (view, icon, label, extra = "", disabled = false) =>
      `<button type="button" class="${this.state.view === view ? "active" : ""}" data-action="view" data-view="${view}" ${disabled ? "disabled" : ""}><i class="fa-solid ${icon}"></i><span>${label}</span>${extra}</button>`;
    const showList = !mcsActive() || game.user.isGM || S.listShops(game.user, { pushedOnly: true }).length > 1;
    return `<nav class="ms-nav">
      ${showList ? btn("shops", "fa-store", t("Shops")) : ""}
      ${btn("shop", "fa-basket-shopping", t("Shop"), "", !page)}
      ${btn("cart", "fa-cart-shopping", t("CartAndCheckout"), n ? `<b class="ms-count">${n}</b>` : "", !page)}
    </nav>`;
  }

  #shops() {
    const pages = S.listShops(game.user, { pushedOnly: mcsActive() && !game.user.isGM });
    if ( !pages.length ) return `<p class="ms-empty">${t(game.user.isGM ? "Info.NoShopsGM" : "Info.NoShops")}</p>`;
    return `<div class="ms-shops">${pages.map(p => {
      const open = S.isOpen(p);
      const flags = [];
      if ( game.user.isGM ) flags.push(S.isEnabled(p) ? `<span class="ms-tag on">${t("Enabled")}</span>` : `<span class="ms-tag">${t("NotEnabled")}</span>`);
      if ( S.pushedTo(p) ) flags.push(`<span class="ms-tag push">${t("Pushed")}</span>`);
      return `<button type="button" class="ms-shop-card ${open ? "" : "closed"}" data-action="openShop" data-uuid="${p.uuid}">
        <img src="${esc(S.shopImage(p))}" alt="">
        <span class="ms-shop-name">${esc(p.parent.name)}</span>
        <span class="ms-shop-state">${open ? t("Open") : t("Closed")} ${this.#badge(p)}</span>
        <span class="ms-shop-flags">${flags.join("")}</span>
      </button>`;
    }).join("")}</div>`;
  }

  #tabs() {
    const page = this.page;
    const tab = (id, icon, label) => `<button type="button" class="${this.state.tab === id ? "active" : ""}" data-action="tab" data-tab="${id}"><i class="fa-solid ${icon}"></i> ${label}</button>`;
    const sellOk = game.user.isGM || S.selling(page) !== "locked";
    return `<div class="ms-tabs">${tab("buy", "fa-bag-shopping", t("Buy"))}${sellOk ? tab("sell", "fa-hand-holding-dollar", t("Sell")) : ""}${game.user.isGM ? tab("admin", "fa-gear", t("Admin")) : ""}</div>`;
  }

  #shop(page, actor) {
    if ( this.state.tab === "sell" && (game.user.isGM || S.selling(page) !== "locked") ) return this.#tabs() + this.#sell(page, actor);
    if ( this.state.tab === "admin" && game.user.isGM ) return this.#tabs() + this.#admin(page);
    this.state.tab = "buy";
    if ( !S.isOpen(page) && !game.user.isGM ) return this.#tabs() + `<p class="ms-empty">${t("Info.ShopClosed")}</p>`;
    const items = S.shopItems(page);
    let list = game.user.isGM
      ? Object.entries(items).map(([id, it]) => ({ id, ...it })).sort((a, b) => a.name.localeCompare(b.name, "de"))
      : L.visibleItems(items);
    const types = [...new Set(list.map(i => i.type))].sort();
    const q = this.state.search.trim().toLowerCase();
    if ( q ) list = list.filter(i => i.name.toLowerCase().includes(q));
    if ( this.state.type ) list = list.filter(i => i.type === this.state.type);
    if ( this.state.sort === "price" ) list.sort((a, b) => L.itemCost(a) - L.itemCost(b));
    if ( this.state.sort === "priceDesc" ) list.sort((a, b) => L.itemCost(b) - L.itemCost(a));
    const cart = this.getCart();
    const toolbar = `<div class="ms-toolbar">
      <input type="search" class="ms-search" placeholder="${esc(t("Search"))}" value="${esc(this.state.search)}">
      <select class="ms-type"><option value="">${t("AllTypes")}</option>${types.map(ty =>
        `<option value="${ty}" ${ty === this.state.type ? "selected" : ""}>${esc(typeLabel(ty))}</option>`).join("")}</select>
      <select class="ms-sort">${["name", "price", "priceDesc"].map(s =>
        `<option value="${s}" ${s === this.state.sort ? "selected" : ""}>${t(`Sort.${s}`)}</option>`).join("")}</select>
    </div>`;
    const cards = list.map(it => {
      const stock = L.stockOf(it);
      const locked = L.isLocked(it);
      const hidden = L.isHidden(it);
      const soldOut = stock <= 0;
      const inCart = cart.buy[it.id] ?? 0;
      const used = it.flags?.[MOD]?.gebraucht;
      const state = locked ? t("Unavailable") : (soldOut ? t("SoldOut") : (Number.isFinite(stock) ? t("InStock", { n: stock }) : t("Unlimited")));
      const ctrl = (locked || soldOut) ? `<span class="ms-off">${state}</span>` : (inCart
        ? `<div class="ms-stepper"><button type="button" data-action="dec" data-id="${it.id}" aria-label="−"><i class="fa-solid fa-minus"></i></button><input type="number" min="0" class="ms-qty-input" data-kind="buy" data-id="${it.id}" value="${inCart}"><button type="button" data-action="add" data-id="${it.id}" aria-label="+" ${inCart >= stock ? "disabled" : ""}><i class="fa-solid fa-plus"></i></button></div>`
        : `<button type="button" class="ms-add" data-action="add" data-id="${it.id}"><i class="fa-solid fa-cart-plus"></i> ${t("AddToCart")}</button>`);
      return `<article class="ms-item ${locked ? "is-locked" : ""} ${soldOut ? "is-soldout" : ""} ${hidden ? "is-hidden" : ""}">
        <button type="button" class="ms-item-img" data-action="detail" data-id="${it.id}"><img src="${esc(it.img)}" alt=""></button>
        <div class="ms-item-body">
          <button type="button" class="ms-item-name" data-action="detail" data-id="${it.id}">${esc(it.name)}</button>
          <div class="ms-item-meta">${esc(typeLabel(it.type))}${it.system?.rarity ? ` · ${esc(rarityLabel(it.system.rarity))}` : ""}${used ? ` · <em>${t("SecondHand")}</em>` : ""}${hidden ? ` · <em>${t("HiddenForPlayers")}</em>` : ""}</div>
          <div class="ms-item-stock">${state}</div>
        </div>
        <div class="ms-item-buy"><div class="ms-price">${esc(money(L.itemCost(it)))}</div>${ctrl}</div>
      </article>`;
    }).join("");
    return this.#tabs() + toolbar + (cards ? `<div class="ms-items">${cards}</div>` : `<p class="ms-empty">${t("Info.NoItems")}</p>`);
  }

  #sell(page, actor) {
    if ( !actor ) return `<p class="ms-empty">${t("Info.NoCharacter")}</p>`;
    const factor = Number(setting("buybackFactor")) || 0.5;
    const cart = this.getCart();
    const list = actor.items.filter(i => L.SELLABLE_TYPES.includes(i.type))
      .sort((a, b) => a.name.localeCompare(b.name, "de"));
    if ( !list.length ) return `<p class="ms-empty">${t("Info.NothingToSell")}</p>`;
    const rows = list.map(item => {
      const reason = L.unsellableReason(item);
      const have = Math.max(1, Number(item.system.quantity) || 1);
      const inCart = cart.sell[item.id] ?? 0;
      const unit = L.buybackValue(item, 1, factor);
      const gm = game.user.isGM ? `<button type="button" class="ms-icon" data-action="unsellable" data-id="${item.id}" title="${esc(t("ToggleUnsellable"))}"><i class="fa-solid ${item.getFlag(MOD, "unsellable") ? "fa-lock" : "fa-lock-open"}"></i></button>` : "";
      const ctrl = reason ? `<span class="ms-off">${t(`Unsellable.${reason}`)}</span>` : (inCart
        ? `<div class="ms-stepper"><button type="button" data-action="sellDec" data-id="${item.id}"><i class="fa-solid fa-minus"></i></button><input type="number" min="0" max="${have}" class="ms-qty-input" data-kind="sell" data-id="${item.id}" value="${inCart}"><button type="button" data-action="sellAdd" data-id="${item.id}" ${inCart >= have ? "disabled" : ""}><i class="fa-solid fa-plus"></i></button></div>`
        : `<button type="button" class="ms-add" data-action="sellAdd" data-id="${item.id}"><i class="fa-solid fa-hand-holding-dollar"></i> ${t("SellAdd")}</button>`);
      return `<article class="ms-item ${reason ? "is-locked" : ""}">
        <div class="ms-item-img"><img src="${esc(item.img)}" alt=""></div>
        <div class="ms-item-body"><div class="ms-item-name">${esc(item.name)}</div>
          <div class="ms-item-meta">${esc(typeLabel(item.type))} · ${t("YouHave", { n: have })}${item.system.equipped ? ` · ${t("Equipped")}` : ""}</div></div>
        <div class="ms-item-buy"><div class="ms-price">${reason ? "–" : esc(money(unit))}</div>${ctrl}${gm}</div>
      </article>`;
    }).join("");
    return `<p class="ms-hint">${t("Info.SellHint", { pct: Math.round(factor * 100) })}</p><div class="ms-items">${rows}</div>`;
  }

  #cart(page, actor) {
    if ( !actor ) return `<p class="ms-empty">${t("Info.NoCharacter")}</p>`;
    const items = S.shopItems(page);
    const cart = this.getCart();
    const factor = Number(setting("buybackFactor")) || 0.5;
    const purse = L.purseCopper(actor.system.currency);
    const buyRows = Object.entries(cart.buy).filter(([id]) => items[id]).map(([id, n]) => {
      const it = items[id];
      return `<li><img src="${esc(it.img)}" alt=""><span class="ms-line-name">${esc(it.name)}</span>
        <div class="ms-stepper"><button type="button" data-action="dec" data-id="${id}"><i class="fa-solid fa-minus"></i></button><input type="number" min="0" class="ms-qty-input" data-kind="buy" data-id="${id}" value="${n}"><button type="button" data-action="add" data-id="${id}" ${n >= L.stockOf(it) ? "disabled" : ""}><i class="fa-solid fa-plus"></i></button></div>
        <span class="ms-line-sum">${esc(money(L.itemCost(it) * n))}</span>
        <button type="button" class="ms-icon" data-action="remove" data-kind="buy" data-id="${id}" aria-label="${esc(t("Remove"))}"><i class="fa-solid fa-trash"></i></button></li>`;
    });
    let sellTotal = 0;
    const sellRows = Object.entries(cart.sell).map(([id, n]) => {
      const item = actor.items.get(id);
      if ( !item ) return "";
      const v = L.buybackValue(item, n, factor);
      sellTotal += v;
      return `<li><img src="${esc(item.img)}" alt=""><span class="ms-line-name">${esc(item.name)}</span>
        <div class="ms-stepper"><button type="button" data-action="sellDec" data-id="${id}"><i class="fa-solid fa-minus"></i></button><input type="number" min="0" class="ms-qty-input" data-kind="sell" data-id="${id}" value="${n}"><button type="button" data-action="sellAdd" data-id="${id}"><i class="fa-solid fa-plus"></i></button></div>
        <span class="ms-line-sum">+ ${esc(money(v))}</span>
        <button type="button" class="ms-icon" data-action="remove" data-kind="sell" data-id="${id}" aria-label="${esc(t("Remove"))}"><i class="fa-solid fa-trash"></i></button></li>`;
    }).filter(Boolean);
    const buyTotal = L.cartTotal(items, cart.buy);
    const after = purse - buyTotal + sellTotal;
    if ( !buyRows.length && !sellRows.length ) return `<p class="ms-empty">${t("Info.CartEmpty")}</p>`;
    const mode = S.purchasing(page);
    const needsOk = !game.user.isGM && (mode === "confirm" || setting("confirmAlways") || S.selling(page) === "confirm");
    return `<section class="ms-cart">
      ${buyRows.length ? `<h3><i class="fa-solid fa-bag-shopping"></i> ${t("Buy")}</h3><ul class="ms-lines">${buyRows.join("")}</ul>` : ""}
      ${sellRows.length ? `<h3><i class="fa-solid fa-hand-holding-dollar"></i> ${t("Sell")}</h3><ul class="ms-lines">${sellRows.join("")}</ul>` : ""}
      <div class="ms-totals">
        <div><span>${t("YourMoney")}</span><span>${esc(money(purse))}</span></div>
        ${buyRows.length ? `<div><span>${t("Total")}</span><span>− ${esc(money(buyTotal))}</span></div>` : ""}
        ${sellRows.length ? `<div><span>${t("Payout")}</span><span>+ ${esc(money(sellTotal))}</span></div>` : ""}
        <div class="ms-after ${after < 0 ? "neg" : ""}"><span>${t("MoneyAfter")}</span><span>${after < 0 ? "−" : ""}${esc(money(Math.abs(after)))}</span></div>
      </div>
      ${after < 0 ? `<p class="ms-warn">${t("Error.Money")}</p>` : ""}
      ${needsOk ? `<p class="ms-hint">${t("Info.NeedsConfirm")}</p>` : ""}
      <button type="button" class="ms-checkout" data-action="checkout" ${after < 0 ? "disabled" : ""}><i class="fa-solid fa-cash-register"></i> ${t(buyRows.length ? "Pay" : "SellNow")}</button>
    </section>`;
  }

  #receipt() {
    const r = this.state.receipt;
    if ( !r ) return `<p class="ms-empty">${t("Info.CartEmpty")}</p>`;
    const block = (title, rows, sign) => rows?.length ? `<h3>${title}</h3><ul class="ms-lines">${rows.map(x =>
      `<li><img src="${esc(x.img)}" alt=""><span class="ms-line-name">${x.n} × ${esc(x.name)}</span><span class="ms-line-sum">${sign} ${esc(money(x.copper))}</span></li>`).join("")}</ul>` : "";
    return `<section class="ms-receipt"><div class="ms-receipt-head"><i class="fa-solid fa-circle-check"></i> ${t("Receipt.Title")}</div>
      ${block(t("Receipt.Bought"), r.bought, "−")}${block(t("Receipt.Sold"), r.sold, "+")}
      <div class="ms-totals"><div class="ms-after"><span>${t("MoneyNow")}</span><span>${esc(money(r.purse))}</span></div></div>
      <button type="button" class="ms-checkout" data-action="view" data-view="shop"><i class="fa-solid fa-store"></i> ${t("ContinueShopping")}</button></section>`;
  }

  #detail(page) {
    const d = this.state.detail;
    const it = S.shopItems(page)[d.id];
    if ( !it ) return "";
    return `<div class="ms-modal" data-action="closeDetail"><div class="ms-modal-box" role="dialog">
      <button type="button" class="ms-modal-close" data-action="closeDetail" aria-label="${esc(t("Close"))}"><i class="fa-solid fa-xmark"></i></button>
      <div class="ms-detail-head"><img src="${esc(it.img)}" alt=""><div><h2>${esc(it.name)}</h2>
        <div class="ms-item-meta">${esc(typeLabel(it.type))}${it.system?.rarity ? ` · ${esc(rarityLabel(it.system.rarity))}` : ""}</div>
        <div class="ms-price">${esc(money(L.itemCost(it)))}</div></div></div>
      <div class="ms-detail-text">${d.html}</div></div></div>`;
  }

  #admin(page) {
    const journal = page.parent;
    const e = S.einstellung(page) ?? {};
    const r = page.getFlag(MOD, "restock") ?? {};
    const pushed = S.pushedTo(page);
    const users = game.users.filter(u => !u.isGM);
    const opt = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
    const log = (page.getFlag(MOD, "log") ?? []).slice(0, 25);
    const by = r.byRarity ?? {};
    return `<div class="ms-admin">
      <fieldset><legend>${t("AdminSec.Release")}</legend>
        <label class="ms-check"><input type="checkbox" data-action="adminEnable" ${S.isEnabled(page) ? "checked" : ""}> ${t("AdminSec.EnableText")}</label>
        <p class="ms-hint">${t("AdminSec.EnableHint")}</p></fieldset>
      <fieldset><legend>${t("AdminSec.Push")}</legend>
        <div class="ms-users">${users.map(u => `<label class="ms-check"><input type="checkbox" class="ms-push-user" value="${u.id}" ${!pushed || !pushed.users || pushed.users.includes(u.id) ? "checked" : ""}> ${esc(u.name)}${u.active ? "" : ` <em>(${t("Offline")})</em>`}</label>`).join("")}</div>
        <div class="ms-row"><button type="button" data-action="adminOpen"><i class="fa-solid fa-door-open"></i> ${t("AdminSec.OpenAll")}</button>
        <button type="button" data-action="adminClose" ${pushed ? "" : "disabled"}><i class="fa-solid fa-door-closed"></i> ${t("AdminSec.CloseAll")}</button></div>
        <p class="ms-hint">${pushed ? t("AdminSec.IsPushed") : t("AdminSec.PushHint")}</p></fieldset>
      <fieldset><legend>${t("AdminSec.Configure")}</legend>
        <div class="ms-grid">
          <label>${t("Ort.label")}<select name="ort">${opt(Server.ORT_LABEL(), e.ort ?? "alle")}</select></label>
          <label>${t("Stufe.label")}<select name="stufe">${opt(Server.STUFE_LABEL(), e.stufe ?? "normal")}</select></label>
          <label>${t("Fehlend.label")}<select name="fehlend">${opt({ verstecken: t("Fehlend.verstecken"), sperren: t("Fehlend.sperren") }, e.fehlend ?? "verstecken")}</select></label>
          <label>${t("StockFormula")}<input type="text" name="vorrat" value="${esc(e.formel ?? (e.vorrat ? "1d4" : ""))}" placeholder="${esc(t("UnlimitedPlaceholder"))}"></label>
        </div>
        <button type="button" data-action="adminConfigure"><i class="fa-solid fa-sliders"></i> ${t("AdminSec.Apply")}</button></fieldset>
      <fieldset><legend>${t("AdminSec.Restock")}</legend>
        <div class="ms-grid">
          <label>${t("StockFormula")}<input type="text" name="restockFormula" value="${esc(r.formula ?? "1d4")}"></label>
          <label class="ms-check"><input type="checkbox" name="removeUsed" ${r.removeUsed === false ? "" : "checked"}> ${t("AdminSec.RemoveUsed")}</label>
          <label class="ms-check"><input type="checkbox" name="useRarity" ${r.byRarity ? "checked" : ""}> ${t("AdminSec.ByRarity")}</label>
        </div>
        <div class="ms-grid ms-rarity">${RARITIES.map(k => `<label>${esc(rarityLabel(k) || k)}<input type="text" name="rar-${k}" value="${esc(by[k] ?? { common: "1d6", uncommon: "1d3", rare: "1d2-1", veryRare: "0", legendary: "0", artifact: "0" }[k])}"></label>`).join("")}</div>
        <button type="button" data-action="adminRestock"><i class="fa-solid fa-dice"></i> ${t("AdminSec.RestockNow")}</button></fieldset>
      <fieldset><legend>${t("AdminSec.Log")}</legend>${log.length ? `<ul class="ms-log">${log.map(l =>
        `<li><span>${new Date(l.zeit).toLocaleString()}</span> <strong>${esc(l.actor)}</strong> (${esc(l.user)}) ${t(l.art === "buy" ? "Log.bought" : "Log.sold")}: ${l.waren.map(w => `${w.n}× ${esc(w.name)}`).join(", ")} – ${esc(money(l.copper))}</li>`).join("")}</ul>` : `<p class="ms-hint">${t("AdminSec.NoLog")}</p>`}
        <p class="ms-hint">${t("AdminSec.Journal", { name: esc(journal.name) })}</p></fieldset>
    </div>`;
  }

  // ---------------------------------------------------------------- actions

  static #onView(event, target) {
    this.state.view = target.dataset.view;
    this.state.error = null;
    if ( this.state.view === "shops" && mcsActive() && !game.user.isGM ) {
      const pushed = S.listShops(game.user, { pushedOnly: true });
      if ( pushed.length === 1 ) { this.state.view = "shop"; this.state.pageUuid = pushed[0].uuid; }
    }
    this.render();
  }

  static #onOpenShop(event, target) {
    this.state.pageUuid = target.dataset.uuid;
    this.state.view = "shop";
    this.state.tab = "buy";
    this.state.search = "";
    this.state.type = "";
    this.clampToShop();
    this.render();
  }

  static #onTab(event, target) {
    this.state.tab = target.dataset.tab;
    this.render();
  }

  static #onAdd(event, target) {
    const id = target.dataset.id;
    const it = S.shopItems(this.page)[id];
    if ( !it || !L.buyable(it) ) return;
    const cart = this.getCart();
    cart.buy[id] = Math.min((cart.buy[id] ?? 0) + 1, L.stockOf(it));
    this.setCart(cart);
    this.render();
  }

  static #onDec(event, target) {
    const id = target.dataset.id;
    const cart = this.getCart();
    cart.buy[id] = (cart.buy[id] ?? 0) - 1;
    if ( cart.buy[id] <= 0 ) delete cart.buy[id];
    this.setCart(cart);
    this.render();
  }

  static #onRemove(event, target) {
    const cart = this.getCart();
    delete cart[target.dataset.kind][target.dataset.id];
    this.setCart(cart);
    this.render();
  }

  static #onSellAdd(event, target) {
    const item = this.actor?.items.get(target.dataset.id);
    if ( !item || L.unsellableReason(item) ) return;
    const have = Math.max(1, Number(item.system.quantity) || 1);
    const cart = this.getCart();
    cart.sell[item.id] = Math.min((cart.sell[item.id] ?? 0) + 1, have);
    this.setCart(cart);
    this.render();
  }

  static #onSellDec(event, target) {
    const id = target.dataset.id;
    const cart = this.getCart();
    cart.sell[id] = (cart.sell[id] ?? 0) - 1;
    if ( cart.sell[id] <= 0 ) delete cart.sell[id];
    this.setCart(cart);
    this.render();
  }

  static async #onDetail(event, target) {
    const it = S.shopItems(this.page)[target.dataset.id];
    if ( !it ) return;
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const html = await TextEditor.enrichHTML(it.system?.description?.value ?? "", { secrets: false });
    this.state.detail = { id: target.dataset.id, html: html || `<p>${t("Info.NoDescription")}</p>` };
    this.render();
  }

  static #onCloseDetail(event, target) {
    if ( target.classList.contains("ms-modal") && event.target !== target ) return;
    this.state.detail = null;
    this.render();
  }

  static #onDismiss() {
    this.state.error = null;
    this.state.notice = null;
    this.render();
  }

  static #onBackToSheet() {
    this.close();
  }

  static async #onUnsellable(event, target) {
    const item = this.actor?.items.get(target.dataset.id);
    if ( !item || !game.user.isGM ) return;
    await Server.setUnsellable(item, !item.getFlag(MOD, "unsellable"));
    this.render();
  }

  static async #onCheckout() {
    const page = this.page;
    const actor = this.actor;
    if ( !page || !actor || this.state.busy ) return;
    const cart = this.getCart();
    const bought = [], sold = [];
    this.state.error = null;
    const needsOk = !game.user.isGM && (S.purchasing(page) === "confirm" || setting("confirmAlways"));
    this.state.busy = needsOk ? t("Info.Waiting") : true;
    await this.render();
    try {
      if ( Object.keys(cart.sell).length ) {
        const r = await Server.request("sell", { pageUuid: page.uuid, actorUuid: actor.uuid, lines: cart.sell });
        if ( !r.ok ) throw new Error(r.error);
        sold.push(...r.receipt);
        cart.sell = {};
        this.setCart(cart);
      }
      if ( Object.keys(cart.buy).length ) {
        const r = await Server.request("buy", { pageUuid: page.uuid, actorUuid: actor.uuid, lines: cart.buy });
        if ( !r.ok ) throw new Error(r.error);
        bought.push(...r.receipt);
        cart.buy = {};
        this.setCart(cart);
      }
      this.state.receipt = { bought, sold, purse: L.purseCopper(actor.system.currency) };
      this.state.view = "receipt";
    } catch(err) {
      this.state.error = err.message;
      if ( sold.length ) this.state.notice = t("Info.SoldButNotBought");
    } finally {
      this.state.busy = false;
      this.render();
    }
  }

  // ---------------------------------------------------------------- GM actions

  static async #onAdminEnable(event, target) {
    await Server.setEnabled(this.page.parent, target.checked);
    this.render();
  }

  static async #onAdminOpen() {
    const users = [...this.element.querySelectorAll(".ms-push-user:checked")].map(i => i.value);
    const all = game.users.filter(u => !u.isGM).length;
    await Server.openForAll(this.page, users.length === all ? null : users);
    ui.notifications.info(t("Info.Pushed", { shop: this.page.parent.name }));
    this.render();
  }

  static async #onAdminClose() {
    await Server.closeForAll(this.page);
    this.render();
  }

  static async #onAdminConfigure() {
    const el = this.element;
    const v = n => el.querySelector(`.ms-admin [name="${n}"]`)?.value;
    const r = await Server.configure(this.page, { ort: v("ort"), stufe: v("stufe"), fehlend: v("fehlend"), vorrat: v("vorrat") });
    ui.notifications.info(t("Info.Configured", r));
    this.render();
  }

  static async #onAdminRestock() {
    const el = this.element;
    const v = n => el.querySelector(`.ms-admin [name="${n}"]`);
    const formula = v("restockFormula")?.value?.trim() || "1d4";
    const removeUsed = !!v("removeUsed")?.checked;
    const byRarity = v("useRarity")?.checked
      ? Object.fromEntries(RARITIES.map(k => [k, v(`rar-${k}`)?.value?.trim() || formula])) : null;
    for ( const f of [formula, ...Object.values(byRarity ?? {})] ) {
      if ( !Roll.validate(f) ) return ui.notifications.error(t("Error.Formula", { f }));
    }
    const items = S.shopItems(this.page);
    const rolled = Object.values(items).filter(i => !L.isHidden(i) && !L.isLocked(i) && !i.flags?.[MOD]?.gebraucht).length;
    const used = Object.values(items).filter(i => i.flags?.[MOD]?.gebraucht).length;
    const ok = await DialogV2.confirm({
      window: { title: t("AdminSec.Restock") },
      content: `<p>${t("Restock.Preview", { rolled, formula: esc(byRarity ? t("AdminSec.ByRarity") : formula) })}</p>${removeUsed && used ? `<p>${t("Restock.PreviewUsed", { n: used })}</p>` : ""}`,
      rejectClose: false,
    });
    if ( !ok ) return;
    const res = await Server.restock(this.page, { formula, byRarity, removeUsed });
    ui.notifications.info(t("Restock.Done", res));
    this.render();
  }
}
