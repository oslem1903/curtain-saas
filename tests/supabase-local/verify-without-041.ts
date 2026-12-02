// 041 / 042 UYGULANMAMIS yerel veritabani: Excel bayragi (varsayilan kapali) ve siparis olusturma / duzenlemede varyant fiyati.
//   SKIP_IMPORT=1 bash tests/supabase-local/load-schema.sh <db_portu>
//   npx tsx tests/supabase-local/verify-without-041.ts      (LOCAL_* degiskenleri; yalnizca yerel adres)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createServer } from "vite";

const env = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} tanimli degil`); return v; };
const URL_ = env("LOCAL_SUPABASE_URL");
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(URL_)) throw new Error("Bu betik yalnizca yerel Supabase'de calisir.");
const PASSWORD = "Yerel-Test-041!"; // yalnizca yerel test hesabi
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qa-no041-"));
const psqlBin = path.join(process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin", process.platform === "win32" ? "psql.exe" : "psql");
function sql(text: string) {
    const file = path.join(tmp, "q.sql");
    fs.writeFileSync(file, text);
    return execFileSync(psqlBin, ["-h", "127.0.0.1", "-p", env("LOCAL_DB_PORT"), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-At", "-f", file],
        { env: { ...process.env, PGPASSWORD: "postgres", PGCLIENTENCODING: "UTF8" }, encoding: "utf8" }).trim();
}
assert.equal(sql(`select count(*) from information_schema.columns where table_name='supplier_product_prices' and column_name in ('brand','color_name','variant_code','product_code');`), "0", "041/042 uygulanmis");
assert.equal(sql(`select count(*) from pg_proc where proname='import_supplier_products';`), "0");

const COMPANY = "04100000-0000-0000-0099-000000000001", MAIL = "bayrak@qa041.test";
const admin = createClient(URL_, env("LOCAL_SERVICE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const created = await admin.auth.admin.createUser({ email: MAIL, password: PASSWORD, email_confirm: true });
if (created.error) throw new Error(created.error.message + " (bos ortam gerekir)");
const user = created.data.user.id;
sql(`insert into public.companies(id,name,plan_status,subscription_plan,package_code,trial_start,trial_ends_at,max_users,max_devices,onboarding_completed,enabled_modules)
       values ('${COMPANY}','QA Bayrak','trial','trial','solo',now(),now()+interval '7 days',5,10,true,array['admin','measurements','orders','customers','appointments','suppliers','installation','collections']);
     insert into public.profiles(user_id,email,full_name,role,is_active) values ('${user}','${MAIL}','QA Sahip','admin',true) on conflict (user_id) do update set role='admin', is_active=true;
     insert into public.company_members(company_id,user_id,role,is_active,is_owner) values ('${COMPANY}','${user}','admin',true,true);
     insert into public.suppliers(company_id,name,phone) values ('${COMPANY}','QA Firma','0532 000 00 01');`);
const supplier = sql(`select id from public.suppliers where company_id='${COMPANY}';`);
// 20 varyant: ayri urun karti + fiyat satiri, HEPSI AYNI KATEGORIDE (eski mantigin yanildigi durum). Fiyat: 100 + (n-1)*10.
sql(`insert into public.products(company_id,name,category,pricing_mode,unit_price,cost_price,is_active)
       select '${COMPANY}', 'Mat Stor Renk ' || g, 'Stor', 'm2', 500, 0, true from generate_series(1,20) g;
     insert into public.supplier_product_prices(company_id,supplier_id,product_id,product_name,product_category,unit_cost,currency)
       select '${COMPANY}','${supplier}',p.id,p.name,'Stor', 100 + (split_part(p.name,' ',4)::int - 1) * 10,'TRY'
       from public.products p where p.company_id='${COMPANY}' order by split_part(p.name,' ',4)::int;`);
const product = (n: number) => sql(`select id from public.products where company_id='${COMPANY}' and name='Mat Stor Renk ${n}';`);

process.env.VITE_SUPABASE_URL = URL_; process.env.VITE_SUPABASE_URI = URL_; process.env.VITE_SUPABASE_ANON_KEY = env("LOCAL_ANON_KEY");
const server = await createServer({ envDir: tmp, server: { port: 58420, strictPort: true, host: "127.0.0.1" }, logLevel: "error" });
await server.listen();
const APP = "http://127.0.0.1:58420/";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.route("**/*", (r) => /^(http|ws):\/\/(127\.0\.0\.1|localhost)|^(data|blob):/.test(r.request().url()) ? r.continue() : r.abort());
await context.addInitScript(() => localStorage.setItem("curtain_saas_device_id", "qa-bayrak"));
const page = await context.newPage();
page.setDefaultTimeout(90000);
page.on("dialog", (d) => { d.accept().catch(() => {}); });
const serverErrors: string[] = [];
page.on("response", (r) => { if (r.status() >= 400 && /\/rest\/v1\/(orders|order_items)\b/.test(r.url())) serverErrors.push(`${r.status()} ${r.url().split("/rest/v1/")[1]?.slice(0, 120)}`); });

let passed = 0, failed = 0;
async function step(name: string, fn: () => Promise<void>) {
    try { await fn(); passed++; console.log("  PASS " + name); }
    catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e as Error).message).split("\n").slice(0, 5).join("\n       ")); throw e; }
}
async function eventually(check: () => boolean | Promise<boolean>, label: string, ms = 45000) {
    for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) if (await check()) return;
    assert.fail("beklenen durum olusmadi: " + label);
}
const field = (selector: string, value: string) => eventually(async () => (await page.locator(selector).first().inputValue()) === value, `${selector} = ${value}`);
const go = (hash: string) => page.evaluate((h) => { window.location.hash = h; }, hash);
async function openProducts() {
    await page.goto(APP + "#/suppliers");
    await page.reload();
    await page.getByRole("button", { name: "Ürünler", exact: true }).first().click();
    await page.getByRole("heading", { name: /^Fiyat Listesi/ }).waitFor();
    await page.locator(".supplier-detail-overlay p.font-bold").first().waitFor();
    await page.waitForTimeout(1000);
}
const excel = () => page.getByRole("button", { name: "Excel'den Yükle" });
const dialog = () => page.getByRole("dialog", { name: "Excel'den Ürün Yükle" });
const saved = (id: string) => JSON.parse(sql(`select row_to_json(x) from (select supplier_unit_cost::float8 cost, product_options->>'product_id' product_id from public.order_items where id='${id}') x;`));
let orderId = "", itemId = "";

try {
    await page.goto(APP + "#/login", { timeout: 180000 });
    await page.locator('input[type="email"]').fill(MAIL);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.getByRole("button", { name: /Giriş Yap/ }).click();
    await page.waitForFunction(() => !location.hash.startsWith("#/login"));
    await step("bayrak yok (varsayilan): Excel butonu ve penceresi yok", async () => {
        await openProducts();
        assert.equal(await excel().count(), 0);
        assert.equal(await dialog().count(), 0);
    });
    await step("sunucu ayari acilinca ayni pakette buton gorunur ve pencere acilir", async () => {
        sql(`update public.companies set enabled_modules = array_append(enabled_modules,'product_import') where id='${COMPANY}';`);
        await openProducts();
        await excel().click();
        await dialog().waitFor();
    });
    await step("ayar geri kapatilinca buton yine yok", async () => {
        sql(`update public.companies set enabled_modules = array_remove(enabled_modules,'product_import') where id='${COMPANY}';`);
        await openProducts();
        assert.equal(await excel().count(), 0);
    });
    await step("041/042 yokken yeni siparis: her varyant kendi fiyatiyla secilir ve kaydedilir", async () => {
        await go("#/orders/new");
        const select = page.locator("select").filter({ has: page.locator(`option[value="${product(1)}"]`) }).first();
        await select.waitFor();
        await page.locator('input[placeholder="İsim Soyisim"]').fill("QA Musteri");
        const input = 'input[placeholder="Alış maliyeti"]';
        for (const n of [1, 2, 15, 20, 6]) { await select.selectOption(product(n)); await field(input, String(100 + (n - 1) * 10)); }
        await page.getByRole("button", { name: /Siparişi Kaydet/ }).locator("visible=true").first().click();
        await eventually(() => sql(`select count(*) from public.order_items where company_id='${COMPANY}';`) === "1", "siparis kaydi");
        [orderId, itemId] = sql(`select order_id || '|' || id from public.order_items where company_id='${COMPANY}';`).split("|");
        assert.deepEqual(saved(itemId), { cost: 150, product_id: product(6) });
    });
    await step("041/042 yokken siparis duzenleme: varyant degisince fiyat da degisir", async () => {
        await go("#/orders");
        await page.waitForTimeout(500);
        await go(`#/orders/${orderId}`);
        await page.locator('button[title="Düzenle"]').first().click();
        await page.locator("select").filter({ has: page.locator("option", { hasText: "Ürün seç (tedarikçi" }) }).selectOption(product(11));
        await field('input[placeholder^="Alış maliyeti"]', "200");
        await page.getByRole("button", { name: "SATIRI GÜNCELLE" }).click();
        await eventually(() => saved(itemId).cost === 200, "satir guncellemesi");
        assert.equal(saved(itemId).product_id, product(11));
    });
    await step("siparis tablolarinda sunucu hatasi yok", async () => { assert.deepEqual(serverErrors, []); });
} catch { /* ilk hatada durur */ }
await browser.close();
await server.close();
console.log(`\n[041 yok] ${passed} gecti, ${failed} kaldi.`);
process.exit(failed ? 1 : 0);
