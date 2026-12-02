// Ayni uygulama ici senaryo uc platformda: web derlemesi, Windows kurulumu (Electron), Android (WebView).
// Yalnizca YEREL Supabase. load-schema.sh calistirilmis ortam ve LOCAL_* degiskenleri gerekir.
//
//   npx tsx tests/supabase-local/platforms.ts web <web_derleme_klasoru>
//   npx tsx tests/supabase-local/platforms.ts windows "<kurulu PerdePRO exe yolu>"
//   npx tsx tests/supabase-local/platforms.ts android          (emulator acik, debug APK kurulu, adb reverse)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { _android, _electron, chromium, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";

const env = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} tanimli degil`); return v; };
const URL_ = env("LOCAL_SUPABASE_URL");
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(URL_)) throw new Error("Bu betik yalnizca yerel Supabase'de calisir.");
const PASSWORD = "Yerel-Test-041!"; // yalnizca bu yerel ortamdaki test hesaplari
const target = process.argv[2] as "web" | "windows" | "android";
const arg = process.argv[3];
const PLATFORM = { web: 1, windows: 2, android: 3 }[target];
if (!PLATFORM) throw new Error("hedef: web | windows | android");
const RUN_PKG = "com.curtainsaas.app";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `qa041-${target}-`));
const psqlBin = path.join(process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin", process.platform === "win32" ? "psql.exe" : "psql");
function sql(text: string) {
    const file = path.join(tmp, "q.sql");
    fs.writeFileSync(file, text);
    return execFileSync(psqlBin, ["-h", "127.0.0.1", "-p", env("LOCAL_DB_PORT"), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-At", "-f", file],
        { env: { ...process.env, PGPASSWORD: "postgres", PGCLIENTENCODING: "UTF8" }, encoding: "utf8" }).trim();
}

// ---------- Tohum: platforma ozel aktif Solo firma + salt okunur Solo firma ----------
const uid = (n: number) => `04100000-0000-0000-0042-${String(n).padStart(12, "0")}`;
const ACTIVE = uid(PLATFORM), READONLY = uid(PLATFORM + 10);
const ownerMail = `${target}-sahip@qa041.test`, roMail = `${target}-salt@qa041.test`;
const admin = createClient(URL_, env("LOCAL_SERVICE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
// Tekrar calistirma: onceki denemeden kalan bu platform verisi temizlenir.
sql(`delete from public.order_items where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.supplier_transactions where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.orders where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.customers where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.supplier_product_prices where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.products where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.suppliers where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.company_devices where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.company_members where company_id in ('${ACTIVE}','${READONLY}');
     delete from public.companies where id in ('${ACTIVE}','${READONLY}');
     delete from public.profiles where email in ('${ownerMail}','${roMail}');
     delete from auth.users where email in ('${ownerMail}','${roMail}');`);
for (const [company, email, readOnly] of [[ACTIVE, ownerMail, false], [READONLY, roMail, true]] as const) {
    const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (created.error) throw new Error(`${email}: ${created.error.message} `);
    const user = created.data.user.id;
    sql(`insert into public.companies(id,name,plan_status,subscription_plan,package_code,trial_start,trial_ends_at,max_users,max_devices,onboarding_completed,enabled_modules)
           values ('${company}','QA ${target} ${readOnly ? "Salt Okunur" : "Solo"}','trial','trial','solo',now(),now()+interval '7 days',5,10,true,array['admin','measurements','orders','customers','appointments','suppliers','installation','collections','product_import']);
         insert into public.profiles(user_id,email,full_name,role,is_active) values ('${user}','${email}','QA Sahip','admin',true) on conflict (user_id) do update set role='admin', is_active=true;
         insert into public.company_members(company_id,user_id,role,is_active,is_owner) values ('${company}','${user}','admin',true,true);
         insert into public.suppliers(company_id,name,phone) select '${company}', 'QA Firma ' || lpad(g::text,2,'0'), '0532 000 00 ' || lpad(g::text,2,'0') from generate_series(1,${readOnly ? 1 : 3}) g;`);
    if (readOnly) {
        sql(`insert into public.supplier_product_prices(company_id,supplier_id,product_name,product_category,unit_cost,currency)
               select '${company}', id, 'Goruntulenecek Urun','stor',10,'TRY' from public.suppliers where company_id='${company}';
             update public.companies set read_only=true where id='${company}';`);
    }
}

// ---------- Platform surucusu ----------
type Driver = { page: Page; reload: () => Promise<void>; go: (hash: string) => Promise<void>; downloadTemplate: (click: () => Promise<void>) => Promise<Buffer>; close: () => Promise<void>; shot: (name: string) => Promise<void> };
const SHOTS = process.env.QA_SHOTS || tmp;

async function driver(): Promise<Driver> {
    // Sayfa nesnesi yeniden baglanabilir (Android WebView yeniden yuklenince hedef degisir).
    const holder = { page: undefined as unknown as Page };
    const common = (page: Page) => {
        holder.page = page;
        return {
            get page() { return holder.page; },
            reload: async () => { await holder.page.reload(); },
            go: async (hash: string) => { await holder.page.evaluate((h) => { window.location.hash = h; }, hash); },
            shot: async (name: string) => { await holder.page.screenshot({ path: path.join(SHOTS, `${target}-${name}.png`) }).catch(() => {}); },
        };
    };
    if (target === "web") {
        const { preview } = await import("vite");
        const server = await preview({ configFile: false, base: "./", build: { outDir: path.resolve(arg) }, preview: { port: 58410, strictPort: true, host: "127.0.0.1" } });
        const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
        await context.route("**/*", (route) => /^(http|ws):\/\/(127\.0\.0\.1|localhost)|^(data|blob):/.test(route.request().url()) ? route.continue() : route.abort());
        const page = await context.newPage();
        await page.goto("http://127.0.0.1:58410/");
        return {
            ...common(page),
            downloadTemplate: async (click) => {
                const [download] = await Promise.all([page.waitForEvent("download"), click()]);
                const file = path.join(tmp, download.suggestedFilename());
                await download.saveAs(file);
                assert.equal(download.suggestedFilename(), "perdepro_urun_sablonu.xlsx");
                return fs.readFileSync(file);
            },
            close: async () => { await browser.close(); await server.close(); },
        };
    }
    if (target === "windows") {
        const app = await _electron.launch({ executablePath: arg, args: [`--user-data-dir=${path.join(tmp, "userData")}`] });
        const page = await app.firstWindow();
        await page.waitForLoadState("domcontentloaded");
        console.log("  uygulama surumu: " + await app.evaluate(({ app: a }) => a.getVersion()) + "  adres: " + page.url().split("#")[0].slice(-40));
        return {
            ...common(page),
            downloadTemplate: async (click) => {
                const file = path.join(tmp, "indirilen-sablon.xlsx");
                await app.evaluate(({ session }, target_) => { session.defaultSession.once("will-download", (_e, item) => item.setSavePath(target_)); }, file);
                await click();
                for (let i = 0; i < 100 && !(fs.existsSync(file) && fs.statSync(file).size > 1000); i++) await page.waitForTimeout(200);
                await page.waitForTimeout(500);
                return fs.readFileSync(file);
            },
            close: () => app.close(),
        };
    }
    const [device] = await _android.devices();
    assert.ok(device, "bagli Android cihaz / emulator yok");
    console.log(`  cihaz: ${device.model()}  Android ${(await device.shell("getprop ro.build.version.release")).toString().trim()}`);
    await device.shell(`am force-stop ${RUN_PKG}`);
    await device.shell(`pm clear ${RUN_PKG}`);
    await device.shell(`pm grant ${RUN_PKG} android.permission.POST_NOTIFICATIONS`).catch(() => {});
    await device.shell(`monkey -p ${RUN_PKG} -c android.intent.category.LAUNCHER 1`);
    const view = await device.webView({ pkg: RUN_PKG }, { timeout: 90000 });
    const page = await view.page();
    console.log("  adres: " + page.url().split("#")[0]);
    const base = common(page);
    return Object.defineProperties({
        ...base,
        reload: async () => {
            await holder.page.evaluate(() => location.reload()).catch(() => {});
            await new Promise((r) => setTimeout(r, 2500));
            holder.page = await (await device.webView({ pkg: RUN_PKG }, { timeout: 60000 })).page();
        },
        shot: async (name: string) => { await device.screenshot({ path: path.join(SHOTS, `android-${name}.png`) }); },
        downloadTemplate: async (click) => {
            await device.shell(`run-as ${RUN_PKG} rm -f cache/perdepro_urun_sablonu.xlsx`);
            await click();
            // Paylasim ekrani (ChooserActivity) birkac saniye icinde acilir; odak degisimi kanittir.
            let focus = "";
            for (let i = 0; i < 40 && !/Chooser|intentresolver/i.test(focus); i++) {
                await new Promise((r) => setTimeout(r, 300));
                focus = (await device.shell("dumpsys window | grep mCurrentFocus")).toString().trim();
            }
            console.log("       paylasim ekrani: " + focus.slice(0, 120));
            assert.match(focus, /Chooser|intentresolver/i, "paylasim ekrani acilmadi");
            const base64 = (await device.shell(`run-as ${RUN_PKG} base64 cache/perdepro_urun_sablonu.xlsx`)).toString().replace(/\s+/g, "");
            await device.shell("input keyevent 4");
            await page.waitForTimeout(1500);
            return Buffer.from(base64, "base64");
        },
        close: () => device.close(),
    }, { page: { get: () => holder.page, enumerable: true } }) as Driver;
}

// ---------- Senaryo ----------
let passed = 0, failed = 0;
const d = await driver();
let page = d.page;
const dialogs: string[] = [];
const serverErrors: string[] = [];
function attach(p: Page) {
    p.setDefaultTimeout(60000);
    p.on("dialog", (dialog) => { dialogs.push(dialog.message()); dialog.accept().catch(() => {}); }); // Electron uyariyi kendisi kapatabilir
    p.on("response", async (r) => {
        if (r.status() >= 400 && /\/rest\/v1\/(orders|order_items|products|suppliers|supplier_product_prices|rpc\/import_supplier_products)\b/.test(r.url())) {
            serverErrors.push(`${r.status()} ${r.url().split("/rest/v1/")[1]?.slice(0, 100)}`);
        }
    });
}
attach(page);
async function reloadPage() { const before = d.page; await d.reload(); if (d.page !== before) { page = d.page; attach(page); } }

async function step(name: string, fn: () => Promise<void>) {
    try { await fn(); passed++; console.log("  PASS " + name); }
    catch (e) {
        failed++;
        console.log("  FAIL " + name + "\n       " + String((e as Error).message).split("\n").slice(0, 5).join("\n       "));
        await d.shot(`hata-${failed}`);
        throw e;
    }
}
async function eventually(check: () => boolean | Promise<boolean>, label: string, ms = 30000) {
    for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) if (await check()) return;
    assert.fail("beklenen durum olusmadi: " + label);
}
const field = async (selector: string, value: string) => eventually(async () => (await page.locator(selector).first().inputValue()) === value, `${selector} = ${value}`);

async function login(email: string) {
    await page.evaluate((id) => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem("curtain_saas_device_id", id); window.location.hash = "#/login"; }, `qa041-${email.split("@")[0]}`);
    await reloadPage();
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(PASSWORD);
    await page.getByRole("button", { name: /Giriş Yap/ }).click();
    await page.waitForFunction(() => !location.hash.startsWith("#/login"), undefined, { timeout: 90000 });
    await page.waitForTimeout(1500);
}
async function openProducts() {
    await d.go("#/suppliers");
    await page.getByRole("button", { name: "Ürünler", exact: true }).first().click();
    await page.getByRole("heading", { name: /^Fiyat Listesi/ }).waitFor();
}
const excelButton = () => page.getByRole("button", { name: "Excel'den Yükle" });
const counts = () => sql(`select (select count(*) from public.products where company_id='${ACTIVE}') || '/' || (select count(*) from public.supplier_product_prices where company_id='${ACTIVE}');`);

const ids: Record<number, { id: string; name: string }> = {};
let orderId = "", itemId = "";
const item = (id: string) => JSON.parse(sql(`select row_to_json(x) from (select supplier_unit_cost::float8 cost, product_options->>'product_id' product_id, product_options->>'model_name' model_name,
    product_options->>'color_name' color_name, product_options->>'product_code' product_code, note from public.order_items where id='${id}') x;`));
const notice = () => page.locator('[data-variant-conflict="open"]');

async function supplierMessage() {
    // Mesaj kaydedilmis veriden uretilsin: baska sayfaya gidip siparisi yeniden yukle.
    await d.go("#/suppliers"); await page.waitForTimeout(800);
    await d.go(`#/orders/${orderId}`);
    await page.getByRole("button", { name: /Tedarikçiye WhatsApp'tan Gönder/ }).first().click();
    const preview = page.getByTestId("share-message");
    await preview.waitFor();
    const text = await preview.innerText();
    await page.getByRole("dialog", { name: "Tedarikçiye WhatsApp'tan Gönder" }).getByRole("button", { name: "Kapat" }).first().click();
    return text;
}

try {
    await step("aktif Solo firma sahibi giris yapar; buton gorunur", async () => {
        await login(ownerMail);
        await openProducts();
        await excelButton().waitFor();
    });

    let template: Buffer;
    await step("sablon indirilir ve acilir; marka / kartela / renk / varyant kodu sutunlari var", async () => {
        await excelButton().click();
        const button = page.getByRole("button", { name: "Excel Şablonunu İndir" });
        template = await d.downloadTemplate(() => button.click());
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(template as unknown as ArrayBuffer);
        const headers = (wb.getWorksheet("Ürünler")!.getRow(1).values as string[]).slice(1);
        assert.deepEqual(headers, ["Tedarikçi", "Marka", "Kartela", "Ürün Kodu", "Ürün Adı *", "Renk / Varyant", "Varyant Kodu", "Kategori *", "Fiyatlama Tipi *", "Alış Fiyatı", "Satış Fiyatı", "Aktif"]);
        console.log(`       sablon ${template.length} bayt; sayfalar: ${wb.worksheets.map((s) => s.name).join(", ")}`);
    });

    // Indirilen sablonun kendisi doldurulur.
    const filled = path.join(tmp, "qa-1000-varyant.xlsx");
    await step(".xlsx secilir; 1.000 varyant (marka, kartela, renk, varyant kodu) aktarilir", async () => {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(template as unknown as ArrayBuffer);
        const ws = wb.getWorksheet("Ürünler")!;
        let r = 2;
        for (let k = 1; k <= 10; k++) for (const [p, name] of ["Mat Stor", "Screen Stor", "Blackout Stor", "Zebra Soft", "Tul Keten"].entries()) for (let c = 1; c <= 20; c++) {
            const values = ["", "QA Marka", `Kartela ${String(k).padStart(2, "0")}`, `0${k - 1}${p}`, name, `Renk ${c}`, String(c).padStart(3, "0"), "Stor", "m²", 99 + c, 199 + c, "Evet"];
            values.forEach((v, i) => { ws.getCell(r, i + 1).value = v; });
            r++;
        }
        await wb.xlsx.writeFile(filled);
        const dialog = page.getByRole("dialog", { name: "Excel'den Ürün Yükle" });
        await dialog.locator('input[type="file"]').setInputFiles(filled);
        await dialog.getByRole("heading", { name: "Kartelalar (10)" }).waitFor();
        const started = Date.now();
        await dialog.getByRole("button", { name: "Geçerli Ürünleri Aktar (1000)" }).click();
        await dialog.getByText("Eklenen ürün").waitFor({ timeout: 90000 });
        console.log(`       1.000 varyant: ${Date.now() - started} ms`);
        assert.equal(counts(), "1000/1000");
        assert.equal(sql(`select count(*) || '/' || count(distinct brand) || '/' || count(distinct collection_name) || '/' || count(distinct color_name) || '/' || min(variant_code) || '/' || max(variant_code) || '/' || count(*) filter (where product_code like '0%')
            from public.supplier_product_prices where company_id='${ACTIVE}';`), "1000/1/10/20/001/020/1000");
    });

    await step("ayni dosya ikinci kez: 0 gecerli, yeni kayit yok", async () => {
        const dialog = page.getByRole("dialog", { name: "Excel'den Ürün Yükle" });
        await dialog.locator('input[type="file"]:enabled').waitFor({ timeout: 90000 });
        await dialog.locator('input[type="file"]').setInputFiles(filled);
        const none = dialog.getByRole("button", { name: "Geçerli Ürünleri Aktar (0)" });
        await none.waitFor();
        assert.equal(await none.isDisabled(), true);
        assert.equal(counts(), "1000/1000");
        await dialog.getByRole("button", { name: "Kapat" }).last().click();
    });

    await step("yeni siparis: renk degisimi ad / kod / fiyati getirir; elle yazilan celisen renk dogrulatilir", async () => {
        for (const c of [1, 7, 15, 20]) {
            const [id, name] = sql(`select p.id || '|' || p.name from public.products p where p.company_id='${ACTIVE}' and p.name = 'Mat Stor · Renk ${c} · Kod ${String(c).padStart(3, "0")} · Kartela: Kartela 01 · Marka: QA Marka';`).split("|");
            ids[c] = { id, name };
        }
        await d.go("#/orders/new");
        const select = page.locator("select").filter({ has: page.locator(`option[value="${ids[1].id}"]`) }).first();
        await select.waitFor();
        await page.locator('input[placeholder="İsim Soyisim"]').fill("QA Musteri");
        const cost = 'input[placeholder="Alış maliyeti"]', color = 'input[placeholder="Renk / kod"]';
        await select.selectOption(ids[1].id);
        await field(cost, "100"); await field(color, "Renk 1");
        await select.selectOption(ids[15].id);
        await field(cost, "114"); await field(color, "Renk 15");
        assert.equal(await notice().count(), 0);
        await page.locator(color).first().fill("Ozel Krem");
        await notice().waitFor();
        const save = page.getByRole("button", { name: /Siparişi Kaydet/ }).locator("visible=true").first();
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // mobilde klavye kapansin
        await page.waitForTimeout(500);
        await save.click();
        await page.getByText(/1\. satır: seçilen varyantla uyuşmayan/).first().waitFor();
        assert.equal(sql(`select count(*) from public.orders where company_id='${ACTIVE}';`), "0", "onaysiz kaydedildi");
        await d.shot("yeni-siparis-uyari");
        await page.getByRole("button", { name: "Seçilen varyantın bilgilerini kullan" }).click();
        await field(color, "Renk 15");
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await save.click();
        await eventually(() => sql(`select count(*) from public.order_items i join public.orders o on o.id=i.order_id where o.company_id='${ACTIVE}';`) === "1", "siparis kaydi", 60000);
        [orderId, itemId] = sql(`select o.id || '|' || i.id from public.order_items i join public.orders o on o.id=i.order_id where o.company_id='${ACTIVE}';`).split("|");
        const saved = item(itemId);
        assert.deepEqual([saved.cost, saved.product_id, saved.model_name, saved.color_name, saved.product_code], [114, ids[15].id, ids[15].name, "Renk 15", "015"]);
    });

    await step("tedarikci mesaji (yeni siparis): secilen renk ve kod; yazilip vazgecilen renk yok", async () => {
        await page.waitForTimeout(2000);
        const text = await supplierMessage();
        assert.match(text, /Renk: Renk 15\b/); assert.match(text, /Ürün kodu: 015/);
        assert.doesNotMatch(text, /Ozel Krem|Renk 1\b/);
    });

    await step("mevcut siparis: daha once elle girilmis renk / kod, varyant degisince dogrulatilir; eski renk mesaja girmez", async () => {
        // Onceden elle girilmis ve olcude yazilmis eski bilgiler.
        sql(`update public.order_items set product_options = product_options || '{"color_name":"Eski Elle Gri","product_code":"ESKI-9","variant":null,"field_info":{"color_name":"Olcu Gri","swatch_code":"OLCU-7"}}'::jsonb where id='${itemId}';`);
        await d.go("#/orders"); await page.waitForTimeout(500); await d.go(`#/orders/${orderId}`);
        await page.locator('button[title="Düzenle"]').first().click();
        const color = 'input[placeholder="Renk / kod"]', cost = 'input[placeholder^="Alış maliyeti"]';
        await field(color, "Eski Elle Gri");
        const catalog = page.locator("select").filter({ has: page.locator("option", { hasText: "Ürün seç (tedarikçi" }) });
        await catalog.selectOption(ids[20].id);
        await field(cost, "119"); await field(color, "Eski Elle Gri"); // elle yazilan sessizce degistirilmez
        await notice().waitFor();
        assert.match(await notice().innerText(), /Eski Elle Gri[\s\S]*Olcu Gri[\s\S]*OLCU-7/);
        await page.getByRole("button", { name: "SATIRI GÜNCELLE" }).click();
        await page.getByText("Seçilen varyantla uyuşmayan renk / kod bilgisi var. Kaydetmeden önce doğrulayın.").first().waitFor();
        assert.equal(item(itemId).cost, 114, "onaysiz guncellendi");
        await d.shot("duzenleme-uyari");
        await page.getByRole("button", { name: "Seçilen varyantın bilgilerini kullan" }).click();
        await field(color, "Renk 20");
        await page.getByRole("button", { name: "SATIRI GÜNCELLE" }).click();
        await eventually(() => item(itemId).cost === 119, "satir guncellemesi");
        const saved = item(itemId);
        assert.deepEqual([saved.product_id, saved.model_name, saved.color_name, saved.product_code], [ids[20].id, ids[20].name, "Renk 20", "020"]);
        assert.doesNotMatch(saved.note ?? "", /Renk 15|Eski Elle|Ozel Krem/);
        const text = await supplierMessage();
        assert.match(text, /Renk: Renk 20\b/); assert.match(text, /Ürün kodu: 020/);
        assert.doesNotMatch(text, /Eski Elle Gri|ESKI-9|Olcu Gri|OLCU-7|Renk 15|Kod 015/);
    });

    await step("mevcut siparise yeni satir: once yazilan renk, 'boyle kaydet' onayi ile korunur", async () => {
        await d.go(`#/orders/${orderId}`);
        const color = 'input[placeholder="Renk / kod"]';
        await page.locator(color).first().fill("Musteri Ozel Ton");
        await page.locator("select").filter({ has: page.locator("option", { hasText: "Ürün seç (tedarikçi" }) }).selectOption(ids[7].id);
        await field('input[placeholder^="Alış maliyeti"]', "106");
        await page.locator('input[placeholder="En (cm) *"]').fill("100");
        await page.locator('input[placeholder="Boy (cm) *"]').fill("200");
        await page.getByRole("button", { name: "SATIRA EKLE" }).click();
        await notice().waitFor();
        assert.equal(sql(`select count(*) from public.order_items where order_id='${orderId}';`), "1");
        await page.getByRole("button", { name: "Yazılan bilgi doğru, böyle kaydet" }).click();
        await page.getByRole("button", { name: "SATIRA EKLE" }).click();
        await eventually(() => sql(`select count(*) from public.order_items where order_id='${orderId}';`) === "2", "yeni satir");
        const added = item(sql(`select id from public.order_items where order_id='${orderId}' and id<>'${itemId}';`));
        assert.deepEqual([added.cost, added.color_name, added.product_code], [106, "Musteri Ozel Ton", "007"]);
    });

    await step("salt okunur Solo firma: urunler gorunur, aktarim butonu yok", async () => {
        await login(roMail);
        await openProducts();
        await page.getByText("Goruntulenecek Urun", { exact: true }).waitFor();
        assert.equal(await excelButton().count(), 0);
        await d.shot("salt-okunur");
    });

    await step("akista sunucu hatasi yok", async () => { assert.deepEqual(serverErrors, []); });
} catch { /* ilk hatada durur; ozet asagida */ }

if (dialogs.length) console.log("  uygulama uyarilari: " + [...new Set(dialogs)].join(" | ").slice(0, 300));
if (serverErrors.length) console.log("  sunucu hatalari: " + serverErrors.slice(0, 5).join(" ; "));
await d.close().catch(() => {});
console.log(`\n[${target}] ${passed} gecti, ${failed} kaldi.`);
process.exit(failed ? 1 : 0);
