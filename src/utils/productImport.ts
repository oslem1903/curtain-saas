// Excel'den toplu tedarikci urunu aktarimi: dogrulama, eslestirme ve mukerrer tespiti (saf mantik).
// Sunucu (supabase_migration_041) ayni kurallari tekrar uygular; asil zorlayici odur.

import { PRICING_MODES, PRODUCT_CATEGORIES } from "../constants/productOptions.ts";
import { compareProductCodes, compareVariants, importKey, variantDisplayName, variantIdentity, type VariantIdentity } from "./productVariant.ts";

export { importKey };

export const MAX_IMPORT_ROWS = 5000;
export const IMPORT_BATCH_SIZE = 200;
const MAX_PRICE = 9_999_999_999.99;

export type ImportField = "supplier" | "brand" | "collection" | "code" | "name" | "color" | "variantCode" | "category" | "pricing" | "cost" | "sale" | "active";

export const IMPORT_COLUMNS: Array<{
    field: ImportField; header: string; required: boolean; width: number; help: string;
    /** Metin bicimi (bastaki sifirlar korunur). */ text?: true;
    /** Kabul edilen diger baslik yazimlari. */ aliases?: string[];
}> = [
    { field: "supplier", header: "Tedarikçi", text: true, required: false, width: 28, help: "Boşsa dosyayı yüklediğiniz ekrandaki tedarikçi kullanılır. Doluysa Tedarikçiler ekranındaki firma adıyla aynı olmalı (\"Tedarikçiler\" sayfasından kopyalayın)." },
    { field: "brand", header: "Marka", text: true, required: false, width: 18, help: "İsteğe bağlı. Tedarikçiden ayrı saklanır." },
    { field: "collection", header: "Kartela", text: true, required: false, width: 20, help: "İsteğe bağlı. Kartela adı ya da kodu; önizleme kartelaya göre gruplanır." },
    { field: "code", header: "Ürün Kodu", text: true, required: false, width: 16, help: "İsteğe bağlı; baştaki sıfırlar korunur. Bir ürünün renkleri aynı ürün kodunu paylaşabilir." },
    { field: "name", header: "Ürün Adı", text: true, required: true, width: 28, help: "Renk yazmadan ürün adı (örn. Mat Stor)." },
    { field: "color", header: "Renk / Varyant", text: true, required: false, width: 20, aliases: ["Renk", "Varyant"], help: "Her renk ayrı satır. Her renk ayrı seçilebilir ürün olarak kaydedilir." },
    { field: "variantCode", header: "Varyant Kodu", text: true, required: false, width: 16, help: "İsteğe bağlı; baştaki sıfırlar korunur." },
    { field: "category", header: "Kategori", required: true, width: 22, help: PRODUCT_CATEGORIES.map((c) => c.label).join(", ") },
    { field: "pricing", header: "Fiyatlama Tipi", required: true, width: 18, help: PRICING_MODES.map((m) => m.short).join(", ") },
    { field: "cost", header: "Alış Fiyatı", required: false, width: 14, help: "TL. Boşsa 0 kaydedilir; doluysa negatif olmayan sayı. Ondalık için virgül kullanılabilir (125,50)." },
    { field: "sale", header: "Satış Fiyatı", required: false, width: 14, help: "TL. Boşsa 0 kaydedilir; doluysa negatif olmayan sayı. Ondalık için virgül kullanılabilir (250,75)." },
    { field: "active", header: "Aktif", required: false, width: 10, help: "Evet / Hayır. Boşsa Evet." },
];

/** Excel'den okunan tek satir (hucre degerleri metin ya da sayi). */
export type RawImportRow = {
    rowNumber: number;
    values: Record<ImportField, string | number | boolean | null>;
    /** Sayi hucresi olarak gelen kod sutunlari (bastaki sifirlar Excel'de kaybolmus olabilir). */
    numericCodes?: ImportField[];
};

export type ImportSupplier = { id: string; name: string | null };
export type ImportProduct = {
    id: string;
    name: string | null;
    category: string | null;
    pricing_mode: string | null;
    unit_price: number | null;
};
export type ImportPriceRow = {
    supplier_id: string;
    product_id: string | null;
    product_name: string | null;
    product_code?: string | null;
    brand?: string | null;
    collection_name?: string | null;
    base_name?: string | null;
    color_name?: string | null;
    variant_code?: string | null;
};

export type ImportPayloadRow = {
    row: number;
    supplier_id: string;
    brand: string | null;
    collection: string | null;
    code: string | null;
    /** Varyantsiz urun adi; gorunen ad sunucuda uretilir. */
    name: string;
    color: string | null;
    variant_code: string | null;
    category: string;
    pricing_mode: string;
    cost_price: number;
    unit_price: number;
    is_active: boolean;
};

/** review: ayni adli urun var ama guvenilir eslesme yok; kullanici incelemeden aktarilmaz. */
export type ImportStatus = "valid" | "error" | "duplicate" | "review";

export type PreviewRow = {
    rowNumber: number;
    raw: RawImportRow["values"];
    status: ImportStatus;
    /** Hata / mukerrer / inceleme nedenleri. */
    reasons: string[];
    /** Gecerli satirlarda kullaniciya bildirilecek uyarilar. */
    notes: string[];
    payload?: ImportPayloadRow;
};

function text(value: unknown): string {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Turkce Excel fiyat metni: "1.234,56", "125,5", "125.50", "1250 TL".
 * Bos hucre, "+ Urun/Fiyat Ekle" formundaki gibi 0 kabul edilir; dolu hucre dogrulanir.
 */
export function parsePrice(value: unknown): { value: number; empty?: true } | { error: string } {
    let n: number;
    if (typeof value === "number") {
        n = value;
    } else {
        const original = String(value ?? "").trim();
        if (!original) return { value: 0, empty: true };
        let s = original.replace(/₺|\bTL\b|\bTRY\b/gi, "").replace(/\s+/g, "");
        if (s.includes(",")) {
            if (!/^-?(\d+|\d{1,3}(\.\d{3})+),\d+$/.test(s)) return { error: `"${original}" geçerli bir sayı değil` };
            s = s.replace(/\./g, "").replace(",", ".");
        } else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) {
            return { error: `"${original}" belirsiz (binlik mi ondalık mı?); 1250 veya 1,25 biçiminde yazın` };
        } else if (!/^-?\d+(\.\d+)?$/.test(s)) {
            return { error: `"${original}" geçerli bir sayı değil` };
        }
        n = Number(s);
    }
    if (!Number.isFinite(n)) return { error: "geçerli bir sayı değil" };
    if (n < 0) return { error: "negatif olamaz" };
    const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
    if (n > 0 && rounded === 0) return { error: "en az 0,01 olmalı" };
    if (rounded > MAX_PRICE) return { error: "çok büyük" };
    return { value: rounded };
}

const CATEGORY_LOOKUP = new Map<string, string>([
    ...PRODUCT_CATEGORIES.flatMap((c) => [[importKey(c.value), c.value], [importKey(c.label), c.value]] as Array<[string, string]>),
    ["plise", "plicell"],
    ["plicell", "plicell"],
    ["kruvaze", "kruvaze"],
]);

const PRICING_LOOKUP = new Map<string, string>([
    ...PRICING_MODES.flatMap((m) => [[importKey(m.value), m.value], [importKey(m.label), m.value], [importKey(m.short), m.value]] as Array<[string, string]>),
    ["metrekare", "m2"],
    ["metre tül", "mtul"],
    ["mtül", "mtul"],
    ["metretul", "mtul"],
]);

const ACTIVE_LOOKUP = new Map<string, boolean>([
    ["", true], ["evet", true], ["aktif", true], ["1", true], ["true", true],
    ["hayır", false], ["hayir", false], ["pasif", false], ["0", false], ["false", false],
]);

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const item of items) {
        const k = key(item);
        const list = map.get(k);
        if (list) list.push(item);
        else map.set(k, [item]);
    }
    return map;
}

export function classifyImportRows(
    rows: RawImportRow[],
    existing: { suppliers: ImportSupplier[]; products: ImportProduct[]; prices: ImportPriceRow[] },
    /** Excel'in yuklendigi ekrandaki tedarikci; tedarikci sutunu bos satirlara uygulanir. */
    defaultSupplierId: string,
): PreviewRow[] {
    const suppliersByName = groupBy(existing.suppliers, (s) => importKey(s.name));
    const suppliersById = new Map(existing.suppliers.map((s) => [s.id, s]));
    const defaultSupplier = suppliersById.get(defaultSupplierId);
    // Adi tekil ise indirilen sorunlu satir dosyasina yazilir (baska ekrandan yuklense de karismaz).
    const defaultName = defaultSupplier && suppliersByName.get(importKey(defaultSupplier.name))?.length === 1 ? defaultSupplier.name : null;

    const productNames = new Map<string, string>(); // urun id -> kart adi anahtari
    /** Gorunen ad -> o adi kullanan tedarikciler (urun karti varsa kume bos olabilir). */
    const knownNames = new Map<string, Set<string>>();
    const holders = (key: string) => {
        let set = knownNames.get(key);
        if (!set) knownNames.set(key, (set = new Set()));
        return set;
    };
    for (const product of existing.products) {
        const key = importKey(product.name);
        if (!key) continue;
        productNames.set(product.id, key);
        holders(key);
    }

    type Entry = { id: VariantIdentity; row?: number };
    const supplierNames = new Set<string>(); // tedarikci | gorunen ad
    const byBase = new Map<string, Entry[]>(); // tedarikci | urun adi
    const byCode = new Map<string, Entry[]>(); // tedarikci | urun kodu
    const push = (map: Map<string, Entry[]>, key: string, entry: Entry) => {
        const list = map.get(key);
        if (list) list.push(entry);
        else map.set(key, [entry]);
    };

    for (const price of existing.prices) {
        const id = variantIdentity({
            brand: price.brand, collection: price.collection_name, name: price.base_name || price.product_name || "",
            color: price.color_name, variantCode: price.variant_code,
        });
        const cardKey = price.product_id ? productNames.get(price.product_id) : undefined;
        for (const key of [importKey(price.product_name), cardKey]) {
            if (!key) continue;
            supplierNames.add(`${price.supplier_id}|${key}`);
            holders(key).add(price.supplier_id);
        }
        push(byBase, `${price.supplier_id}|${id.base}`, { id });
        if (importKey(price.product_code)) push(byCode, `${price.supplier_id}|${importKey(price.product_code)}`, { id });
    }

    const fileDisplay = new Map<string, number>();

    return rows.map((row): PreviewRow => {
        const supplierName = text(row.values.supplier);
        const v = !supplierName && defaultName ? { ...row.values, supplier: defaultName } : row.values;
        const reasons: string[] = [];
        const notes: string[] = [];
        const base = { rowNumber: row.rowNumber, raw: v, notes };

        let supplier: ImportSupplier | undefined;
        if (!supplierName) {
            supplier = defaultSupplier;
            if (!supplier) reasons.push("Tedarikçi boş ve ekrandaki tedarikçi bulunamadı.");
        } else {
            const matches = suppliersByName.get(importKey(supplierName)) ?? [];
            if (matches.length === 0) reasons.push(`Tedarikçi bulunamadı: "${supplierName}". Önce Tedarikçiler ekranından ekleyin veya adı düzeltin.`);
            else if (matches.length > 1) reasons.push(`"${supplierName}" ${matches.length} tedarikçi kaydıyla eşleşiyor (${matches.map((m) => m.name).join(" / ")}). Tedarikçi adlarını ayırın ya da hücreyi boş bırakıp ilgili tedarikçinin ekranından yükleyin.`);
            else supplier = matches[0];
        }

        const name = text(v.name);
        if (!name) reasons.push("Ürün Adı boş.");
        else if (name.length > 200) reasons.push("Ürün Adı 200 karakteri aşıyor.");

        const brand = text(v.brand);
        const collection = text(v.collection);
        const code = text(v.code);
        const color = text(v.color);
        const variantCode = text(v.variantCode);
        for (const [label, value] of [["Marka", brand], ["Kartela", collection], ["Ürün Kodu", code], ["Renk / Varyant", color], ["Varyant Kodu", variantCode]]) {
            if (value.length > 100) reasons.push(`${label} 100 karakteri aşıyor.`);
        }
        for (const field of row.numericCodes ?? []) {
            const label = field === "code" ? "Ürün kodu" : "Varyant kodu";
            notes.push(`${label} Excel'de sayı olarak girilmiş (${text(v[field])}); baştaki sıfır olması gerekiyorsa hücreyi metin yapıp yeniden yazın.`);
        }

        const category = CATEGORY_LOOKUP.get(importKey(v.category));
        if (!category) reasons.push(text(v.category) ? `Kategori tanınmıyor: "${text(v.category)}".` : "Kategori boş.");

        const pricing = PRICING_LOOKUP.get(importKey(v.pricing));
        if (!pricing) reasons.push(text(v.pricing) ? `Fiyatlama Tipi (birim) tanınmıyor: "${text(v.pricing)}". m², Metretül veya Adet yazın.` : "Fiyatlama Tipi (birim) boş.");

        const cost = parsePrice(v.cost);
        if ("error" in cost) reasons.push(`Alış Fiyatı ${cost.error}.`);
        const sale = parsePrice(v.sale);
        if ("error" in sale) reasons.push(`Satış Fiyatı ${sale.error}.`);

        const active = ACTIVE_LOOKUP.get(importKey(v.active));
        if (active === undefined) reasons.push(`Aktif sütunu Evet veya Hayır olmalı: "${text(v.active)}".`);

        if (reasons.length > 0 || !supplier || !category || !pricing || "error" in cost || "error" in sale || active === undefined) {
            return { ...base, status: "error", reasons };
        }

        const parts = { brand, collection, name, color, variantCode };
        const id = variantIdentity(parts);
        const display = variantDisplayName(parts);
        const displayKey = importKey(display);
        const baseKey = `${supplier.id}|${id.base}`;
        const codeKey = code ? `${supplier.id}|${importKey(code)}` : "";
        const where = (entry: Entry) => (entry.row ? `${entry.row}. satırdaki ürünle` : "kayıtlı bir ürünle");

        // 1) Kesin mukerrer
        const sameName = (byBase.get(baseKey) ?? []).map((entry) => ({ entry, relation: compareVariants(entry.id, id) }));
        const sameCode = (codeKey ? byCode.get(codeKey) ?? [] : []).map((entry) => ({ entry, relation: compareProductCodes(entry.id, id) }));
        const identical = sameName.find((m) => m.relation === "same");
        if (identical?.entry.row) reasons.push(`Dosyada tekrar: aynı ürün / varyant ${identical.entry.row}. satırda var.`);
        else if (identical || supplierNames.has(`${supplier.id}|${displayKey}`)) reasons.push("Bu ürün / varyant bu tedarikçide zaten kayıtlı.");
        const codeTwin = sameCode.find((m) => m.relation === "same");
        if (!identical && codeTwin) {
            reasons.push(codeTwin.entry.row
                ? `Dosyada tekrar: aynı ürün kodu ${codeTwin.entry.row}. satırda var.`
                : `"${code}" ürün kodu bu tedarikçide zaten kayıtlı.`);
        }
        if (reasons.length > 0) return { ...base, status: "duplicate", reasons };

        // 2) Belirsiz eslesme: baglama, incelemeye ayir
        const unclear = sameName.find((m) => m.relation === "ambiguous");
        if (unclear) {
            reasons.push(`Aynı adlı ${where(unclear.entry)} aynı mı farklı mı anlaşılamıyor (marka, kartela, renk veya varyant kodu eksik ya da çelişiyor). Bu alanları ayırt edici biçimde doldurun.`);
        }
        const unclearCode = sameCode.find((m) => m.relation === "ambiguous");
        if (unclearCode) reasons.push(`"${code}" ürün kodu ${where(unclearCode.entry)} paylaşılıyor ama ürün adı ya da varyant bilgisi uyuşmuyor.`);
        const known = knownNames.get(displayKey);
        if (reasons.length === 0 && known) {
            const names = [...known].map((sid) => suppliersById.get(sid)?.name || "pasif tedarikçi");
            const holder = names.length > 0 ? `tedarikçi: ${names.join(", ")}` : "tedarikçi bağlantısı olmayan ürün kartı";
            reasons.push(`Aynı adlı ürün zaten kayıtlı (${holder}). Yalnızca ada bakılarak bağlanmadı. Farklı ürünse marka, kartela veya renk bilgisiyle ayırın; aynı ürünse elle kontrol edin.`);
        }
        if (reasons.length === 0 && fileDisplay.has(displayKey)) {
            reasons.push(`Aynı ad ${fileDisplay.get(displayKey)}. satırda başka bir tedarikçi için var. Yalnızca ada bakılarak bağlanmadı; marka veya kartela bilgisiyle ayırın.`);
        }
        if (reasons.length > 0) return { ...base, status: "review", reasons };

        supplierNames.add(`${supplier.id}|${displayKey}`);
        fileDisplay.set(displayKey, row.rowNumber);
        push(byBase, baseKey, { id, row: row.rowNumber });
        if (codeKey) push(byCode, codeKey, { id, row: row.rowNumber });

        const emptyPrices = [cost.empty && "alış", sale.empty && "satış"].filter(Boolean);
        if (emptyPrices.length > 0) notes.push(`Boş ${emptyPrices.join(" ve ")} fiyatı 0 olarak kaydedilecek.`);

        return {
            ...base,
            status: "valid",
            reasons,
            payload: {
                row: row.rowNumber,
                supplier_id: supplier.id,
                brand: brand || null,
                collection: collection || null,
                code: code || null,
                name,
                color: color || null,
                variant_code: variantCode || null,
                category,
                pricing_mode: pricing,
                cost_price: cost.value,
                unit_price: sale.value,
                is_active: active,
            },
        };
    });
}

/** Onizleme gruplari: kartela (ve marka) basina urunler ve varyant sayilari. */
export type CollectionGroup = {
    key: string;
    title: string;
    rows: number;
    valid: number;
    products: Array<{ name: string; variants: number; valid: number }>;
};

export function groupByCollection(preview: PreviewRow[]): CollectionGroup[] {
    const groups = new Map<string, CollectionGroup & { byName: Map<string, { name: string; variants: number; valid: number }> }>();
    for (const row of preview) {
        const v = row.raw;
        const supplier = text(v.supplier), brand = text(v.brand), collection = text(v.collection), name = text(v.name) || "(adsız)";
        const key = [supplier, brand, collection].map(importKey).join("|");
        let group = groups.get(key);
        if (!group) {
            const title = [collection ? `Kartela: ${collection}` : "Kartelasız", brand && `Marka: ${brand}`, supplier].filter(Boolean).join(" · ");
            groups.set(key, (group = { key, title, rows: 0, valid: 0, products: [], byName: new Map() }));
        }
        let product = group.byName.get(importKey(name));
        if (!product) {
            group.byName.set(importKey(name), (product = { name, variants: 0, valid: 0 }));
            group.products.push(product);
        }
        const valid = row.status === "valid" ? 1 : 0;
        group.rows++; group.valid += valid;
        product.variants++; product.valid += valid;
    }
    return [...groups.values()].map(({ key, title, rows, valid, products }) => ({ key, title, rows, valid, products }));
}

export type ImportRowResult = { row: number; status: "inserted" | "duplicate" | "review" | "error"; reason?: string | null };

export type ImportOutcome = {
    inserted: number;
    /** Aktarilamayan tum satirlar (onizlemede elenenler dahil). */
    failed: Array<{ rowNumber: number; raw: RawImportRow["values"]; reason: string }>;
};

/**
 * Gecerli satirlari gruplar halinde gonderir. Bir grup cagrisi basarisiz olursa durur;
 * sunucu mukerrer korumali oldugu icin ayni dosya guvenle yeniden yuklenebilir.
 */
export async function runImport(
    preview: PreviewRow[],
    send: (rows: ImportPayloadRow[]) => Promise<ImportRowResult[]>,
    onProgress?: (done: number, total: number) => void,
): Promise<ImportOutcome> {
    const valid = preview.filter((r) => r.status === "valid");
    const results = new Map<number, ImportRowResult>();
    let stopReason = "";

    for (let i = 0; i < valid.length; i += IMPORT_BATCH_SIZE) {
        const batch = valid.slice(i, i + IMPORT_BATCH_SIZE);
        try {
            for (const result of await send(batch.map((r) => r.payload!))) results.set(result.row, result);
        } catch (error) {
            stopReason = (error as { message?: string })?.message || "Bağlantı hatası";
            break;
        }
        onProgress?.(Math.min(i + batch.length, valid.length), valid.length);
    }

    let inserted = 0;
    const failed: ImportOutcome["failed"] = [];
    for (const row of preview) {
        if (row.status !== "valid") {
            failed.push({ rowNumber: row.rowNumber, raw: row.raw, reason: row.reasons.join(" ") });
            continue;
        }
        const result = results.get(row.rowNumber);
        if (result?.status === "inserted") inserted++;
        else failed.push({
            rowNumber: row.rowNumber,
            raw: row.raw,
            reason: result?.reason || `Sonuç alınamadı: ${stopReason || "sunucu yanıtı eksik"}. Dosyayı yeniden yükleyin; kaydedilmiş satırlar tekrar eklenmez.`,
        });
    }
    return { inserted, failed };
}
