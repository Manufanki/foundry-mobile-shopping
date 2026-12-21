/**
 * The shop window: one ApplicationV2 for PC (window) and phones (full screen), same logic and markup.
 * Players reach it by clicking a shop's map note or when the GM opens the shop for everyone.
 */
import { MOD, t, esc, setting, coinLabels } from "./constants.mjs";
import * as L from "./logic.mjs";
import * as S from "./source-mej.mjs";
import * as Server from "./server.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

function money(copper) {
  return L.formatCopper(copper, coinLabels());
}

function typeLabel(type) {
  if ( type === "service" ) return t("Service");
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
      msTab: ShopApp.#onTab,
      add: ShopApp.#onAdd,
      dec: ShopApp.#onDec,
      remove: ShopApp.#onRemove,
      detail: ShopApp.#onDetail,
      closeDetail: ShopApp.#onCloseDetail,
      sellAdd: ShopApp.#onSellAdd,
      sellDec: ShopApp.#onSellDec,
      checkout: ShopApp.#onCheckout,
      dismiss: ShopApp.#onDismiss,
      unsellable: ShopApp.#onUnsellable,
    },
  };

  state = {
    view: "shop",      // shop | cart | receipt
    tab: "buy",        // buy | sell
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

  /** Open a shop (page uuid). */
  static async open(pageUuid) {
    if ( !pageUuid ) return null;
    const app = ShopApp.#instance ??= new ShopApp();
    if ( app.state.pageUuid !== pageUuid ) {
      app.state.tab = "buy";
      app.state.search = "";
      app.state.type = "";
    }
    app.state.pageUuid = pageUuid;
    if ( app.state.view === "receipt" || !app.rendered ) app.state.view = "shop";
    app.state.detail = null;
    app.state.error = null;
    app.clampToShop();
    await app.render({ force: true });
    app.bringToFront?.();
    return app;
  }

  /** The GM closed the shop for everyone: players' windows close. */
  static closeShop(pageUuid) {
    const app = ShopApp.#instance;
    if ( !app?.rendered || game.user.isGM ) return;
    if ( !pageUuid || app.state.pageUuid === pageUuid ) app.close();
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
    return window.innerWidth <= (Number(setting("mobileWidth")) || 800);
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
    const actor = this.actor;
    const parts = [];
    parts.push(this.#header(actor));
    if ( this.state.error ) parts.push(`<div class="ms-msg ms-error"><span>${esc(this.state.error)}</span><button type="button" data-action="dismiss" aria-label="OK"><i class="fa-solid fa-xmark"></i></button></div>`);
    if ( this.state.notice ) parts.push(`<div class="ms-msg ms-notice"><span>${esc(this.state.notice)}</span><button type="button" data-action="dismiss" aria-label="OK"><i class="fa-solid fa-xmark"></i></button></div>`);
    parts.push(`<main class="ms-main">`);
    if ( !actor && !game.user.isGM ) parts.push(`<p class="ms-empty">${t("Info.NoCharacter")}</p>`);
    else if ( !page ) parts.push(`<p class="ms-empty">${t("Error.NoShop")}</p>`);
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
    const page = this.page;
    const badge = page ? this.#badge(page) : "";
    return `<header class="ms-head">
      <div class="ms-head-title">${page ? `<img src="${esc(S.shopImage(page))}" alt="">` : `<i class="fa-solid fa-store"></i>`}
        <span>${esc(page ? page.parent.name : t("Title"))}</span>${badge}</div>
      <div class="ms-purse" title="${esc(t("YourMoney"))}"><i class="fa-solid fa-coins"></i> <strong>${esc(purse)}</strong> ${select}</div>
      <button type="button" class="ms-close" data-action="close" aria-label="${esc(t("Close"))}"><i class="fa-solid fa-xmark"></i></button>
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
    return `<nav class="ms-nav">
      ${btn("shop", "fa-basket-shopping", t("Shop"), "", !page)}
      ${btn("cart", "fa-cart-shopping", t("CartAndCheckout"), n ? `<b class="ms-count">${n}</b>` : "", !page)}
    </nav>`;
  }

  #tabs() {
    const page = this.page;
    const tab = (id, icon, label) => `<button type="button" class="${this.state.tab === id ? "active" : ""}" data-action="msTab" data-ms-tab="${id}"><i class="fa-solid ${icon}"></i> ${label}</button>`;
    const sellOk = game.user.isGM || S.selling(page) !== "locked";
    return `<div class="ms-tabs">${tab("buy", "fa-bag-shopping", t("Buy"))}${sellOk ? tab("sell", "fa-hand-holding-dollar", t("Sell")) : ""}</div>`;
  }

  #shop(page, actor) {
    if ( this.state.tab === "sell" && (game.user.isGM || S.selling(page) !== "locked") ) return this.#tabs() + this.#sell(page, actor);
    this.state.tab = "buy";
    if ( !S.isOpen(page) && !game.user.isGM ) return this.#tabs() + `<p class="ms-empty">${t("Info.ShopClosed")}</p>`;
    const items = S.shopItems(page);
    let list = game.user.isGM
      ? Object.entries(items).map(([id, it]) => ({ id, ...it })).sort((a, b) => a.name.localeCompare(b.name, "de"))
      : L.visibleItems(items);
    const kind = i => L.isService(i) ? "service" : i.type;
    const types = [...new Set(list.map(kind))].sort();
    const q = this.state.search.trim().toLowerCase();
    if ( q ) list = list.filter(i => i.name.toLowerCase().includes(q));
    if ( this.state.type ) list = list.filter(i => kind(i) === this.state.type);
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
      const service = L.isService(it);
      const state = locked ? t("Unavailable") : (soldOut ? t("SoldOut") : (Number.isFinite(stock) ? t("InStock", { n: stock }) : t("Unlimited")));
      const ctrl = (locked || soldOut) ? `<span class="ms-off">${state}</span>` : (inCart
        ? `<div class="ms-stepper"><button type="button" data-action="dec" data-id="${it.id}" aria-label="−"><i class="fa-solid fa-minus"></i></button><input type="number" min="0" class="ms-qty-input" data-kind="buy" data-id="${it.id}" value="${inCart}"><button type="button" data-action="add" data-id="${it.id}" aria-label="+" ${inCart >= stock ? "disabled" : ""}><i class="fa-solid fa-plus"></i></button></div>`
        : `<button type="button" class="ms-add" data-action="add" data-id="${it.id}"><i class="fa-solid fa-cart-plus"></i> ${t("AddToCart")}</button>`);
      return `<article class="ms-item ${locked ? "is-locked" : ""} ${soldOut ? "is-soldout" : ""} ${hidden ? "is-hidden" : ""}">
        <button type="button" class="ms-item-img" data-action="detail" data-id="${it.id}"><img src="${esc(it.img)}" alt=""></button>
        <div class="ms-item-body">
          <button type="button" class="ms-item-name" data-action="detail" data-id="${it.id}">${esc(it.name)}</button>
          <div class="ms-item-meta">${esc(typeLabel(kind(it)))}${!service && it.system?.rarity ? ` · ${esc(rarityLabel(it.system.rarity))}` : ""}${used ? ` · <em>${t("SecondHand")}</em>` : ""}${hidden ? ` · <em>${t("HiddenForPlayers")}</em>` : ""}</div>
          ${service && !locked ? "" : `<div class="ms-item-stock">${state}</div>`}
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
    return `<p class="ms-hint">${t("Info.SellHint", { pct: Math.round(factor * 100) })} ${t("Info.Cash", { cash: esc(money(S.cash(page))) })}</p><div class="ms-items">${rows}</div>`;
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
      ${sellTotal > S.cash(page) ? `<p class="ms-warn">${t("Error.Cash", { cash: esc(money(S.cash(page))) })}</p>` : ""}
      ${needsOk ? `<p class="ms-hint">${t("Info.NeedsConfirm")}</p>` : ""}
      <button type="button" class="ms-checkout" data-action="checkout" ${after < 0 || sellTotal > S.cash(page) ? "disabled" : ""}><i class="fa-solid fa-cash-register"></i> ${t(buyRows.length ? "Pay" : "SellNow")}</button>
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

  // ---------------------------------------------------------------- actions

  static #onView(event, target) {
    this.state.view = target.dataset.view;
    this.state.error = null;
    this.render();
  }

  static #onTab(event, target) {
    this.state.tab = target.dataset.msTab;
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
    // The item's own sheet (dnd5e popup), as a temporary read-only copy of the shop item.
    try {
      const data = L.itemForActor(it, 1);
      data._id = foundry.utils.randomID();
      data.ownership = { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER };
      const cp = L.itemCost(it);
      data.system.price = cp % 100 === 0 ? { value: cp / 100, denomination: "gp" }
        : cp % 10 === 0 ? { value: cp / 10, denomination: "sp" } : { value: cp, denomination: "cp" };
      const item = new Item.implementation(data);
      await item.sheet.render({ force: true, editable: false, mode: 1 });
      // On phones the shop covers the screen: keep the item sheet above it (also after taps that bring windows to front).
      if ( this.isMobileView() ) item.sheet.element?.classList.add("ms-over", "ms-over-full");
      return;
    } catch(err) {
      console.warn("mobile-shopping | item sheet failed, using the description popup", err);
    }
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
}
