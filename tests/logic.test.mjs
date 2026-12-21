import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../scripts/logic.mjs";

test("parsePrice", () => {
  assert.deepEqual(L.parsePrice("45 gp"), { value: 45, currency: "gp", copper: 4500 });
  assert.equal(L.parsePrice("1.500 GM").copper, 150000);
  assert.equal(L.parsePrice("0.5 gp").copper, 50);
  assert.equal(L.parsePrice("3 SM").copper, 30);
  assert.equal(L.parsePrice("").copper, 0);
});

test("priceString and formatCopper", () => {
  assert.equal(L.priceString(4500), "45 gp");
  assert.equal(L.priceString(50), "5 sp");
  assert.equal(L.priceString(7), "7 cp");
  assert.equal(L.formatCopper(153), "1 GM 5 SM 3 KM");
  assert.equal(L.formatCopper(0), "0 GM");
});

test("pay uses small coins and gives change", () => {
  assert.deepEqual(L.pay({ gp: 10, sp: 5 }, 150), { pp: 0, gp: 9, ep: 0, sp: 0, cp: 0 });
  assert.deepEqual(L.pay({ pp: 1 }, 150), { pp: 0, gp: 8, ep: 0, sp: 5, cp: 0 });
  assert.equal(L.pay({ gp: 1 }, 101), null);
  const r = L.pay({ gp: 3, cp: 2 }, 205);
  assert.equal(L.purseCopper(r), 302 - 205);
  for ( const k of Object.keys(r) ) assert.ok(r[k] >= 0);
});

test("credit", () => {
  assert.deepEqual(L.credit({ gp: 1 }, 253), { pp: 0, gp: 3, ep: 0, sp: 5, cp: 3 });
});

test("visibility, stock, cart", () => {
  const items = {
    a: { name: "A", flags: { "monks-enhanced-journal": { cost: "2 gp", quantity: "" } } },
    b: { name: "B", hidden: true, flags: { "monks-enhanced-journal": { cost: "1 gp" } } },
    c: { name: "C", hide: true, flags: { "monks-enhanced-journal": { cost: "1 gp" } } },
    d: { name: "D", lock: true, flags: { "monks-enhanced-journal": { cost: "1 gp" } } },
    e: { name: "E", flags: { "monks-enhanced-journal": { cost: "5 sp", quantity: 2 } } },
  };
  assert.deepEqual(L.visibleItems(items).map(i => i.id), ["a", "d", "e"]);
  assert.equal(L.stockOf(items.a), Infinity);
  assert.equal(L.stockOf(items.e), 2);
  assert.equal(L.cartTotal(items, { a: 2, e: 1 }), 450);
  const c = L.clampCart(items, { a: 3, b: 1, d: 1, e: 5 });
  assert.deepEqual(c.lines, { a: 3, e: 2 });
  assert.equal(c.changed, true);
});

test("buyback is half the value, catalog price wins", () => {
  const sword = { type: "weapon", system: { price: { value: 15, denomination: "gp" } } };
  assert.equal(L.buybackValue(sword, 1), 750);
  const kat = { type: "weapon", system: { price: { value: 99, denomination: "gp" } },
    flags: { "abenteuer-in-mittelerde": { haendler: { preise: { normal: "10 gp" } } } } };
  assert.equal(L.buybackValue(kat, 3), 1500);
  assert.equal(L.unsellableReason({ type: "weapon", system: { equipped: true, price: { value: 1 } } }), "equipped");
  assert.equal(L.unsellableReason({ type: "loot", system: { price: { value: 0 } } }), "worthless");
  assert.equal(L.unsellableReason({ type: "spell", system: {} }), "type");
  assert.equal(L.unsellableReason({ type: "loot", flags: { "mobile-shopping": { unsellable: true } }, system: { price: { value: 1 } } }), "unsellable");
});

test("limits", () => {
  assert.equal(L.parseLimit("bis 2.000 GM"), 200000);
  assert.equal(L.parseLimit("ab 750 GM"), 75000);
  assert.equal(L.parseLimit(""), null);
});

test("configure by location and price level", async () => {
  const items = {
    k: { name: "Kettenhemd", flags: { "monks-enhanced-journal": { price: "50 gp", cost: "50 gp" },
      "abenteuer-in-mittelerde": { haendler: { preise: { normal: "50 gp", guenstig: "38 gp", teuer: "75 gp" }, orte: ["staedtisch", "gehoben"] } } } },
    x: { name: "Ohne Katalog", flags: { "monks-enhanced-journal": { price: "10 gp", cost: "10 gp" } } },
  };
  const r = await L.configureItems(items, { ort: "laendlich", stufe: "teuer", fehlend: "sperren", vorrat: true }, () => 3);
  assert.equal(r.items.k.lock, true);
  assert.equal(r.items.k.flags["monks-enhanced-journal"].cost, "75 gp");
  assert.equal(r.items.x.flags["monks-enhanced-journal"].cost, "15 gp");
  assert.equal(r.items.x.flags["monks-enhanced-journal"].quantity, 3);
  assert.equal(r.available, 1);
  const back = await L.configureItems(r.items, { ort: "alle", stufe: "normal" });
  assert.equal(back.items.x.flags["monks-enhanced-journal"].cost, "10 gp");
  assert.equal(back.items.k.lock, false);
  assert.equal(back.items.x.flags["monks-enhanced-journal"].quantity, "");
  const g = await L.configureItems(r.items, { stufe: "guenstig" });
  assert.equal(g.items.x.flags["monks-enhanced-journal"].cost, "8 gp");
});

test("restock rolls available items and removes second-hand goods", async () => {
  const items = {
    a: { flags: {} }, b: { hidden: true, flags: {} }, c: { lock: true, flags: {} },
    u: { flags: { "mobile-shopping": { gebraucht: { von: "X" } } } },
    r: { system: { rarity: "rare" }, flags: {} },
  };
  const seen = [];
  const res = await L.restockItems(items, f => { seen.push(f); return 2; }, { byRarity: { rare: "1d2-1" } });
  assert.equal(res.rolled, 2);
  assert.equal(res.removed, 1);
  assert.ok(!("u" in res.items));
  assert.equal(res.items.a.flags["monks-enhanced-journal"].quantity, 2);
  assert.deepEqual(seen.sort(), ["1d2-1", "1d4"]);
});

test("item for actor and stacking", () => {
  const shop = { _id: "s1", uuid: "Compendium.x.Item.abc", name: "Pfeile", type: "consumable", hidden: false,
    system: { quantity: 20 }, flags: { "monks-enhanced-journal": { cost: "1 gp" } } };
  const d = L.itemForActor(shop, 2);
  assert.equal(d.system.quantity, 40);
  assert.equal(d._stats.compendiumSource, "Compendium.x.Item.abc");
  assert.ok(!d.flags["monks-enhanced-journal"]);
  assert.ok(!("_id" in d));
  const stack = L.findStack([{ name: "Pfeile", type: "consumable", _stats: { compendiumSource: "Compendium.x.Item.abc" } }], d);
  assert.ok(stack);
  assert.equal(L.findStack([], { type: "weapon", name: "S" }), null);
});

test("sold item becomes a second-hand shop entry", () => {
  const sold = { _id: "a1", name: "Langschwert", type: "weapon", system: { quantity: 1, equipped: false, price: { value: 15, denomination: "gp" } },
    _stats: { compendiumSource: "Compendium.y.Item.ls" } };
  const e = L.shopEntryFromSold(sold, 1, { id: "n1", stufe: "teuer", von: "Bofri" });
  assert.equal(e._id, "n1");
  assert.equal(e.uuid, "Compendium.y.Item.ls");
  assert.equal(e.flags["monks-enhanced-journal"].cost, "23 gp");
  assert.equal(e.flags["mobile-shopping"].gebraucht.von, "Bofri");
  assert.equal(L.findShopEntry({ z: { uuid: "Compendium.y.Item.ls", name: "x" } }, sold), "z");
  assert.equal(L.findShopEntry({ z: { name: "Langschwert", type: "weapon" } }, { name: "Langschwert", type: "weapon" }), "z");
});

test("configure keeps the stock with vorrat 'keep', restock onlyUsed removes second-hand goods only", async () => {
  const items = {
    a: { name: "A", type: "loot", flags: { "monks-enhanced-journal": { price: "10 gp", quantity: 3, remaining: 3 } } },
    u: { name: "U", type: "loot", flags: { "monks-enhanced-journal": { price: "1 gp", quantity: 1 }, "mobile-shopping": { gebraucht: true } } },
  };
  const { items: c } = await L.configureItems(items, { vorrat: "keep" });
  assert.equal(c.a.flags["monks-enhanced-journal"].quantity, 3);
  const r = await L.restockItems(items, async () => 9, { onlyUsed: true });
  assert.equal(r.removed, 1);
  assert.equal(r.rolled, 0);
  assert.equal(r.items.a.flags["monks-enhanced-journal"].quantity, 3);
});

test("defaultCash: only premium shops can pay for a legendary item", () => {
  const legendaryPayout = 200000 * 100 / 2;
  assert.ok(L.defaultCash("gehoben", "normal") >= legendaryPayout);
  assert.ok(L.defaultCash("staedtisch", "teuer") < legendaryPayout);
  assert.equal(L.defaultCash("laendlich", "normal"), 400 * 100);
  assert.equal(L.defaultCash(undefined, undefined), 10000 * 100);
});

test("services: never run out, keep no stock on configure and restock", async () => {
  const dienst = { name: "Bad", type: "loot", flags: { "monks-enhanced-journal": { price: "1 sp", quantity: 2 },
    "abenteuer-in-mittelerde": { haendler: { dienst: true, orte: ["laendlich"] } } } };
  const ware = { name: "Seil", type: "loot", flags: { "monks-enhanced-journal": { price: "1 gp", quantity: 2 } } };
  assert.equal(L.isService(dienst), true);
  assert.equal(L.isService(ware), false);
  assert.equal(L.isService({ flags: { "mobile-shopping": { service: true } } }), true);
  assert.equal(L.stockOf(dienst), Infinity);
  const conf = await L.configureItems({ a: dienst, b: ware }, { ort: "laendlich", vorrat: true }, async () => 3);
  assert.equal(conf.items.a.flags["monks-enhanced-journal"].quantity, "");
  assert.equal(conf.items.b.flags["monks-enhanced-journal"].quantity, 3);
  const re = await L.restockItems({ a: dienst, b: ware }, async () => 5);
  assert.equal(re.rolled, 1);
  assert.equal(re.items.a.flags["monks-enhanced-journal"].quantity, 2);
});

test("configure keeps catalog-locked items locked", async () => {
  const it = { name: "Langschwert +3", flags: { "monks-enhanced-journal": { price: "20000 gp" },
    "abenteuer-in-mittelerde": { haendler: { gesperrt: true, orte: ["gehoben"] } } } };
  const r = await L.configureItems({ a: it }, { ort: "gehoben" });
  assert.equal(r.items.a.lock, true);
});
