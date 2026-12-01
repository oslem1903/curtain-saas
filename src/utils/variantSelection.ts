// Siparis kaleminde secilen renk / varyant ile elle yazilmis bilgilerin tutarliligi (saf mantik).
import { importKey } from "./productVariant.ts";

export type VariantPriceRow = {
    product_id?: string | null;
    color_name?: string | null;
    variant_code?: string | null;
    product_code?: string | null;
};

/** code: varyant kodu, yoksa urun kodu (tedarikci mesajina giren kod). */
export type ChosenVariant = { color: string; code: string };

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

/** Secilen urun renk / varyant bilgisi tasiyorsa dondurur; tasimiyorsa null. */
export function findVariant(prices: VariantPriceRow[], productId: string | null | undefined): ChosenVariant | null {
    if (!productId) return null;
    const row = prices.find((p) => p.product_id === productId && (clean(p.color_name) || clean(p.variant_code)));
    if (!row) return null;
    return { color: clean(row.color_name), code: clean(row.variant_code) || clean(row.product_code) };
}

/** "Renk / kod" alanina varyant secilince yazilan deger. */
export const variantColorValue = (variant: ChosenVariant) => variant.color || variant.code;

/** Yazilan deger secilen varyantin rengi ya da kodu (veya ikisi birlikte) mi? */
export function matchesVariant(value: unknown, variant: ChosenVariant): boolean {
    const key = importKey(value).replace(/[/\-·,]+/g, " ").replace(/\s+/g, " ").trim();
    if (!key) return true;
    const color = importKey(variant.color), code = importKey(variant.code);
    return [color, code, `${color} ${code}`, `${code} ${color}`, `${color} kod ${code}`]
        .map((s) => s.replace(/[/\-·,]+/g, " ").replace(/\s+/g, " ").trim())
        .some((s) => s !== "" && s === key);
}

/**
 * Urun degisince renk alani: bos ya da onceki secimden gelmisse yeni rengi alir;
 * elle yazilmissa korunur (celiski kullaniciya dogrulatilir).
 */
export function nextColorValue(current: string, previous: ChosenVariant | null, next: ChosenVariant | null): string {
    const fromPrevious = !!previous && !!clean(current) && matchesVariant(current, previous);
    if (!clean(current) || fromPrevious) return next ? variantColorValue(next) : "";
    return current;
}

export type VariantConflict = { label: string; value: string };

export function variantConflicts(input: {
    variant: ChosenVariant | null;
    productName: string;
    color: string;
    model: string;
    /** Olcude yazilan bilgiler (product_options.field_info). */
    fieldInfo?: Record<string, unknown> | null;
}): VariantConflict[] {
    const { variant, productName } = input;
    if (!variant) return [];
    const conflicts: VariantConflict[] = [];
    if (!matchesVariant(input.color, variant)) conflicts.push({ label: "Renk / kod", value: clean(input.color) });
    if (clean(input.model) && importKey(input.model) !== importKey(productName)) conflicts.push({ label: "Model", value: clean(input.model) });
    const info = input.fieldInfo ?? {};
    for (const [field, label] of [["color_name", "Ölçüde yazılan renk"], ["swatch_code", "Ölçüde yazılan kartela kodu"], ["product_code", "Ölçüde yazılan ürün kodu"]]) {
        if (clean(info[field]) && !matchesVariant(info[field], variant)) conflicts.push({ label, value: clean(info[field]) });
    }
    return conflicts;
}

/** Onay, urun ve celisen degerlerin tamamina baglidir; biri degisirse yeniden sorulur. */
export const conflictKey = (productId: string, conflicts: VariantConflict[]) =>
    JSON.stringify([productId, conflicts.map((c) => [c.label, importKey(c.value)])]);
