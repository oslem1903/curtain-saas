// 041 yetki ve aktarim dogrulamasi: YEREL Supabase, gercek Auth oturumlari, PostgREST + RLS.
// Once load-schema.sh calistirilmis bos bir yerel ortam gerekir. Canli adreslerde calismayi reddeder.
//
//   LOCAL_SUPABASE_URL, LOCAL_ANON_KEY, LOCAL_SERVICE_KEY, LOCAL_DB_PORT
//   npx tsx tests/supabase-local/verify.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { classifyImportRows, runImport, type ImportPayloadRow, type RawImportRow } from "../../src/utils/productImport.ts";
import { buildImportWorkbook, readImportWorkbook } from "../../src/utils/productImportExcel.ts";
import { fetchAllRows } from "../../src/utils/fetchAllRows.ts";

const env = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} tanimli degil`); return v; };
const URL_ = env("LOCAL_SUPABASE_URL");
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(URL_)) throw new Error("Bu betik yalnizca yerel Supabase'de calisir.");
const ANON = env("LOCAL_ANON_KEY"), SERVICE = env("LOCAL_SERVICE_KEY"), DB_PORT = env("LOCAL_DB_PORT");
/** Yalnizca bu yerel ortamda var olan test hesaplarinin parolasi. */
export const LOCAL_TEST_PASSWORD = "Yerel-Test-041!";

const psqlBin = path.join(process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin", process.platform === "win32" ? "psql.exe" : "psql");
function sql(text: string) {
    const file = path.join(os.tmpdir(), `qa041-${process.pid}.sql`);
    fs.writeFileSync(file, text);
    try {
        return execFileSync(psqlBin, ["-h", "127.0.0.1", "-p", DB_PORT, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-At", "-f", file],
            { env: { ...process.env, PGPASSWORD: "postgres", PGCLIENTENCODING: "UTF8" }, encoding: "utf8" }).trim();
    } finally { fs.rmSync(file, { force: true }); }
}

let passed = 0, failed = 0;
async function t(name: string, fn: () => Promise<void> | void) {
    try { await fn(); passed++; console.log("  PASS " + name); }
    catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e as Error).message).split("\n").slice(0, 6).join("\n       ")); }
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL_, SERVICE, options);
const company = (n: number) => `04100000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const A = company(1), EXPIRED = company(2), OTHER = company(3), LAPSED = company(4), UI = company(5);

type Who = { email: string; company: string; role: string; owner: boolean };
const people: Record<string, Who> = {
    sahip: { email: "sahip@qa041.test", company: A, role: "admin", owner: true },
    ekip: { email: "ekip@qa041.test", company: A, role: "admin", owner: false },
    muhasebe: { email: "muhasebe@qa041.test", company: A, role: "accountant", owner: false },
    montajci: { email: "montajci@qa041.test", company: A, role: "installer", owner: false },
    suresiDolmus: { email: "dolmus@qa041.test", company: EXPIRED, role: "admin", owner: true },
    lisansiBitmis: { email: "lisans@qa041.test", company: LAPSED, role: "admin", owner: true },
    baskaFirma: { email: "baska@qa041.test", company: OTHER, role: "admin", owner: true },
    arayuz: { email: "arayuz@qa041.test", company: UI, role: "admin", owner: true },
};

// ---------- Tohum: gercek Auth kullanicilari ----------
const userIds: Record<string, string> = {};
for (const [key, who] of Object.entries(people)) {
    const created = await admin.auth.admin.createUser({ email: who.email, password: LOCAL_TEST_PASSWORD, email_confirm: true, user_metadata: { full_name: key } });
    if (created.error) throw new Error(`${key} olusturulamadi: ${created.error.message} (ortami sifirlayin)`);
    userIds[key] = created.data.user.id;
}
const companies: Array<[string, string]> = [[A, "QA Aktif Firma"], [EXPIRED, "QA Suresi Dolmus Firma"], [OTHER, "QA Baska Firma"], [LAPSED, "QA Lisansi Bitmis Firma"], [UI, "QA Arayuz Firmasi"]];
sql([
    ...companies.map(([id, name]) => `insert into public.companies(id,name,plan_status,subscription_plan,package_code,trial_start,trial_ends_at,max_users,max_devices,onboarding_completed,enabled_modules)
      values ('${id}','${name}','trial','trial','solo',now(),now()+interval '7 days',10,10,true,array['admin','measurements','orders','customers','appointments','suppliers','installation','collections','product_import']);`),
    ...Object.entries(people).map(([key, who]) => `
      insert into public.profiles(user_id,email,full_name,role,is_active) values ('${userIds[key]}','${who.email}','${key}','${who.role}',true)
        on conflict (user_id) do update set role=excluded.role, is_active=true;
      insert into public.company_members(company_id,user_id,role,is_active,is_owner) values ('${who.company}','${userIds[key]}','${who.role}',true,${who.owner});`),
    ...companies.flatMap(([id], c) => (id === UI || id === A ? Array.from({ length: 10 }, (_, i) => i + 1) : [1]).map((i) =>
        `insert into public.suppliers(id,company_id,name) values ('04100000-0000-0000-000${c + 1}-${String(i).padStart(12, "0")}','${id}','Firma ${String(i).padStart(2, "0")}');`)),
    `insert into public.products(company_id,name,category,pricing_mode,unit_price,cost_price)
       select c, 'Onceden Kayitli', 'stor','m2',20,10 from unnest(array['${EXPIRED}'::uuid,'${LAPSED}'::uuid]) c;`,
    `update public.companies set plan_status='expired', trial_ends_at=now()-interval '1 day' where id='${EXPIRED}';`,
    `update public.companies set plan_status='active', subscription_plan='solo', license_expires_at=now()-interval '1 day' where id='${LAPSED}';`,
].join("\n"));

const sessions: Record<string, SupabaseClient> = {};
for (const [key, who] of Object.entries(people)) {
    const client = createClient(URL_, ANON, options);
    const login = await client.auth.signInWithPassword({ email: who.email, password: LOCAL_TEST_PASSWORD });
    if (login.error) throw new Error(`${key} girisi basarisiz: ${login.error.message}`);
    sessions[key] = client;
}
console.log(`  ${Object.keys(sessions).length} gercek yerel oturum acildi`);

const supplierOf = (companyIndex: number, i = 1) => `04100000-0000-0000-000${companyIndex}-${String(i).padStart(12, "0")}`;
const companyIndex: Record<string, number> = { [A]: 1, [EXPIRED]: 2, [OTHER]: 3, [LAPSED]: 4, [UI]: 5 };
const row = (companyId: string, name: string): ImportPayloadRow =>
    ({ row: 2, supplier_id: supplierOf(companyIndex[companyId]), code: name, name, category: "stor", pricing_mode: "m2", cost_price: 10, unit_price: 20, is_active: true });
const count = (table: string, companyId: string) => Number(sql(`select count(*) from public.${table} where company_id='${companyId}';`));

async function importAs(client: SupabaseClient, companyId: string, name: string) {
    const { data, error } = await client.rpc("import_supplier_products", { p_company_id: companyId, p_rows: [row(companyId, name)] });
    return error ? `red (${error.code})` : (data as Array<{ status: string }>)[0].status;
}
/** "+ Urun/Fiyat Ekle" formunun yaptigi iki yazma. */
async function singleAddAs(client: SupabaseClient, companyId: string, name: string) {
    const product = await client.from("products").insert([{ company_id: companyId, name, category: "stor", pricing_mode: "m2", unit_price: 20, cost_price: 10, min_area: 2, is_active: true }]).select("id").single();
    const price = await client.from("supplier_product_prices").insert([{ company_id: companyId, supplier_id: supplierOf(companyIndex[companyId]), product_name: name, product_category: "stor", unit_cost: 10, currency: "TRY" }]).select("id");
    const result = (r: { error: unknown }) => (r.error ? "red" : "inserted");
    return `${result(product)}/${result(price)}`;
}

console.log("\n== Ozellik ayari (product_import): dogrudan RPC");
const BASE_MODULES = "array['admin','measurements','orders','customers','appointments','suppliers','installation','collections']";
const setModules = (value: string) => sql(`update public.companies set enabled_modules = ${value} where id='${A}';`);
const rpcDirect = (client: SupabaseClient, name: string) => client.rpc("import_supplier_products", { p_company_id: A, p_rows: [row(A, name)] });
async function rejectedAsClosed(client: SupabaseClient, name: string) {
    const before = [count("products", A), count("supplier_product_prices", A)];
    const { data, error } = await rpcDirect(client, name);
    assert.equal(data, null);
    assert.equal(error?.code, "42501");
    assert.match(error!.message, /aktarımı bu firmada kapalı/);
    assert.deepEqual([count("products", A), count("supplier_product_prices", A)], before);
}
for (const [label, value] of [["ayar listede yok", BASE_MODULES], ["modul listesi bos", "array[]::text[]"], ["modul listesi NULL", "null"]] as const) {
    await t(`${label}: firma sahibi ve yonetici reddedilir, hicbir kayit eklenmez`, async () => {
        setModules(value);
        await rejectedAsClosed(sessions.sahip, `Kapali sahip ${label}`);
        await rejectedAsClosed(sessions.ekip, `Kapali ekip ${label}`);
    });
}
await t("ayar kapaliyken super admin de reddedilir", async () => {
    setModules(BASE_MODULES);
    sql(`update public.profiles set role='super_admin' where user_id='${userIds.baskaFirma}';`);
    try { await rejectedAsClosed(sessions.baskaFirma, "Super kapali"); }
    finally { sql(`update public.profiles set role='${people.baskaFirma.role}' where user_id='${userIds.baskaFirma}';`); }
});
await t("firma uyesi ayari kendisi acamaz", async () => {
    setModules(BASE_MODULES);
    await sessions.sahip.from("companies").update({ enabled_modules: ["admin", "product_import"] }).eq("id", A);
    assert.equal(sql(`select coalesce('product_import' = any(enabled_modules), false)::text from public.companies where id='${A}';`), "false");
});
await t("ayar acik: sahip aktarir; muhasebe ve montajci yine reddedilir", async () => {
    setModules(`${BASE_MODULES} || array['product_import']`);
    const before = count("supplier_product_prices", A);
    const { data, error } = await rpcDirect(sessions.sahip, "Acik sahip");
    assert.ifError(error);
    assert.equal((data as Array<{ status: string }>)[0].status, "inserted");
    for (const key of ["muhasebe", "montajci"]) {
        const denied = await rpcDirect(sessions[key], `Acik ${key}`);
        assert.equal(denied.error?.code, "42501");
        assert.match(denied.error!.message, /yetkiniz yok/);
    }
    assert.equal(count("supplier_product_prices", A), before + 1);
});

console.log("\n== Rol sonuclari");
const matrix: Array<[string, string, "izin" | "red"]> = [
    ["sahip", A, "izin"], ["ekip", A, "izin"], ["muhasebe", A, "red"], ["montajci", A, "red"],
    ["suresiDolmus", EXPIRED, "red"], ["lisansiBitmis", LAPSED, "red"],
];
for (const [key, companyId, expected] of matrix) {
    await t(`${key}: Excel aktarimi ve tekli ekleme ${expected === "izin" ? "izinli" : "reddedilir"}, okuma acik`, async () => {
        const before = [count("products", companyId), count("supplier_product_prices", companyId)];
        const imported = await importAs(sessions[key], companyId, `Aktarim ${key}`);
        const single = await singleAddAs(sessions[key], companyId, `Tekli ${key}`);
        const after = [count("products", companyId), count("supplier_product_prices", companyId)];
        console.log(`       aktarim=${imported}  tekli=${single}  urun ${before[0]}->${after[0]}  fiyat ${before[1]}->${after[1]}`);
        if (expected === "izin") {
            assert.equal(imported, "inserted"); assert.equal(single, "inserted/inserted");
            assert.deepEqual(after, [before[0] + 2, before[1] + 2]);
        } else {
            assert.equal(imported, "red (42501)"); assert.equal(single, "red/red"); assert.deepEqual(after, before);
        }
        const read = await sessions[key].from("suppliers").select("id").eq("company_id", companyId);
        assert.ifError(read.error); assert.ok(read.data!.length > 0, "tedarikciler okunamiyor");
    });
}
await t("baska firma: A firmasina aktaramaz, okuyamaz; kendi istegine A tedarikcisi koyamaz", async () => {
    const before = count("supplier_product_prices", A);
    assert.equal(await importAs(sessions.baskaFirma, A, "Sizma"), "red (42501)");
    const read = await sessions.baskaFirma.from("supplier_product_prices").select("id").eq("company_id", A);
    assert.equal(read.data?.length ?? 0, 0);
    const { data, error } = await sessions.baskaFirma.rpc("import_supplier_products", { p_company_id: OTHER, p_rows: [{ ...row(OTHER, "Capraz"), supplier_id: supplierOf(1) }] });
    assert.ifError(error); assert.equal((data as any[])[0].status, "error");
    assert.equal(count("supplier_product_prices", A), before);
});
await t("oturumsuz istek reddedilir", async () => {
    assert.match(await importAs(createClient(URL_, ANON, options), A, "Anonim"), /^red/);
});
await t("pasiflestirilen uye aktaramaz", async () => {
    sql(`update public.company_members set is_active=false where user_id='${userIds.ekip}';`);
    assert.equal(await importAs(sessions.ekip, A, "Pasif uye"), "red (42501)");
});

console.log("\n== 1.000 urun (gercek oturum, PostgREST, 8 sn istek siniri)");
const owner = sessions.sahip;
async function snapshot() {
    const page = (table: string, columns: string) => fetchAllRows<any>((from, to) => owner.from(table).select(columns).eq("company_id", A).order("id").range(from, to));
    const [suppliers, products, prices] = await Promise.all([page("suppliers", "id,name"), page("products", "id,name,category,pricing_mode,unit_price"), page("supplier_product_prices", "supplier_id,product_id,product_name,product_code,brand,collection_name,base_name,color_name,variant_code")]);
    for (const r of [suppliers, products, prices]) assert.ifError(r.error);
    return { suppliers: suppliers.data, products: products.data, prices: prices.data };
}
async function fileRows(prefix: string) {
    const raw = Array.from({ length: 1000 }, (_, n) => ({ raw: {
        supplier: n < 100 ? null : "Firma " + String(Math.floor(n / 100) + 1).padStart(2, "0"), code: `00${prefix}${n}`, name: `${prefix} urun ${n}`,
        category: "Stor", pricing: "m²", cost: "125,50", sale: "250,75", active: "Evet" } satisfies RawImportRow["values"] }));
    return (await readImportWorkbook(await buildImportWorkbook([], raw))).rows;
}
const durations: number[] = [];
const sendAs = (client: SupabaseClient) => async (rows: ImportPayloadRow[]) => {
    const started = Date.now();
    const { data, error } = await client.rpc("import_supplier_products", { p_company_id: A, p_rows: rows });
    durations.push(Date.now() - started);
    if (error) throw new Error(`${error.code} ${error.message}`);
    return data;
};
const rows = await fileRows("K");
await t("1.000 urun eklenir; bos tedarikci ekrandaki firmaya gider; kodlar korunur", async () => {
    const preview = classifyImportRows(rows, await snapshot(), supplierOf(1));
    assert.equal(preview.filter((r) => r.status === "valid").length, 1000);
    const before = count("supplier_product_prices", A);
    const started = Date.now();
    const outcome = await runImport(preview, sendAs(owner));
    console.log(`       toplam ${Date.now() - started} ms; 5 istek: ${durations.join(", ")} ms`);
    assert.deepEqual([outcome.inserted, outcome.failed.length], [1000, 0]);
    assert.equal(count("supplier_product_prices", A), before + 1000);
    assert.equal(sql(`select count(*) from public.supplier_product_prices where company_id='${A}' and product_code like '00K%';`), "1000");
    assert.equal(sql(`select count(*) from public.supplier_product_prices where company_id='${A}' and supplier_id='${supplierOf(1)}' and product_code like '00K%';`), "100");
});
await t("ayni dosya ikinci kez: onizlemede 0 gecerli; sunucuya zorla gonderilse de 0 yeni kayit", async () => {
    const before = [count("products", A), count("supplier_product_prices", A)];
    const existing = await snapshot();
    const again = classifyImportRows(rows, existing, supplierOf(1));
    assert.equal(again.filter((r) => r.status === "valid").length, 0);
    const forced = classifyImportRows(rows, { ...existing, products: [], prices: [] }, supplierOf(1));
    assert.equal((await runImport(forced, sendAs(owner))).inserted, 0);
    assert.deepEqual([count("products", A), count("supplier_product_prices", A)], before);
});
await t("iki oturumdan ayni anda ayni yeni dosya: toplam 1.000 kayit", async () => {
    const second = createClient(URL_, ANON, options);
    assert.ifError((await second.auth.signInWithPassword({ email: people.sahip.email, password: LOCAL_TEST_PASSWORD })).error);
    const preview = classifyImportRows(await fileRows("E"), await snapshot(), supplierOf(1));
    durations.length = 0;
    const [x, y] = await Promise.all([runImport(preview, sendAs(owner)), runImport(preview, sendAs(second))]);
    console.log(`       en uzun istek ${Math.max(...durations)} ms`);
    assert.equal(x.inserted + y.inserted, 1000);
    assert.equal(sql(`select count(*) || '/' || count(distinct (supplier_id, product_name)) from public.supplier_product_prices where company_id='${A}' and product_code like '00E%';`), "1000/1000");
});

console.log(`\n${passed} gecti, ${failed} kaldi.`);
process.exit(failed ? 1 : 0);
