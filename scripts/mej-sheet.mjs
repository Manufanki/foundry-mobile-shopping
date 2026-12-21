/**
 * GM controls inside the shop sheet of Monk's Enhanced Journal:
 * - a bar under the tabs with "open for everyone" / "close for everyone" and a preview,
 * - a section "Mobile Shopping" in the tab "Shop Details" with all settings.
 * The inputs have no name, so Monk's form never submits them; each change is saved right away.
 */
import { MOD, t, esc, coinLabels } from "./constants.mjs";
import * as L from "./logic.mjs";
import * as S from "./source-mej.mjs";
import * as Server from "./server.mjs";

export const RARITIES = ["common", "uncommon", "rare", "veryRare", "legendary", "artifact"];
const RARITY_DEFAULT = { common: "1d6", uncommon: "1d3", rare: "1d2-1", veryRare: "0", legendary: "0", artifact: "0" };

function rarityLabel(r) {
  const v = CONFIG.DND5E?.itemRarity?.[r];
  return v ? game.i18n.localize(typeof v === "string" ? v : v.label) : r;
}

function options(map, cur) {
  return Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
}

function group(label, input, hint = "") {
  return `<div class="form-group"><label style="background: none; border: none;">${label}</label>${input}</div>${hint ? `<p class="ms-hint">${hint}</p>` : ""}`;
}

export function injectShopSheet(app, element) {
  if ( !game.user.isGM ) return;
  const page = app.document;
  if ( !S.isShopPage(page) || page.pack ) return;
  const root = element instanceof HTMLElement ? element : element?.[0];
  if ( !root ) return;
  root.querySelectorAll(".ms-mej").forEach(e => e.remove());

  // ---- bar under the tabs: visible on every tab
  const nav = root.querySelector(".shop-container > nav.tabs, .shop-container nav.tabs, nav.tabs");
  if ( nav ) {
    const bar = document.createElement("div");
    bar.className = "ms-mej ms-mej-bar";
    bar.innerHTML = `
      <button type="button" class="ms-mej-push" data-ms="open">
        <i class="fa-solid fa-door-open"></i> ${t("AdminSec.OpenAll")}</button>
      <span class="ms-mej-one">
        <select data-ms="player" aria-label="${esc(t("AdminSec.Player"))}">${playerOptions()}</select>
        <button type="button" data-ms="openOne"><i class="fa-solid fa-user"></i> ${t("AdminSec.OpenOne")}</button>
      </span>
      <button type="button" data-ms="preview"><i class="fa-solid fa-cart-shopping"></i> ${t("Preview")}</button>`;
    nav.after(bar);
  }

  // ---- settings in "Shop Details"
  const tab = root.querySelector('.tab[data-tab="shop-details"] .tab-inner') ?? root.querySelector('.tab[data-tab="shop-details"]');
  if ( tab ) {
    const e = S.einstellung(page) ?? {};
    const r = page.getFlag(MOD, "restock") ?? {};
    const by = r.byRarity ?? {};
    const log = (page.getFlag(MOD, "log") ?? []).slice(0, 25);
    const sec = document.createElement("div");
    sec.className = "ms-mej ms-mej-details flexcol details-section no-border";
    sec.innerHTML = `
      <h3 class="ms-mej-title"><i class="fa-solid fa-store"></i> Mobile Shopping</h3>
      ${group(t("AdminSec.EnableText"), `<input type="checkbox" data-ms="enabled" ${S.isEnabled(page) ? "checked" : ""}>`, t("AdminSec.EnableHint"))}
      ${group(t("Ort.label"), `<select data-ms="ort">${options(Server.ORT_LABEL(), e.ort ?? "alle")}</select>`)}
      ${group(t("Stufe.label"), `<select data-ms="stufe">${options(Server.STUFE_LABEL(), e.stufe ?? "normal")}</select>`)}
      ${group(t("Cash.label"), `<input type="number" min="0" step="1" data-ms="kasse" value="${Math.floor(S.cash(page) / 100)}">`,
        t("Cash.hint", { std: L.defaultCash(e.ort, e.stufe) / 100 }))}
      ${group(t("Fehlend.label"), `<select data-ms="fehlend">${options({ verstecken: t("Fehlend.verstecken"), sperren: t("Fehlend.sperren") }, e.fehlend ?? "verstecken")}</select>`)}
      ${group(t("StockFormula"), `<input type="text" data-ms="formula" value="${esc(r.formula ?? e.formel ?? "1d4")}" placeholder="${esc(t("UnlimitedPlaceholder"))}">`)}
      ${group(t("AdminSec.ByRarity"), `<input type="checkbox" data-ms="useRarity" ${r.byRarity ? "checked" : ""}>`)}
      <div class="ms-mej-rarity" ${r.byRarity ? "" : "hidden"}>${RARITIES.map(k =>
        group(esc(rarityLabel(k)), `<input type="text" data-ms="rar" data-rarity="${k}" value="${esc(by[k] ?? RARITY_DEFAULT[k])}">`)).join("")}</div>
      ${group(t("AdminSec.RemoveUsed"), `<input type="checkbox" data-ms="removeUsed" ${r.removeUsed === false ? "" : "checked"}>`)}
      <div class="ms-mej-row"><button type="button" data-ms="restock"><i class="fa-solid fa-dice"></i> ${t("AdminSec.RestockNow")}</button></div>
      <details class="ms-mej-log"><summary>${t("AdminSec.Log")} (${log.length})</summary>${log.length ? `<ul>${log.map(l =>
        `<li><span>${new Date(l.zeit).toLocaleString()}</span> <strong>${esc(l.actor)}</strong> (${esc(l.user)}) ${t(l.art === "buy" ? "Log.bought" : "Log.sold")}: ${l.waren.map(w => `${w.n}× ${esc(w.name)}`).join(", ")} – ${esc(L.formatCopper(l.copper, coinLabels()))}</li>`).join("")}</ul>` : `<p class="ms-hint">${t("AdminSec.NoLog")}</p>`}</details>`;
    tab.append(sec);
    tab.style.overflowY = "auto";
  }

  // ---- events: keep them away from Monk's form (no submit, no re-render while typing)
  for ( const el of root.querySelectorAll(".ms-mej") ) {
    for ( const type of ["change", "input", "submit"] ) el.addEventListener(type, ev => ev.stopPropagation());
    el.addEventListener("keydown", ev => { if ( ev.key === "Enter" ) { ev.preventDefault(); ev.stopPropagation(); } });
    el.addEventListener("click", ev => onClick(ev, page, root));
    el.addEventListener("change", ev => onChange(ev, page, root));
  }
}

/** Players (no GMs) for the dropdown, online ones first; offline ones are marked. */
function playerOptions() {
  const players = game.users.filter(u => !u.isGM)
    .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, "de"));
  if ( !players.length ) return `<option value="">${esc(t("AdminSec.NoPlayers"))}</option>`;
  return players.map(u => {
    const who = u.character ? `${u.name} (${u.character.name})` : u.name;
    return `<option value="${u.id}">${esc(who)}${u.active ? "" : ` – ${esc(t("AdminSec.Offline"))}`}</option>`;
  }).join("");
}

function value(root, key) {
  return root.querySelector(`.ms-mej [data-ms="${key}"]`);
}

function restockOptions(root) {
  const formula = value(root, "formula")?.value?.trim() ?? "";
  const byRarity = value(root, "useRarity")?.checked
    ? Object.fromEntries([...root.querySelectorAll('.ms-mej [data-ms="rar"]')].map(i => [i.dataset.rarity, i.value.trim() || formula || "0"]))
    : null;
  return { formula, byRarity, removeUsed: !!value(root, "removeUsed")?.checked };
}

async function onChange(ev, page, root) {
  const key = ev.target?.dataset?.ms;
  if ( !key ) return;
  if ( key === "enabled" ) return Server.setEnabled(page.parent, ev.target.checked);
  if ( ["ort", "stufe", "fehlend"].includes(key) ) {
    const r = await Server.configure(page, {
      ort: value(root, "ort").value, stufe: value(root, "stufe").value, fehlend: value(root, "fehlend").value, vorrat: "keep",
    });
    return ui.notifications.info(t("Info.Configured", r));
  }
  if ( key === "kasse" ) return page.setFlag(MOD, "kasse", Math.max(0, Math.round((Number(ev.target.value) || 0) * 100)));
  if ( key === "useRarity" ) root.querySelector(".ms-mej-rarity")?.toggleAttribute("hidden", !ev.target.checked);
  if ( ["formula", "useRarity", "rar", "removeUsed"].includes(key) ) {
    await page.setFlag(MOD, "restock", restockOptions(root));
  }
}

async function onClick(ev, page, root) {
  const btn = ev.target.closest("button[data-ms]");
  if ( !btn ) return;
  ev.preventDefault();
  ev.stopPropagation();
  switch ( btn.dataset.ms ) {
    case "open": return Server.openForAll(page);
    case "openOne": {
      const id = value(root, "player")?.value;
      const user = game.users.get(id);
      if ( !user ) return ui.notifications.warn(t("AdminSec.NoPlayers"));
      if ( !user.active ) ui.notifications.warn(t("AdminSec.PlayerOffline", { name: user.name }));
      await Server.openForAll(page, [id]);
      return ui.notifications.info(t("AdminSec.OpenedFor", { name: user.name }));
    }
    case "close": return Server.closeForAll(page);
    case "preview": return game.modules.get(MOD).api.open(page.uuid);
    case "restock": return restockDialog(page, restockOptions(root));
  }
}

async function restockDialog(page, { formula, byRarity, removeUsed }) {
  for ( const f of [formula, ...Object.values(byRarity ?? {})] ) {
    if ( f && !Roll.validate(f) ) return ui.notifications.error(t("Error.Formula", { f }));
  }
  const items = S.shopItems(page);
  const rolled = Object.values(items).filter(i => !L.isHidden(i) && !L.isLocked(i) && !i.flags?.[MOD]?.gebraucht).length;
  const used = Object.values(items).filter(i => i.flags?.[MOD]?.gebraucht).length;
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: t("AdminSec.Restock") },
    content: `<p>${formula || byRarity ? t("Restock.Preview", { rolled, formula: esc(byRarity ? t("AdminSec.ByRarity") : formula) }) : t("Restock.PreviewUnlimited")}</p>`
      + (removeUsed && used ? `<p>${t("Restock.PreviewUsed", { n: used })}</p>` : ""),
    rejectClose: false,
  });
  if ( !ok ) return;
  if ( !formula && !byRarity ) {
    // empty formula: unlimited stock, keep location and price level
    const e = S.einstellung(page) ?? {};
    await Server.configure(page, { ort: e.ort ?? "alle", stufe: e.stufe ?? "normal", fehlend: e.fehlend ?? "verstecken", vorrat: "" });
    if ( removeUsed ) await Server.restock(page, { formula: "0", byRarity: null, removeUsed: true, onlyUsed: true });
    return;
  }
  const res = await Server.restock(page, { formula: formula || "0", byRarity, removeUsed });
  ui.notifications.info(t("Restock.Done", res));
}
