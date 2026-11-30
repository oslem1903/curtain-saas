// Excel'den toplu tedarikci urunu aktarimi: dogrulama, eslestirme ve mukerrer tespiti (saf mantik).
// Sunucu (supabase_migration_041) ayni kurallari tekrar uygular; asil zorlayici odur.

import { PRICING_MODES, PRODUCT_CATEGORIES } from "../constants/productOptions.ts";

export const MAX_IMPORT_ROWS = 5000;
export const IMPORT_BATCH_SIZE = 200;
const MAX_PRICE = 9_999_999_999.99;

export type ImportField = "supplier" | "code" | "name" | "category" | "pricing" | "cost" | "sale" | "active";

export const IMPORT_COLUMNS: Array<{ field: ImportField; header: string; required: boolean; width: number; help: string }> = [
    { field: "supplier", header: "Tedarikçi", required: false, width: 28, help: "Boşsa dosyayı yüklediğiniz ekrandaki tedarikçi kullanılır. Doluysa Tedarikçiler ekranındaki firma adıyla aynı olmalı (\"Tedarikçiler\" sayfasından kopyalayın)." },
    { field: "code", header: "Ürün Kodu", required: false, width: 18, help: "Boş bırakılabilir. Sütun metin biçimindedir; baştaki sıfırlar korunur. Aynı tedarikçide bir kod bir kez kullanılır." },
    { field: "name", header: "Ürün Adı", required: true, width: 34, help: "Aynı tedarikçide aynı ad ikinci kez eklenmez." },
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
    /** Urun kodu sayi hucresi olarak gelmis (bastaki sifirlar Excel'de kaybolmus olabilir). */
    codeWasNumeric?: boolean;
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
};

export type ImportPayloadRow = {
    row: number;
    supplier_id: string;
    code: string | null;
    name: string;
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

/** Ad / kod karsilastirma anahtari. SQL tarafindaki perdepro_import_key ile ayni olmali. */
export function importKey(value: unknown): string {
    return String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("tr-TR");
}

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

    const productNames = new Map<string, string>(); // urun id -> ad anahtari
    /** Ad anahtari -> o adi kullanan tedarikciler (urun karti varsa kume bos olabilir). */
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

    const existingNames = new Set<string>();
    const existingCodes = new Set<string>();
    for (const price of existing.prices) {
        const key = importKey(price.product_name);
        existingNames.add(`${price.supplier_id}|${key}`);
        holders(key).add(price.supplier_id);
        const cardKey = price.product_id ? productNames.get(price.product_id) : undefined;
        if (cardKey) {
            existingNames.add(`${price.supplier_id}|${cardKey}`);
            holders(cardKey).add(price.supplier_id);
        }
        if (importKey(price.product_code)) existingCodes.add(`${price.supplier_id}|${importKey(price.product_code)}`);
    }

    const fileNames = new Map<string, number>();
    const fileCodes = new Map<string, number>();
    const fileFirstByName = new Map<string, number>();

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

        const code = text(v.code);
        if (code.length > 100) reasons.push("Ürün Kodu 100 karakteri aşıyor.");
        if (code && row.codeWasNumeric) notes.push(`Ürün kodu Excel'de sayı olarak girilmiş (${code}); baştaki sıfır olması gerekiyorsa hücreyi metin yapıp yeniden yazın.`);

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

        const key = importKey(name);
        const nameKey = `${supplier.id}|${key}`;
        const codeKey = code ? `${supplier.id}|${importKey(code)}` : "";

        if (existingNames.has(nameKey)) reasons.push("Bu ürün bu tedarikçide zaten kayıtlı.");
        if (codeKey && existingCodes.has(codeKey)) reasons.push(`"${code}" ürün kodu bu tedarikçide zaten kayıtlı.`);
        if (reasons.length === 0 && fileNames.has(nameKey)) reasons.push(`Dosyada tekrar: aynı ürün adı ${fileNames.get(nameKey)}. satırda var.`);
        if (reasons.length === 0 && codeKey && fileCodes.has(codeKey)) reasons.push(`Dosyada tekrar: aynı ürün kodu ${fileCodes.get(codeKey)}. satırda var.`);
        if (reasons.length > 0) return { ...base, status: "duplicate", reasons };

        // Yalnizca ad benzerligi guvenilir eslesme degildir: baglama, incelemeye ayir.
        const known = knownNames.get(key);
        if (known) {
            const names = [...known].map((id) => suppliersById.get(id)?.name || "pasif tedarikçi");
            const where = names.length > 0 ? `tedarikçi: ${names.join(", ")}` : "tedarikçi bağlantısı olmayan ürün kartı";
            reasons.push(`Aynı adlı ürün zaten kayıtlı (${where}). Yalnızca ada bakılarak bağlanmadı. Farklı ürünse adını ayırt edici yapın; aynı ürünse elle kontrol edin.`);
        } else if (fileFirstByName.has(key)) {
            reasons.push(`Aynı ad ${fileFirstByName.get(key)}. satırda başka bir tedarikçi için var. Yalnızca ada bakılarak bağlanmadı; farklı ürünse adını ayırt edici yapın.`);
        }
        if (reasons.length > 0) return { ...base, status: "review", reasons };

        fileNames.set(nameKey, row.rowNumber);
        fileFirstByName.set(key, row.rowNumber);
        if (codeKey) fileCodes.set(codeKey, row.rowNumber);

        const emptyPrices = [cost.empty && "alış", sale.empty && "satış"].filter(Boolean);
        if (emptyPrices.length > 0) notes.push(`Boş ${emptyPrices.join(" ve ")} fiyatı 0 olarak kaydedilecek.`);

        return {
            ...base,
            status: "valid",
            reasons,
            payload: {
                row: row.rowNumber,
                supplier_id: supplier.id,
                code: code || null,
                name,
                category,
                pricing_mode: pricing,
                cost_price: cost.value,
                unit_price: sale.value,
                is_active: active,
            },
        };
    });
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
