// "Excel'den Yükle" butonunun gorunurlugu: gercek uygulama + gercek yerel oturumlar (Chromium).
// verify.ts calistirildiktan sonra, ayni ortam degiskenleriyle:  npx tsx tests/supabase-local/verify-ui.ts
// Yerel adres disindaki tum ag istekleri engellenir; .env dosyalari okunmaz.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { createServer } from "vite";
import { buildImportWorkbook } from "../../src/utils/productImportExcel.ts";

const env = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} tanimli degil`); return v; };
const URL_ = env("LOCAL_SUPABASE_URL");
const LOCAL = /^(http|ws):\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;
if (!LOCAL.test(URL_ + "/")) throw new Error("Bu betik yalnizca yerel Supabase'de calisir.");
const PASSWORD = "Yerel-Test-041!"; // verify.ts ile ayni, yalnizca yerel hesaplar
const company = (n: number) => `04100000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const A = company(1), EXPIRED = company(2), READONLY = company(3), LAPSED = company(4);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qa041-ui-"));
const psqlBin = path.join(process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin", process.platform === "win32" ? "psql.exe" : "psql");
function sql(text: string) {
    const file = path.join(tmp, "q.sql");
    fs.writeFileSync(file, text);
    return execFileSync(psqlBin, ["-h", "127.0.0.1", "-p", env("LOCAL_DB_PORT"), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-At", "-f", file],
        { env: { ...process.env, PGPASSWORD: "postgres", PGCLIENTENCODING: "UTF8" }, encoding: "utf8" }).trim();
}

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

sql(`update public.companies set read_only=false where id='${READONLY}';`);
await browser.close();
await server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nEngellenen dis adresler: ${[...new Set(blocked)].join(", ") || "yok"}`);
console.log(`${passed} gecti, ${failed} kaldi.`);
process.exit(failed ? 1 : 0);
