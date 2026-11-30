// Urun varyanti kimligi: marka + kartela + urun adi + renk + varyant kodu.
// Her varyant ayri urun karti ve fiyat satiridir; gorunen ad bu bilgilerden uretilir, boylece mevcut
// (firma, tedarikci, urun adi) tekilligi ve ada gore calisan ekranlar degismeden ayirt edebilir.
// SQL tarafi (migration 042: perdepro_variant_name ve import_supplier_products) ayni kurallari uygular.

/** Ad / kod karsilastirma anahtari. SQL tarafindaki perdepro_import_key ile ayni olmali. */
export function importKey(value: unknown): string {
    return String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("tr-TR");
}

export type VariantParts = {
    brand?: string | null;
    collection?: string | null;
    name: string;
    color?: string | null;
    variantCode?: string | null;
};

/** Urun listesinde ve siparis ekraninda gorunen ad. Ek bilgi yoksa ad aynen kalir (eski davranis). */
export function variantDisplayName(p: VariantParts): string {
    return [
        p.name,
        p.color,
        p.variantCode ? `Kod ${p.variantCode}` : "",
        p.collection ? `Kartela: ${p.collection}` : "",
        p.brand ? `Marka: ${p.brand}` : "",
    ].filter(Boolean).join(" · ");
}

export type VariantIdentity = { brand: string; collection: string; base: string; color: string; variantCode: string };

export function variantIdentity(p: VariantParts): VariantIdentity {
    return {
        brand: importKey(p.brand), collection: importKey(p.collection), base: importKey(p.name),
        color: importKey(p.color), variantCode: importKey(p.variantCode),
    };
}

/** Iki deger de dolu ve farkliysa kesin olarak ayri. */
const differs = (a: string, b: string) => a !== "" && b !== "" && a !== b;
const isVariant = (v: VariantIdentity) => v.color !== "" || v.variantCode !== "";

/**
 * Ayni tedarikci ve ayni urun adi icin iki kaydin iliskisi.
 * "ambiguous": ayni urun olup olmadigi bilgiden anlasilamiyor.
 */
export function compareVariants(a: VariantIdentity, b: VariantIdentity): "same" | "distinct" | "ambiguous" {
    if (differs(a.brand, b.brand) || differs(a.collection, b.collection)) return "distinct";
    if (a.brand === b.brand && a.collection === b.collection && a.color === b.color && a.variantCode === b.variantCode) return "same";
    const distinct = a.variantCode !== "" && b.variantCode !== "" ? a.variantCode !== b.variantCode : differs(a.color, b.color);
    return distinct ? "distinct" : "ambiguous";
}

/**
 * Ayni tedarikcide ayni urun kodunu tasiyan iki kaydin iliskisi. Bir urunun renkleri ayni kodu
 * paylasabilir; varyantsiz iki kayitta kod tekrari mukerrerdir (onceki davranis).
 */
export function compareProductCodes(a: VariantIdentity, b: VariantIdentity): "same" | "distinct" | "ambiguous" {
    if (differs(a.brand, b.brand) || differs(a.collection, b.collection)) return "distinct";
    if (!isVariant(a) && !isVariant(b)) return "same";
    const siblings = isVariant(a) && isVariant(b) && a.brand === b.brand && a.collection === b.collection && a.base === b.base;
    return siblings ? "distinct" : "ambiguous";
}
