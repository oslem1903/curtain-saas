// Secilen varyant ile elle yazilan renk / kod tutarliligi ve tedarikci mesaji.
import assert from "node:assert/strict";
import { conflictKey, findVariant, matchesVariant, nextColorValue, variantConflicts } from "../src/utils/variantSelection.ts";
import { buildSupplierMessage } from "../src/utils/supplierWhatsapp.ts";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  ok  " + name); };
const prices = [
    { product_id: "p15", color_name: "Renk 15", variant_code: "015", product_code: "000" },
    { product_id: "p20", color_name: "Renk 20", variant_code: "020", product_code: "000" },
    { product_id: "pk", color_name: null, variant_code: "007", product_code: null },
    { product_id: "plain", color_name: null, variant_code: null, product_code: "X1" },
];
const v15 = findVariant(prices, "p15")!, v20 = findVariant(prices, "p20")!;
const base = { productName: "Mat Stor 15", model: "", color: "", fieldInfo: null, variant: v15 };

t("varyant bulunur; varyantsiz urunde null", () => {
    assert.deepEqual(v15, { color: "Renk 15", code: "015" });
    assert.deepEqual(findVariant(prices, "pk"), { color: "", code: "007" });
    assert.equal(findVariant(prices, "plain"), null);
    assert.equal(findVariant(prices, ""), null);
});
t("renk, kod ya da ikisi birlikte eslesir; baska deger eslesmez", () => {
    for (const ok of ["", "Renk 15", " RENK  15 ", "015", "Renk 15 / 015", "015 - Renk 15", "Renk 15 · Kod 015"]) assert.ok(matchesVariant(ok, v15), ok);
    for (const bad of ["Renk 1", "Krem", "15", "Renk 15 / 016"]) assert.ok(!matchesVariant(bad, v15), bad);
});
t("otomatik renk yenilenir, elle yazilan korunur", () => {
    assert.equal(nextColorValue("", null, v15), "Renk 15");
    assert.equal(nextColorValue("Renk 15", v15, v20), "Renk 20");
    assert.equal(nextColorValue("015", v15, v20), "Renk 20");
    assert.equal(nextColorValue("Renk 15", v15, null), "");
    assert.equal(nextColorValue("Ozel Krem", v15, v20), "Ozel Krem");
    assert.equal(nextColorValue("Ozel Krem", null, null), "Ozel Krem");
});
t("celiskiler: elle renk, model ve olcudeki renk / kod", () => {
    assert.deepEqual(variantConflicts({ ...base, color: "Renk 15", model: "Mat Stor 15" }), []);
    assert.deepEqual(variantConflicts({ ...base, variant: null, color: "Krem" }), []);
    const c = variantConflicts({ ...base, color: "Krem", model: "Lina", fieldInfo: { color_name: "Gri", swatch_code: "A-7", product_code: "015" } });
    assert.deepEqual(c.map((x) => x.value), ["Krem", "Lina", "Gri", "A-7"]);
});
t("onay urune ve degere baglidir", () => {
    const a = variantConflicts({ ...base, color: "Krem" });
    assert.notEqual(conflictKey("p15", a), conflictKey("p20", a));
    assert.notEqual(conflictKey("p15", a), conflictKey("p15", variantConflicts({ ...base, color: "Bej" })));
});

const message = (product_options: Record<string, unknown>) => buildSupplierMessage({ orderNo: "1", supplierName: "F", items: [{ product_type: "stor", width_cm: 100, height_cm: 200, qty: 1, productLabel: "Stor", product_options }] });
const stale = { color_name: "Eski Gri", swatch_code: "ESKI-7", product_code: "ESKI-1", model_name: "Eski Model" };
t("tedarikci mesaji secilen varyanti yazar; eski olcu bilgisine geri donmez", () => {
    const m = message({ model_name: "Mat Stor 20", color_name: "Renk 20", product_code: "020", variant: v20, field_info: { ...stale, supplier_note: "Zincir sag" } });
    assert.match(m, /Renk: Renk 20/); assert.match(m, /Ürün kodu: 020/); assert.match(m, /Zincir sag/);
    assert.doesNotMatch(m, /Eski|ESKI/);
    assert.doesNotMatch(message({ model_name: "X", color_name: "Renk 20", product_code: "", variant: { color: "Renk 20", code: "" }, field_info: stale }), /Eski|ESKI/);
});
t("varyantsiz eski kalemde olcu bilgisi mesaja girmeye devam eder", () => {
    const m = message({ field_info: stale });
    assert.match(m, /Eski Gri/); assert.match(m, /ESKI-1/);
});
console.log(`\n${n} test gecti`);
