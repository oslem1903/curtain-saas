// Excel toplu urun aktarimi: gercek .xlsx -> onizleme -> migration 041 + 042 RPC (PGlite, RLS acik).
// Calistirma: npm run test:product-import (farkli bir PGlite kurulumu icin PGLITE_MODULE)
import assert from "node:assert/strict";
import fs from "node:fs";
import ExcelJS from "exceljs";
import { IMPORT_COLUMNS, classifyImportRows, groupByCollection, importKey, parsePrice, runImport, type ImportPayloadRow, type RawImportRow } from "../../../src/utils/productImport.ts";
import { buildImportWorkbook, readImportWorkbook } from "../../../src/utils/productImportExcel.ts";

let checks = 0;
async function t(name: string, fn: () => unknown) {
    await fn();
    checks++;
    console.log("  ok  " + name);
}

const id = (n: number) => `41000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const COMPANY = id(100), OTHER = id(200), CLOSED = id(300);
const ADMIN = id(1), INSTALLER = id(2), OUTSIDER = id(3), CLOSED_ADMIN = id(4);

const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
const db = new PGlite();
await db.exec(fs.readFileSync("tests/sql/migration_041/fixture.sql", "utf8"));

// Deponun gercek tablo ve politika dosyalari.
const tableSql = fs.readFileSync("supabase_supplier_product_prices.sql", "utf8");
await db.exec(tableSql.slice(0, tableSql.indexOf("alter table public.supplier_product_prices enable")));
await db.exec(fs.readFileSync("supabase_super_admin_write_mode_hotfix.sql", "utf8"));
await db.exec(fs.readFileSync("supabase_fix_supplier_product_prices_rls.sql", "utf8"));
// Test kapsami urun/tedarikci tablolari; uyelik tablosu tohumlanabilsin.
await db.exec("drop trigger trg_company_members_tenant_write on public.company_members; alter table public.company_members disable row level security");
const migration = fs.readFileSync("supabase_migration_041_supplier_product_import.sql", "utf8");
await db.exec(migration);
await db.exec(migration); // tekrar calistirilabilir
const migration042 = fs.readFileSync("supabase_migration_042_product_variants.sql", "utf8");
await db.exec(migration042);
await db.exec(migration042);

const supplierNames = ["Marka 01", "Marka 02", "Marka 03", "Marka 04", "Marka 05", "Marka 06", "Marka 07", "Marka 08", "Marka 09", "IŞIK İplik"];
await db.query("insert into companies values ($1,'A',true),($2,'B',true),($3,'Kapali',false)", [COMPANY, OTHER, CLOSED]);
await db.query("insert into company_members(company_id,user_id,role) values ($1,$2,'admin'),($1,$3,'installer'),($4,$5,'admin'),($6,$7,'admin')",
    [COMPANY, ADMIN, INSTALLER, OTHER, OUTSIDER, CLOSED, CLOSED_ADMIN]);
// enforce_tenant_write tetikleyicisi oturum ister; tohum verisi yonetici kimligiyle eklenir.
await db.query("select set_config('test.uid',$1,false)", [ADMIN]);
for (const [i, name] of supplierNames.entries()) await db.query("insert into suppliers(id,company_id,name) values ($1,$2,$3)", [id(1000 + i), COMPANY, name]);
await db.query("insert into suppliers(id,company_id,name) values ($1,$2,'Çift Firma'),($3,$2,'çift  firma')", [id(1100), COMPANY, id(1101)]);
await db.query("insert into suppliers(id,company_id,name,deleted_at) values ($1,$2,'Silinmiş Firma',now())", [id(1102), COMPANY]);
await db.query("select set_config('test.uid',$1,false)", [OUTSIDER]);
await db.query("insert into suppliers(id,company_id,name) values ($1,$2,'Yabancı Firma')", [id(2000), OTHER]);
await db.query("select set_config('test.uid',$1,false)", [ADMIN]);
await db.query("insert into products(id,company_id,name,category,pricing_mode,unit_price,cost_price) values ($1,$2,'Mevcut Stor','stor','m2',999,500)", [id(3000), COMPANY]);

async function identity(user: string, role = "authenticated") {
    await db.exec("reset role");
    await db.query("select set_config('test.uid',$1,false)", [user]);
    await db.exec(`set role ${role}`);
}
async function rpc(rows: unknown[], company = COMPANY) {
    const res = await db.query<{ r: any }>("select public.import_supplier_products($1,$2::jsonb) r", [company, JSON.stringify(rows)]);
    return res.rows[0].r;
}
async function existing() {
    return {
        suppliers: (await db.query<any>("select id,name from suppliers where company_id=$1 and deleted_at is null", [COMPANY])).rows,
        products: (await db.query<any>("select id,name,category,pricing_mode,unit_price::float8 unit_price from products where company_id=$1 order by created_at,id", [COMPANY])).rows,
        prices: (await db.query<any>("select supplier_id,product_id,product_name,product_code,brand,collection_name,base_name,color_name,variant_code from supplier_product_prices where company_id=$1", [COMPANY])).rows,
    };
}
const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${table} where company_id=$1`, [COMPANY])).rows[0].n;

/** Ekranda acik tedarikci: "Marka 01". */
const SCREEN = id(1000);
const classify = (r: RawImportRow[], e: Awaited<ReturnType<typeof existing>>, supplier = SCREEN) => classifyImportRows(r, e, supplier);
const readRows = async (data: ArrayBuffer) => (await readImportWorkbook(data)).rows;

const col = (field: string) => IMPORT_COLUMNS.findIndex((c) => c.field === field) + 1;
const LEGACY_ORDER = ["supplier", "code", "name", "category", "pricing", "cost", "sale", "active"];

/** Sablonu indirip kullanicinin doldurdugu gibi satir yazar. */
async function excel(rows: unknown[][]) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildImportWorkbook(supplierNames));
    const ws = wb.getWorksheet("Ürünler")!;
    rows.forEach((row, r) => row.forEach((value, c) => { ws.getCell(r + 2, col(LEGACY_ORDER[c])).value = value as ExcelJS.CellValue; }));
    return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
// [tedarikci, kod, ad, kategori, birim, alis, satis, aktif]
const good = (s: number, n: number): unknown[] => [
    supplierNames[s], `00${s}${String(n).padStart(3, "0")}`, `Ürün ${s}-${n}`, "Tül", "Metretül",
    n % 2 ? "1.125,50" : 1125.5, n % 2 ? "1500,75" : 1500.75, n % 10 ? "" : "Hayır",
];
const bulk = supplierNames.flatMap((_, s) => Array.from({ length: 100 }, (_, n) => good(s, n + 1)));
const bad: Array<[unknown[], RegExp, "error" | "duplicate" | "review"]> = [
    [["Marka 01", "H1", "Hatalı birim", "Stor", "kilo", 10, 20], /Fiyatlama Tipi/, "error"],
    [["Marka 01", "H2", "Hatalı fiyat", "Stor", "Adet", "on lira", 20], /Alış Fiyatı/, "error"],
    [["Marka 01", "H3", "Negatif fiyat", "Stor", "Adet", 10, -1], /Satış Fiyatı negatif/, "error"],
    [["Marka 01", "H4", "Belirsiz fiyat", "Stor", "Adet", "1.250", 20], /belirsiz/, "error"],
    [["Bilinmeyen Marka", "H5", "Bilinmeyen", "Stor", "Adet", 10, 20], /bulunamadı/, "error"],
    [["Çift Firma", "H6", "Çift", "Stor", "Adet", 10, 20], /2 tedarikçi kaydıyla eşleşiyor/, "error"],
    [["Silinmiş Firma", "H7", "Silinmiş", "Stor", "Adet", 10, 20], /bulunamadı/, "error"],
    [["Yabancı Firma", "H8", "Yabancı", "Stor", "Adet", 10, 20], /bulunamadı/, "error"],
    [["Marka 01", "H9", "Kategorisiz", "Halı", "Adet", 10, 20], /Kategori tanınmıyor/, "error"],
    [["Marka 01", "H10", "", "Stor", "Adet", 10, 20], /Ürün Adı boş/, "error"],
    [["marka 01", "BASKA", "  ürün   0-1 ", "Tül", "Metretül", 1, 2], /aynı ürün \/ varyant 2\. satırda/, "duplicate"],
    [["Marka 01", "000001", "Kodu tekrar", "Tül", "Metretül", 1, 2], /aynı ürün kodu 2\. satırda/, "duplicate"],
    [["Marka 02", "R1", "Ürün 0-1", "Tül", "Metretül", 1, 2], /2\. satırda başka bir tedarikçi/, "review"],
];
const file = await excel([...bulk, ...bad.map((b) => b[0])]);

await t("fiyat ayrıştırma: boş = 0, Türkçe ondalık, binlik, belirsiz ve geçersiz", () => {
    for (const [input, value] of [["125,5", 125.5], ["1.234,56", 1234.56], ["125.50", 125.5], ["1250 TL", 1250], ["₺ 12,00", 12], [0.015, 0.02], ["0", 0], [0, 0]] as const) {
        assert.deepEqual(parsePrice(input), { value }, String(input));
    }
    for (const input of ["", "   ", null]) assert.deepEqual(parsePrice(input), { value: 0, empty: true });
    for (const input of ["1.250", "1,2,3", "12.34,5", "-5", -1, "0,001", "abc", "TL", Infinity]) assert.ok("error" in parsePrice(input), String(input));
});

await t("karşılaştırma anahtarı istemci ve sunucuda aynı", async () => {
    for (const s of ["IŞIK İplik", "  Çift   Firma ", "ŞÖĞÜT Âlâ", "ABC-001 x", "Ürün\tAdı"]) {
        const r = await db.query<{ k: string }>("select public.perdepro_import_key($1) k", [s]);
        assert.equal(r.rows[0].k, importKey(s), s);
    }
});

let rows: RawImportRow[] = [];
await t("1.013 satırlık tek dosya okunur, baştaki sıfırlar korunur", async () => {
    rows = (await readImportWorkbook(file)).rows;
    assert.equal(rows.length, 1013);
    assert.equal(rows[0].values.code, "000001");
    assert.deepEqual(rows[0].numericCodes, []);
});

await identity(ADMIN);
const preview = classify(rows, await existing());
await t("önizleme: 1.000 geçerli, 10 hatalı, 2 mükerrer, 1 incelenecek; satır no ve neden doğru", () => {
    const n = (s: string) => preview.filter((r) => r.status === s).length;
    assert.deepEqual([n("valid"), n("error"), n("duplicate"), n("review")], [1000, 10, 2, 1]);
    bad.forEach(([, pattern, status], i) => {
        const row = preview.find((r) => r.rowNumber === 1002 + i)!;
        assert.equal(row.status, status, `satır ${row.rowNumber}`);
        assert.match(row.reasons.join(" "), pattern);
    });
});

const send = (payload: ImportPayloadRow[]) => rpc(payload);
await t("aktarım: yalnızca 1.000 geçerli satır eklenir (çift tıklama dahil)", async () => {
    const started = Date.now();
    const [a, b] = await Promise.all([runImport(preview, send), runImport(preview, send)]);
    console.log(`      (iki eş zamanlı çağrı dizisi: ${Date.now() - started} ms)`);
    assert.equal(a.inserted + b.inserted, 1000);
    assert.equal(a.failed.length + b.failed.length, bad.length * 2 + 1000);
    assert.equal(await count("products"), 1001);
    assert.equal(await count("supplier_product_prices"), 1000);
});

await t("kayıtlı değerler: kod, ondalık fiyat, birim, aktiflik, bağlantı", async () => {
    const r = (await db.query<any>(`select x.product_code, x.unit_cost::text cost, x.product_category, p.unit_price::text sale, p.pricing_mode, p.min_area::int area, p.is_active
        from supplier_product_prices x join products p on p.id=x.product_id where x.product_name='Ürün 0-1'`)).rows[0];
    assert.deepEqual(r, { product_code: "000001", cost: "1125.50", product_category: "tul", sale: "1500.75", pricing_mode: "mtul", area: 2, is_active: true });
    assert.equal((await db.query<{ n: number }>("select count(*)::int n from products where not is_active")).rows[0].n, 100);
    assert.equal((await db.query<{ n: number }>("select count(*)::int n from supplier_product_prices where product_code like '00%' and length(product_code)=6")).rows[0].n, 1000);
});

await t("aynı dosya yeniden: 0 geçerli; önizleme atlansa da sunucu 0 ekler", async () => {
    const again = classify(rows, await existing());
    assert.equal(again.filter((r) => r.status === "valid").length, 0);
    assert.equal(again.filter((r) => r.status === "duplicate").length, 1002);
    assert.equal(again.filter((r) => r.status === "review").length, 1);
    const replay = await runImport(preview, send);
    assert.equal(replay.inserted, 0);
    assert.equal(await count("products"), 1001);
    assert.equal(await count("supplier_product_prices"), 1000);
});

await t("tedarikçi sütunu boşsa ekrandaki tedarikçi kullanılır; sorunlu satır dosyasına adı yazılır", async () => {
    const data = await readRows(await excel([
        ["", "B-001", "Boş tedarikçi ürünü", "Stor", "Adet", 5, 9],
        [null, "B-002", "Boş tedarikçi hatalı", "Stor", "kilo", 5, 9],
        ["Marka 03", "B-003", "Dolu tedarikçi ürünü", "Stor", "Adet", 5, 9],
    ]));
    const p = classify(data, await existing(), id(1006));
    assert.deepEqual(p.map((r) => r.status), ["valid", "error", "valid"]);
    assert.deepEqual(p.map((r) => r.payload?.supplier_id), [id(1006), undefined, id(1002)]);
    assert.equal(p[1].raw.supplier, "Marka 07");
    assert.equal(classify(data, await existing(), id(1102))[0].status, "error"); // silinmis tedarikci ekrani
    // ayni adli iki kayit: bos hucre secili kayda gider, dosyaya belirsiz ad yazilmaz
    const twin = classify(data, await existing(), id(1101));
    assert.equal(twin[0].payload?.supplier_id, id(1101));
    assert.equal(twin[1].raw.supplier, null);
    assert.equal((await runImport(p, send)).inserted, 2);
    assert.equal((await db.query<any>("select supplier_id from supplier_product_prices where product_code='B-001'")).rows[0].supplier_id, id(1006));
});

await t("boş fiyatlar tekli formdaki gibi 0 kaydedilir; yalnız Tedarikçi + zorunlu sütunlar yeter", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Liste");
    ws.addRow(["Ürün Adı", "Kategori", "Fiyatlama Tipi", "Üretici"]);
    ws.addRow(["Fiyatsız ürün", "Fon", "Adet", "Bir Marka"]);
    const read = await readImportWorkbook((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    assert.deepEqual(read.ignoredColumns, ["Üretici"]);
    const p = classify(read.rows, await existing());
    assert.equal(p[0].status, "valid");
    assert.match(p[0].notes.join(" "), /alış ve satış fiyatı 0/);
    assert.equal((await runImport(p, send)).inserted, 1);
    const r = (await db.query<any>(`select x.supplier_id, x.unit_cost::float8 c, p.unit_price::float8 s, p.cost_price::float8 pc
        from supplier_product_prices x join products p on p.id=x.product_id where x.product_name='Fiyatsız ürün'`)).rows[0];
    assert.deepEqual(r, { supplier_id: SCREEN, c: 0, s: 0, pc: 0 });
});

await t("başka tedarikçideki aynı ad otomatik bağlanmaz: incelemeye ayrılır, sunucu da eklemez", async () => {
    const before = [await count("products"), await count("supplier_product_prices")];
    const p = classify(await readRows(await excel([
        ["Marka 02", "0007", "MEVCUT STOR", "Zebra", "Adet", 1, 2], // yalniz urun karti (tedarikcisiz)
        ["Marka 02", "0008", "ürün 0-1", "Stor", "m²", 1, 2], // baska tedarikcide kayitli
    ])), await existing());
    assert.deepEqual(p.map((r) => r.status), ["review", "review"]);
    assert.match(p[0].reasons[0], /tedarikçi bağlantısı olmayan/);
    assert.match(p[1].reasons[0], /Marka 01/);
    const result = await rpc([
        { row: 2, supplier_id: id(1001), code: "0007", name: "MEVCUT STOR", category: "zebra", pricing_mode: "adet", cost_price: 1, unit_price: 2 },
        { row: 3, supplier_id: id(1001), code: "0008", name: "ürün 0-1", category: "stor", pricing_mode: "m2", cost_price: 1, unit_price: 2 },
        { row: 4, supplier_id: id(1001), name: "Aynı istekte ortak ad", category: "stor", pricing_mode: "m2" },
        { row: 5, supplier_id: id(1002), name: "Aynı istekte ortak ad", category: "stor", pricing_mode: "m2" },
    ]);
    assert.deepEqual(result.map((r: any) => r.status), ["review", "review", "inserted", "review"]);
    assert.deepEqual([await count("products"), await count("supplier_product_prices")], [before[0] + 1, before[1] + 1]);
    const card = (await db.query<any>("select name,category,pricing_mode,unit_price::int u,cost_price::int c from products where id=$1", [id(3000)])).rows[0];
    assert.deepEqual(card, { name: "Mevcut Stor", category: "stor", pricing_mode: "m2", u: 999, c: 500 });
});

await t("tekli ürün ekleme (ürün + fiyat insert, kodsuz, boş fiyat) çalışır; aktarım onu mükerrer / incelenecek sayar", async () => {
    const p = (await db.query<{ id: string }>("insert into products(company_id,name,category,pricing_mode,unit_price,cost_price,min_area,is_active) values ($1,'Tekli Ürün','stor','m2',0,0,2,true) returning id", [COMPANY])).rows[0];
    await db.query("insert into supplier_product_prices(company_id,supplier_id,product_name,product_category,unit_cost,currency) values ($1,$2,'Tekli Ürün','stor',0,'TRY')", [COMPANY, SCREEN]);
    assert.ok(p.id);
    const again = classify(await readRows(await excel([
        ["", "", "tekli ürün", "Stor", "m²", 1, 2],
        ["Marka 02", "", "Tekli Ürün", "Stor", "m²", 1, 2],
    ])), await existing());
    assert.deepEqual(again.map((r) => r.status), ["duplicate", "review"]);
});

const payload = (over: Partial<Record<string, unknown>> = {}) =>
    ({ row: 2, supplier_id: id(1000), code: "Z1", name: "Sunucu testi", category: "stor", pricing_mode: "m2", cost_price: 10, unit_price: 20, is_active: true, ...over });

await t("sunucu doğrulaması: yabancı/silinmiş tedarikçi, geçersiz alanlar, kayıtlı kod", async () => {
    const before = await count("supplier_product_prices");
    const result = await rpc([
        payload({ row: 2, supplier_id: id(2000) }),
        payload({ row: 3, supplier_id: id(1102) }),
        payload({ row: 4, pricing_mode: "kg" }),
        payload({ row: 5, cost_price: -1 }),
        payload({ row: 6, unit_price: "NaN" }),
        payload({ row: 7, category: "hali" }),
        payload({ row: 8, name: "  " }),
        payload({ row: 9, supplier_id: "bozuk" }),
        payload({ row: 10, code: "000001" }),
        payload({ row: 11 }),
    ]);
    assert.deepEqual(result.map((r: any) => r.status), ["error", "error", "error", "error", "error", "error", "error", "error", "duplicate", "inserted"]);
    assert.equal(await count("supplier_product_prices"), before + 1);
});

await t("satır içi hata o satırın ürün kartını da geri alır", async () => {
    await db.exec("reset role");
    await db.exec("alter table supplier_product_prices add constraint test_block check (product_code is distinct from 'PATLA')");
    await identity(ADMIN);
    const before = await count("products");
    const result = await rpc([payload({ row: 2, code: "PATLA", name: "Yarım kalmasın" })]);
    assert.equal(result[0].status, "error");
    assert.equal(await count("products"), before);
    await db.exec("reset role; alter table supplier_product_prices drop constraint test_block");
});

await t("yetki: anon, başka firma, montajcı, salt-okunur firma ve büyük istek reddedilir", async () => {
    await identity("", "anon");
    await assert.rejects(rpc([payload()]), /permission denied/);
    for (const user of [OUTSIDER, INSTALLER, ""]) {
        await identity(user);
        await assert.rejects(rpc([payload({ code: "Y1", name: "Yetkisiz" })]), /yetkiniz yok|Oturum gerekli/);
    }
    await identity(CLOSED_ADMIN);
    await assert.rejects(rpc([payload()], CLOSED), /salt-okunur/);
    await identity(ADMIN);
    await assert.rejects(rpc([payload()], OTHER), /yetkiniz yok/);
    await assert.rejects(rpc(Array.from({ length: 501 }, () => payload())), /500/);
});

await t("yarıda kesilen aktarım: kalan satırlar bildirilir, yeniden yükleme tamamlar", async () => {
    const data = await readRows(await excel(Array.from({ length: 450 }, (_, n) => good(1, 500 + n))));
    const first = classify(data, await existing());
    let calls = 0;
    const partial = await runImport(first, async (p) => {
        if (++calls === 2) throw new Error("Failed to fetch");
        return rpc(p);
    });
    assert.deepEqual([partial.inserted, partial.failed.length], [200, 250]);
    assert.match(partial.failed[0].reason, /Failed to fetch.*yeniden yükleyin/);
    const retry = classify(data, await existing());
    assert.equal((await runImport(retry, send)).inserted, 250);
});

await t("sorunlu satır dosyası düzeltilip yeniden yüklenebilir", async () => {
    const broken = classify(await readRows(await excel([["Marka 04", "000777", "Düzeltilecek", "Stor", "kilo", "12,5", 20]])), await existing());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildImportWorkbook(supplierNames, broken.map((r) => ({ raw: r.raw, reason: r.reasons.join(" ") }))));
    const ws = wb.getWorksheet("Ürünler")!;
    assert.match(String(ws.getCell(2, IMPORT_COLUMNS.length + 1).value), /Fiyatlama Tipi/);
    ws.getCell(2, col("pricing")).value = "Adet";
    const fixed = classify(await readRows((await wb.xlsx.writeBuffer()) as ArrayBuffer), await existing());
    assert.equal((await runImport(fixed, send)).inserted, 1);
    assert.equal((await db.query<any>("select product_code from supplier_product_prices where product_name='Düzeltilecek'")).rows[0].product_code, "000777");
});

await t("dosya hataları ve sayı biçimli kod", async () => {
    await assert.rejects(readImportWorkbook(new TextEncoder().encode("bu excel degil").buffer as ArrayBuffer), /Geçerli bir \.xlsx/);
    await assert.rejects(readImportWorkbook(await excel([])), /ürün satırı yok/);
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Sayfa1").addRow(["Ürün Adı", "Kategori", "Alış Fiyatı"]);
    await assert.rejects(readImportWorkbook((await wb.xlsx.writeBuffer()) as ArrayBuffer), /Zorunlu sütun eksik/);
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(await excel([["Marka 01", 42, "Biçimli", "Stor", "Adet", 1, 2], ["Marka 01", 43, "Biçimsiz", "Stor", "Adet", { formula: "1+1", result: 2 }, 3]]));
    const ws = wb2.getWorksheet("Ürünler")!;
    ws.getCell(2, col("code")).style = { numFmt: "00000" };
    ws.getCell(3, col("code")).style = {};
    const read = await readRows((await wb2.xlsx.writeBuffer()) as ArrayBuffer);
    assert.deepEqual([read[0].values.code, read[0].numericCodes], ["00042", []]);
    assert.deepEqual([read[1].values.code, read[1].numericCodes, read[1].values.cost], ["43", ["code"], 2]);
});

await t("şablon: kod sütunu metin biçiminde, başlık stili veri hücrelerine taşmaz", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildImportWorkbook(supplierNames));
    const ws = wb.getWorksheet("Ürünler")!;
    assert.deepEqual(wb.worksheets.map((s) => s.name), ["Ürünler", "Açıklama", "Tedarikçiler"]);
    assert.deepEqual((ws.getRow(1).values as string[]).slice(1), IMPORT_COLUMNS.map((c) => c.header + (c.required ? " *" : "")));
    for (const field of ["supplier", "brand", "collection", "code", "name", "color", "variantCode"]) {
        for (const r of [2, 500, 2001]) assert.equal(ws.getCell(r, col(field)).numFmt, "@", `${field} ${r}`);
    }
    const cell = ws.getCell(2, col("code"));
    assert.ok(!cell.font?.bold);
    assert.equal((cell.fill as { pattern?: string } | undefined)?.pattern === "solid", false);
    assert.equal(ws.getCell(2, col("category")).dataValidation?.type, "list");
});

// ---------- Marka / kartela / varyant (042) ----------
const VARIANT_SUPPLIER = id(1007); // "Marka 08": bu testler icin temiz tedarikci
await db.exec("reset role");
await db.exec(`delete from supplier_product_prices where supplier_id='${VARIANT_SUPPLIER}';
    delete from products where company_id='${COMPANY}' and name like 'Ürün 7-%'`);
await identity(ADMIN);

/** Yeni sablonun basliklariyla satir yazar. */
async function variantExcel(list: Array<Record<string, unknown>>) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildImportWorkbook(supplierNames));
    const ws = wb.getWorksheet("Ürünler")!;
    list.forEach((row, r) => Object.entries({ category: "Stor", pricing: "m²", cost: 100, sale: 150, ...row })
        .forEach(([field, value]) => { ws.getCell(r + 2, col(field)).value = value as ExcelJS.CellValue; }));
    return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
const KARTELA = (k: number) => `Kartela ${String(k).padStart(2, "0")}`;
const PRODUCTS = ["Mat Stor", "Screen Stor", "Blackout Stor", "Zebra Soft", "Tül Keten"];
const variants = Array.from({ length: 10 }, (_, k) => PRODUCTS.flatMap((name, p) => Array.from({ length: 20 }, (_, c) => ({
    collection: KARTELA(k + 1), code: `0${k}${p}`, name, color: `Renk ${c + 1}`, variantCode: String(c + 1).padStart(3, "0"), cost: 100 + c,
})))).flat();
const variantRows = await readRows(await variantExcel(variants));
let variantPreview: ReturnType<typeof classify> = [];

await t("tek tedarikçi, 10 kartela, 1.000 varyant: tümü geçerli; kartelaya göre gruplanır", async () => {
    variantPreview = classify(variantRows, await existing(), VARIANT_SUPPLIER);
    assert.equal(variantPreview.filter((r) => r.status === "valid").length, 1000, variantPreview.find((r) => r.status !== "valid")?.reasons.join(" "));
    const groups = groupByCollection(variantPreview);
    assert.equal(groups.length, 10);
    for (const g of groups) {
        assert.deepEqual([g.rows, g.valid, g.products.length], [100, 100, 5]);
        assert.ok(g.products.every((p) => p.variants === 20));
    }
    const started = Date.now();
    assert.equal((await runImport(variantPreview, send)).inserted, 1000);
    console.log(`      (1.000 varyant: ${Date.now() - started} ms)`);
});

await t("Mat Stor'un 20 rengi ayrı ürün ve ayrı seçilebilir adla kaydedilir; kodlardaki sıfırlar korunur", async () => {
    const r = (await db.query<any>(`select p.id, p.name, x.color_name, x.variant_code, x.product_code, x.base_name, x.collection_name, x.unit_cost::int cost
        from supplier_product_prices x join products p on p.id=x.product_id
        where x.supplier_id=$1 and x.collection_name='Kartela 01' and x.base_name='Mat Stor' order by x.variant_code`, [VARIANT_SUPPLIER])).rows;
    assert.equal(r.length, 20);
    assert.equal(new Set(r.map((x) => x.id)).size, 20);
    assert.equal(new Set(r.map((x) => x.name)).size, 20);
    assert.equal(r[0].name, "Mat Stor · Renk 1 · Kod 001 · Kartela: Kartela 01");
    assert.deepEqual([r[0].variant_code, r[0].product_code, r[19].variant_code, r[0].cost, r[19].cost], ["001", "000", "020", 100, 119]);
    const all = (await db.query<any>("select count(*)::int n, count(distinct product_name)::int d, count(distinct product_id)::int p from supplier_product_prices where supplier_id=$1", [VARIANT_SUPPLIER])).rows[0];
    assert.deepEqual(all, { n: 1000, d: 1000, p: 1000 });
});

await t("aynı varyant dosyası yeniden: 1.000 mükerrer; sunucuya zorla gönderilse de 0 yeni kayıt", async () => {
    const again = classify(variantRows, await existing(), VARIANT_SUPPLIER);
    assert.equal(again.filter((r) => r.status === "duplicate").length, 1000);
    const before = [await count("products"), await count("supplier_product_prices")];
    assert.equal((await runImport(variantPreview, send)).inserted, 0);
    assert.deepEqual([await count("products"), await count("supplier_product_prices")], before);
});

await t("belirsiz eşleşmeler satır numarasıyla incelemeye ayrılır; marka farkı ayrı ürün sayılır", async () => {
    const before = await count("supplier_product_prices");
    const p = classify(await readRows(await variantExcel([
        { collection: KARTELA(1), name: "Mat Stor" },                                              // 2: renk/kod yok
        { collection: KARTELA(1), name: "Mat Stor", color: "Başka", variantCode: "001" },           // 3: ayni kod, farkli renk
        { collection: KARTELA(1), name: "Mat Stor", color: "Renk 1" },                              // 4: ayni renk, kodsuz
        { name: "Mat Stor", color: "Renk 1", variantCode: "001" },                                  // 5: kartelasiz
        { collection: KARTELA(1), name: "Yeni Ürün", color: "Renk 1", code: "000" },                // 6: urun kodu baska urunde
        { collection: KARTELA(1), name: "Mat Stor", color: "Renk 21", variantCode: "021", code: "000" }, // 7: yeni kardes varyant
        { brand: "Alfa", name: "Marka Ürünü" },                                                    // 8
        { brand: "Beta", name: "Marka Ürünü" },                                                    // 9: ayri marka
        { name: "Marka Ürünü" },                                                                   // 10: markasi belirsiz
        { brand: "ALFA", name: "marka ürünü" },                                                    // 11: dosyada tekrar
        { collection: "Kartela 11", name: "Mat Stor", color: "Renk 1", variantCode: "001" },        // 12: ayri kartela
    ])), await existing(), VARIANT_SUPPLIER);
    assert.deepEqual(p.map((r) => r.status), ["review", "review", "review", "review", "review", "valid", "valid", "valid", "review", "duplicate", "valid"],
        p.map((r) => `${r.rowNumber} ${r.status} ${r.reasons.join(" ")}`).join("\n"));
    assert.match(p[8].reasons.join(" "), /8\. satırdaki ürünle/);
    assert.match(p[9].reasons.join(" "), /8\. satırda var/);
    assert.equal((await runImport(p, send)).inserted, 4);
    assert.equal(await count("supplier_product_prices"), before + 4);
});

await t("eski şablon (marka / kartela / renk sütunları yok) aynen çalışır", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Ürünler");
    ws.addRow(["Tedarikçi", "Ürün Kodu", "Ürün Adı *", "Kategori *", "Fiyatlama Tipi *", "Alış Fiyatı", "Satış Fiyatı", "Aktif"]);
    ws.addRow(["", "00099", "Eski Şablon Ürünü", "Stor", "m²", "10", "20", "Evet"]);
    const data = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
    const read = await readImportWorkbook(data);
    assert.deepEqual(read.ignoredColumns, []);
    const p = classify(read.rows, await existing(), VARIANT_SUPPLIER);
    assert.equal((await runImport(p, send)).inserted, 1);
    const r = (await db.query<any>("select product_name, base_name, product_code, brand, collection_name, color_name, variant_code from supplier_product_prices where product_code='00099'")).rows[0];
    assert.deepEqual(r, { product_name: "Eski Şablon Ürünü", base_name: "Eski Şablon Ürünü", product_code: "00099", brand: null, collection_name: null, color_name: null, variant_code: null });
    assert.equal(classify(read.rows, await existing(), VARIANT_SUPPLIER)[0].status, "duplicate");
});

await t("istemci ve sunucu aynı sınıflandırmayı yapar (600 karışık satır)", async () => {
    let seed = 41;
    const pick = <T,>(list: T[]) => list[(seed = (seed * 48271) % 2147483647) % list.length];
    const totals: Record<string, number> = {};
    for (let round = 0; round < 4; round++) {
        const raw: RawImportRow[] = Array.from({ length: 150 }, (_, i) => ({ rowNumber: i + 2, values: {
            supplier: pick(["Marka 08", "Marka 09"]), brand: pick(["", "", "A", "B"]), collection: pick(["", "K1", "K2"]),
            code: pick(["", "", "c1", `c${round}`]), name: pick([`Fuzz ${round}`, `fuzz ${round} b`, `Fuzz ${round} c`]),
            color: pick(["", "Gri", "GRİ", "Bej"]), variantCode: pick(["", "01", "02", `${round}`]),
            category: "Stor", pricing: "Adet", cost: 1, sale: 2, active: "" } }));
        const client = classify(raw, await existing());
        const server = await rpc(raw.map((r) => ({ row: r.rowNumber, supplier_id: r.values.supplier === "Marka 08" ? id(1007) : id(1008),
            brand: r.values.brand, collection: r.values.collection, code: r.values.code, name: r.values.name, color: r.values.color,
            variant_code: r.values.variantCode, category: "stor", pricing_mode: "adet", cost_price: 1, unit_price: 2 })));
        client.forEach((c, i) => {
            const expected = c.status === "valid" ? "inserted" : c.status;
            assert.equal(server[i].status, expected, `tur ${round} satır ${c.rowNumber}: ${JSON.stringify(raw[i].values)} istemci=${c.status} ${c.reasons.join(" ")}`);
            totals[expected] = (totals[expected] ?? 0) + 1;
        });
    }
    console.log("      dağılım:", JSON.stringify(totals));
    assert.ok(totals.inserted > 20 && totals.duplicate > 5 && totals.review > 20);
});

await t("geri alma betiği fonksiyonu kaldırır, veriyi korur", async () => {
    await db.exec("reset role");
    const before = await count("supplier_product_prices");
    await db.exec(fs.readFileSync("supabase_migration_042_rollback.sql", "utf8"));
    await db.exec(fs.readFileSync("supabase_migration_041_rollback.sql", "utf8"));
    assert.equal((await db.query<any>("select to_regprocedure('public.import_supplier_products(uuid,jsonb)') f")).rows[0].f, null);
    assert.equal(await count("supplier_product_prices"), before);
});

console.log(`\n${checks} kontrol geçti.`);
await db.close();
