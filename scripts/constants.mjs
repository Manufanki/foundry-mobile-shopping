export const MOD = "mobile-shopping";
export const MEJ = "monks-enhanced-journal";
export const AIM = "abenteuer-in-mittelerde";
export const SOCKET = `module.${MOD}`;
export const LIMITED = 1;

export function t(key, data) {
  const k = `MOBILESHOPPING.${key}`;
  return data ? game.i18n.format(k, data) : game.i18n.localize(k);
}

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);
}

export function setting(key) {
  return game.settings.get(MOD, key);
}

/** Mobile Character Sheet is showing (sheet-only mode). */
export function mcsActive() {
  return document.body.classList.contains("mcs-active");
}

export function coinLabels() {
  return { gp: t("Coin.gp"), sp: t("Coin.sp"), cp: t("Coin.cp") };
}
