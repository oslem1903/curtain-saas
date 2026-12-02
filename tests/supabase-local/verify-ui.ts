// "Excel'den Yükle" butonunun gorunurlugu: gercek uygulama + gercek yerel oturumlar (Chromium).
// verify.ts calistirildiktan sonra, ayni ortam degiskenleriyle:  npx tsx tests/supabase-local/verify-ui.ts
// Yerel adres disindaki tum ag istekleri engellenir; .env dosyalari okunmaz.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Locator, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import { createServer } from "vite";
import { buildImportWorkbook } from "../../src/utils/productImportExcel.ts";

const env = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} tanimli degil`); return v; };
const URL_ = env("LOCAL_SUPABASE_URL");
const LOCAL = /^(http|ws):\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;
if (!LOCAL.test(URL_ + "/")) throw new Error("Bu betik yalnizca yerel Supabase'de calisir.");
const PASSWORD = "Yerel-Test-041!"; // verify.ts ile ayni, yalnizca yerel hesaplar
const company = (n: number) => `04100000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const A = company(1), EXPIRED = company(2), READONLY = company(3), LAPSED = company(4), UI = company(5);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qa041-ui-"));
const psqlBin = path.join(process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin", process.platform === "win32" ? "psql.exe" : "psql");
function sql(text: string) {
    const file = path.join(tmp, "q.sql");
    fs.writeFileSync(file, text);
    return execFileSync(psqlBin, ["-h", "127.0.0.1", "-p", env("LOCAL_DB_PORT"), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-At", "-f", file],
        { env: { ...process.env, PGPASSWORD: "postgres", PGCLIENTENCODING: "UTF8" }, encoding: "utf8" }).trim();
}

// Excel aktarimi varsayilan kapalidir; bu senaryolar icin test firmalarinda sunucu ayari acilir.
sql(`update public.companies set enabled_modules = coalesce(nullif(enabled_modules,'{}'), array['admin','measurements','orders','customers','appointments','suppliers','installation','collections']) || array['product_import']
     where id in ('${A}','${EXPIRED}','${READONLY}','${LAPSED}','${UI}') and not coalesce('product_import' = any(enabled_modules), false);`);
// Hazirlik: pasiflestirilen yoneticiyi geri ac; yazma hakki kapali firmalarda goruntulenecek bir urun olsun.
sql(`update public.company_members set is_active=true where user_id=(select id from auth.users where email='ekip@qa041.test');`);
for (const [id, restore] of [
    [EXPIRED, "plan_status='expired', trial_ends_at=now()-interval '1 day'"],
    [LAPSED, "plan_status='active', license_expires_at=now()-interval '1 day'"],
    [READONLY, "read_only=true"],
] as const) {
    sql(`update public.companies set plan_status='trial', trial_ends_at=now()+interval '1 day', read_only=false where id='${id}';
         insert into public.supplier_product_prices(company_id,supplier_id,product_name,product_category,unit_cost,currency)
           select '${id}', s.id, 'Goruntulenecek Urun','stor',10,'TRY' from public.suppliers s where s.company_id='${id}' order by s.name limit 1
           on conflict do nothing;
         update public.companies set ${restore} where id='${id}';`);
}

process.env.VITE_SUPABASE_URL = URL_;
process.env.VITE_SUPABASE_ANON_KEY = env("LOCAL_ANON_KEY");
process.env.VITE_SUPABASE_URI = URL_;
const server = await createServer({ envDir: tmp, server: { port: 58400, strictPort: true, host: "127.0.0.1" }, logLevel: "error" });
await server.listen();
const APP = "http://127.0.0.1:58400/";
// Paketle gelen surum indirili degilse kurulu bir Chromium yolu verilebilir.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const blocked: string[] = [];
const RUN = Date.now().toString(36); // tekrar calistirmada urun adlari cakismasin
let passed = 0, failed = 0;
{ // Vite ilk acilista bagimliliklari hazirlar; testlerin zaman asimina sayilmasin.
    const warm = await browser.newPage();
    await warm.goto(APP + "#/login", { timeout: 180000 });
    await warm.locator('input[type="email"]').waitFor({ timeout: 180000 });
    await warm.close();
}

async function session(email: string, run: (page: Page) => Promise<void>) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.route("**/*", (route) => {
        const url = route.request().url();
        if (LOCAL.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
        blocked.push(new URL(url).host);
        return route.abort();
    });
    // Hesap basina sabit cihaz kimligi: tekrar calistirmalar firmanin cihaz sinirini tuketmesin.
    await context.addInitScript((id) => localStorage.setItem("curtain_saas_device_id", id), `qa041-ui-${email.split("@")[0]}`);
    const page = await context.newPage();
    try {
        await page.goto(APP + "#/login");
        await page.locator('input[type="email"]').fill(email);
        await page.locator('input[type="password"]').fill(PASSWORD);
        await page.getByRole("button", { name: /Giriş Yap/ }).click();
        await page.waitForFunction(() => !location.hash.startsWith("#/login"), undefined, { timeout: 60000 });
        await page.waitForTimeout(1500);
        await run(page);
    } finally { await context.close(); }
}
async function t(name: string, fn: () => Promise<void>) {
    try { await fn(); passed++; console.log("  PASS " + name); }
    catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e as Error).message).split("\n").slice(0, 5).join("\n       ")); }
}
const excelButton = (page: Page) => page.getByRole("button", { name: "Excel'den Yükle" });
async function openProducts(page: Page) {
    await page.goto(APP + "#/suppliers");
    await page.getByRole("button", { name: "Ürünler", exact: true }).first().click({ timeout: 30000 });
    await page.getByRole("heading", { name: /^Fiyat Listesi/ }).waitFor();
    await page.locator(".supplier-detail-overlay p.font-bold").first().waitFor(); // urunler yuklendi
    await page.waitForTimeout(1000);
}

for (const [label, email] of [["firma sahibi", "sahip@qa041.test"], ["yonetici (sahip degil)", "ekip@qa041.test"]] as const) {
    await t(`${label}: buton gorunur, pencere acilir, 25 urun aktarilir`, () => session(email, async (page) => {
        await page.goto(APP + "#/suppliers");
        await page.getByRole("button", { name: "Ürünler", exact: true }).first().click({ timeout: 30000 });
        await excelButton(page).click();
        const dialog = page.getByRole("dialog", { name: "Excel'den Ürün Yükle" });
        await dialog.waitFor();
        const prefix = `${email.split("@")[0]}-${RUN}-`;
        const data = await buildImportWorkbook([], Array.from({ length: 25 }, (_, n) => ({ raw: {
            supplier: null, code: `00${prefix}${n}`, name: `Arayuz ${prefix} ${n}`, category: "Stor", pricing: "Adet", cost: "1,5", sale: "3", active: "" } })));
        await dialog.locator('input[type="file"]').setInputFiles({ name: "ui.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(data) });
        await dialog.getByRole("button", { name: "Geçerli Ürünleri Aktar (25)" }).click({ timeout: 30000 });
        await dialog.getByText("Eklenen ürün").waitFor({ timeout: 30000 });
        assert.equal(sql(`select count(*) from public.supplier_product_prices where company_id='${A}' and product_code like '00${prefix}%';`), "25");
        await page.getByText(`Arayuz ${prefix} 0`, { exact: true }).waitFor(); // liste yenilendi
    }));
}
await t("muhasebe: tedarikci ve urunleri gorur, Excel butonu yok", () => session("muhasebe@qa041.test", async (page) => {
    await openProducts(page);
    assert.ok(await page.locator(".supplier-detail-overlay p.font-bold").count() > 0);
    assert.equal(await excelButton(page).count(), 0);
    assert.equal(await page.getByRole("dialog", { name: "Excel'den Ürün Yükle" }).count(), 0);
}));
await t("montajci: Tedarikciler sayfasi acilmaz, Excel butonu yok", () => session("montajci@qa041.test", async (page) => {
    await page.goto(APP + "#/suppliers");
    await page.waitForTimeout(4000);
    assert.equal(await page.getByRole("heading", { name: "Tedarikçiler", exact: true }).count(), 0);
    assert.equal(await excelButton(page).count(), 0);
    console.log("       yonlendirildigi adres: " + new URL(page.url()).hash);
}));
for (const [label, email] of [["suresi dolmus deneme", "dolmus@qa041.test"], ["lisansi bitmis", "lisans@qa041.test"], ["salt-okunur firma", "baska@qa041.test"]] as const) {
    await t(`${label}: urunler goruntulenir, Excel butonu yok`, () => session(email, async (page) => {
        await openProducts(page);
        await page.getByText("Goruntulenecek Urun", { exact: true }).waitFor();
        assert.equal(await excelButton(page).count(), 0);
    }));
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const upload = async (dialog: Locator, data: ArrayBuffer) => {
    // Aktarimdan sonra liste yenilenirken dosya secimi kapalidir; acilmasi beklenir.
    await dialog.locator('input[type="file"]:enabled').waitFor({ timeout: 60000 });
    await dialog.locator('input[type="file"]').setInputFiles({ name: "ui.xlsx", mimeType: XLSX, buffer: Buffer.from(data) });
};
const uiCounts = () => sql(`select (select count(*) from public.products where company_id='${UI}') || '/' || (select count(*) from public.supplier_product_prices where company_id='${UI}');`);

await t("Solo sahibi: tek tedarikci, 10 kartela, 1.000 varyant; gruplama, aktarim, ayni dosya 0, eski sablon, sipariste 20 renk", () => session("arayuz@qa041.test", async (page) => {
    assert.equal(sql(`select package_code || '/' || (created_at >= (select enforce_from from public.module_enforcement where id=1)) from public.companies where id='${UI}';`), "solo/true");
    assert.equal(uiCounts(), "0/0", "arayuz firmasi bos olmali (ortami sifirlayin)");
    const products = ["Mat Stor", "Screen Stor", "Blackout Stor", "Zebra Soft", "Tul Keten"];
    const data = await buildImportWorkbook([], Array.from({ length: 10 }, (_, k) => products.flatMap((name, p) => Array.from({ length: 20 }, (_, c) => ({ raw: {
        supplier: null, brand: "", collection: `Kartela ${String(k + 1).padStart(2, "0")}`, code: `0${k}${p}`, name, color: `Renk ${c + 1}`,
        variantCode: String(c + 1).padStart(3, "0"), category: "Stor", pricing: "m²", cost: 100 + c, sale: 200 + c, active: "" } })))).flat());
    await page.goto(APP + "#/suppliers");
    await page.getByRole("button", { name: "Ürünler", exact: true }).first().click({ timeout: 30000 });
    await excelButton(page).click();
    const dialog = page.getByRole("dialog", { name: "Excel'den Ürün Yükle" });
    await upload(dialog, data);
    await dialog.getByRole("heading", { name: "Kartelalar (10)" }).waitFor({ timeout: 60000 });
    assert.equal(await dialog.getByText("5 ürün, 100 varyant satırı (100 geçerli)").count(), 10);
    await dialog.locator("summary").first().click();
    await dialog.getByText("Mat Stor: 20 varyant (20 geçerli)").first().waitFor();
    const started = Date.now();
    await dialog.getByRole("button", { name: "Geçerli Ürünleri Aktar (1000)" }).click();
    await dialog.getByText("Eklenen ürün").waitFor({ timeout: 60000 });
    console.log(`       1.000 varyant arayuzden: ${Date.now() - started} ms`);
    assert.equal(uiCounts(), "1000/1000");
    assert.equal(sql(`select count(*) || '/' || count(distinct product_id) || '/' || count(distinct product_name) || '/' || min(variant_code) || '/' || max(variant_code)
        from public.supplier_product_prices where company_id='${UI}' and collection_name='Kartela 01' and base_name='Mat Stor';`), "20/20/20/001/020");
    await page.getByText("Kartela: Kartela 01 · Renk: Renk 1 · Varyant kodu: 001 · Kod: 000", { exact: true }).waitFor();

    await upload(dialog, data);
    const none = dialog.getByRole("button", { name: "Geçerli Ürünleri Aktar (0)" });
    await none.waitFor({ timeout: 60000 });
    assert.equal(await none.isDisabled(), true);
    assert.equal(uiCounts(), "1000/1000");

    const old = new ExcelJS.Workbook();
    const ws = old.addWorksheet("Ürünler");
    ws.addRow(["Tedarikçi", "Ürün Kodu", "Ürün Adı *", "Kategori *", "Fiyatlama Tipi *", "Alış Fiyatı", "Satış Fiyatı", "Aktif"]);
    ws.addRow(["", "00099", "Eski Sablon Urunu", "Stor", "m²", "10", "20", "Evet"]);
    await upload(dialog, (await old.xlsx.writeBuffer()) as ArrayBuffer);
    await dialog.getByRole("button", { name: "Geçerli Ürünleri Aktar (1)" }).click({ timeout: 30000 });
    await dialog.getByText("Eklenen ürün").waitFor({ timeout: 30000 });
    assert.equal(uiCounts(), "1001/1001");

    // Siparis ekraninda renkler ayirt edilir ve secilen rengin alis fiyati gelir.
    await page.goto(APP + "#/orders/new");
    const select = page.locator("select").filter({ has: page.locator("option", { hasText: "Mat Stor · Renk 1 · Kod 001 · Kartela: Kartela 01" }) }).first();
    await select.waitFor({ timeout: 60000 });
    const options = await select.locator("option").evaluateAll((list) => list.map((o) => ({ value: (o as HTMLOptionElement).value, label: o.textContent ?? "" })));
    const matStor = options.filter((o) => o.label.startsWith("Mat Stor · ") && o.label.includes("Kartela: Kartela 01"));
    assert.equal(matStor.length, 20);
    assert.equal(new Set(matStor.map((o) => o.label)).size, 20);
    const chosen = matStor.find((o) => o.label.startsWith("Mat Stor · Renk 15 · Kod 015"))!;
    await select.selectOption(chosen.value);
    await page.waitForFunction(() => (document.querySelector('input[placeholder="Alış maliyeti"]') as HTMLInputElement | null)?.value === "114", undefined, { timeout: 15000 });
    console.log("       siparis ekrani: 20 Mat Stor rengi; Renk 15 secilince alis maliyeti 114");
}));

await t("Solo siparis (1.0.24 duzeltmesi): muhasebesiz firmada olusturulur; secilen rengin alis fiyati olusturma ve duzenlemede dogru", () => session("arayuz@qa041.test", async (page) => {
    assert.equal(sql(`select ('accounting' = any(enabled_modules))::text || '/' || package_code from public.companies where id='${UI}';`), "false/solo");
    // Sunucu bu firmaya fatura yazdirmaz: siparisin kaydolmasi, faturanin gercekten atlandigini gosterir.
    assert.throws(() => sql(`set request.jwt.claim.sub = '${sql("select id from auth.users where email='arayuz@qa041.test';")}';
        set request.jwt.claims = '{"sub":"${sql("select id from auth.users where email='arayuz@qa041.test';")}","role":"authenticated"}';
        set role authenticated; insert into public.invoices(company_id, invoice_type) values ('${UI}', 'sales');`), /PERDEPRO_MODULE_NOT_IN_PACKAGE/);
    const dialogs: string[] = [];
    page.on("dialog", (d) => { dialogs.push(d.message()); void d.accept(); });
    const serverErrors: string[] = [];
    page.on("response", async (r) => { if (r.status() >= 400 && /\/(orders|order_items|order_payment_plans|order_installments|payments|installation_jobs|employees|company_members|suppliers|products|invoices|supplier_product_prices|rpc\/record_invoice_save)\b/.test(r.url())) serverErrors.push(`${r.status()} ${r.url().split("/rest/v1/")[1]?.slice(0, 120)}`); });
    const variant = (n: number) => sql(`select p.id || '|' || p.name from public.products p where p.company_id='${UI}' and p.name like 'Mat Stor · Renk ${n} · Kod % · Kartela: Kartela 01';`).split("|");
    const [id1] = variant(1), [id15, name15] = variant(15), [id7, name7] = variant(7), [id20, name20] = variant(20);
    const cost = page.locator('input[placeholder="Alış maliyeti"]').first();
    const expectValue = async (input: Locator, value: string) => {
        for (let i = 0; i < 150; i++) { if ((await input.inputValue()) === value) return; await page.waitForTimeout(100); }
        assert.equal(await input.inputValue(), value);
    };

    // ---------- Olusturma ----------
    await page.goto(APP + "#/orders/new");
    const select = page.locator("select").filter({ has: page.locator(`option[value="${id1}"]`) }).first();
    await select.waitFor({ timeout: 60000 });
    await page.locator('input[placeholder="İsim Soyisim"]').fill("QA Solo Musteri");
    await select.selectOption(id1);
    await expectValue(cost, "100");
    await select.selectOption(id15); // renk degistirme
    await expectValue(cost, "114");
    await page.getByRole("button", { name: "Teklifi / Siparişi Kaydet" }).first().click();
    for (let i = 0; i < 300 && /orders\/new/.test(page.url()); i++) await page.waitForTimeout(100);
    assert.ok(!/orders\/new/.test(page.url()), "siparis kaydedilmedi: " + (await page.locator("main").innerText()).slice(0, 300) + " " + serverErrors.join(" ; "));
    assert.equal(sql(`select count(*) from public.orders where company_id='${UI}';`), "1");
    assert.equal(sql(`select count(*) from public.invoices where company_id='${UI}';`), "0");
    const orderId = sql(`select id from public.orders where company_id='${UI}';`);
    const item = (id: string) => JSON.parse(sql(`select row_to_json(x) from (select supplier_unit_cost::float8 cost, supplier_total_cost::float8 total, area_m2::float8 area, qty,
        product_options->>'product_id' product_id, product_options->>'product_name' product_name, product_options->>'model_name' model_name, note from public.order_items where id='${id}') x;`));
    const firstId = sql(`select id from public.order_items where order_id='${orderId}';`);
    const created = item(firstId);
    console.log("       olusturma: " + JSON.stringify(created));
    assert.deepEqual([created.cost, created.product_id, created.product_name], [114, id15, name15]);
    assert.equal(created.model_name, name15, "model adi secilen renkle ayni olmali (tedarikci mesajina bu ad girer)");
    assert.ok(Math.abs(created.total - 114 * created.area * created.qty) < 0.01);
    assert.equal(sql(`select sum(amount)::float8::text from public.supplier_transactions where order_id='${orderId}' and transaction_type='debt';`), String(created.total));

    // ---------- Duzenleme: yeni satir ----------
    await page.goto(APP + `#/orders/${orderId}`);
    const catalog = page.locator("select").filter({ has: page.locator("option", { hasText: "Ürün seç (tedarikçi" }) });
    await catalog.waitFor({ timeout: 60000 }).catch(async () => assert.fail(
        "siparis detayi acilmadi: " + (await page.locator("main").innerText()).slice(0, 300).replace(/\n+/g, " ") + " || " + serverErrors.join(" ; ")));
    const purchase = page.locator('input[placeholder^="Alış maliyeti"]');
    await catalog.selectOption(id7);
    await expectValue(purchase, "106");
    await page.locator('input[placeholder="En (cm) *"]').fill("100");
    await page.locator('input[placeholder="Boy (cm) *"]').fill("200");
    await page.getByRole("button", { name: "SATIRA EKLE" }).click();
    for (let i = 0; i < 150 && sql(`select count(*) from public.order_items where order_id='${orderId}';`) !== "2"; i++) await page.waitForTimeout(100);
    const secondId = sql(`select id from public.order_items where order_id='${orderId}' and id<>'${firstId}';`);
    const added = item(secondId);
    console.log("       yeni satir: " + JSON.stringify(added));
    assert.deepEqual([added.cost, added.product_name, added.model_name], [106, name7, name7]);

    // ---------- Duzenleme: mevcut satirin rengini degistirme ----------
    await page.reload();
    await catalog.waitFor({ timeout: 60000 });
    await page.locator('button[title="Düzenle"]').first().click(); // ilk satir (Renk 15)
    await expectValue(purchase, "114");
    await catalog.selectOption(id20);
    await expectValue(purchase, "119");
    await page.getByRole("button", { name: "SATIRI GÜNCELLE" }).click();
    for (let i = 0; i < 150 && item(firstId).cost !== 119; i++) await page.waitForTimeout(100);
    const edited = item(firstId);
    console.log("       duzenlenen satir: " + JSON.stringify(edited));
    assert.deepEqual([edited.cost, edited.product_name, edited.model_name, edited.product_id], [119, name20, name20, id20]);
    assert.ok(Math.abs(edited.total - 119 * edited.area * edited.qty) < 0.01);
    assert.equal(edited.note, `${name20} / ${name20} / Renk 20`, "otomatik not yeni rengi gostermeli");
    assert.equal(item(secondId).cost, 106);
    assert.equal(sql(`select count(*) from public.invoices where company_id='${UI}';`), "0");

    // Varyant fiyat kayitlari bozulmadi.
    assert.equal(uiCounts(), "1001/1001");
    assert.equal(sql(`select string_agg(unit_cost::int::text || ':' || color_name, ',' order by unit_cost) from public.supplier_product_prices
        where company_id='${UI}' and collection_name='Kartela 01' and base_name='Mat Stor' and color_name in ('Renk 1','Renk 7','Renk 15','Renk 20');`),
        "100:Renk 1,106:Renk 7,114:Renk 15,119:Renk 20");
    if (dialogs.length) console.log("       uyarilar: " + dialogs.join(" | ").slice(0, 300));
    assert.deepEqual(serverErrors, []);
}));

sql(`update public.companies set read_only=false where id='${READONLY}';`);
await browser.close();
await server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nEngellenen dis adresler: ${[...new Set(blocked)].join(", ") || "yok"}`);
console.log(`${passed} gecti, ${failed} kaldi.`);
process.exit(failed ? 1 : 0);
