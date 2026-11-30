// Migration 041, GERCEK PostgreSQL uzerinde: ayri baglantilardan es zamanli yukleme ve sure olcumu.
// Gecici bir kume kurar ve siler; mevcut sunuculara ve canli veritabanina dokunmaz.
//
//   node tests/sql/migration_041/postgres.mjs ["C:/Program Files/PostgreSQL/17/bin"]
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const bin = process.argv[2] || process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin";
const tool = (name) => path.join(bin, process.platform === "win32" ? `${name}.exe` : name);
const port = String(Number(process.env.PG_TEST_PORT) || 57000 + Math.floor(Math.random() * 900)); // Windows bazi araliklari ayirir
const root = fs.mkdtempSync(path.join(os.tmpdir(), "perdepro-pg041-"));
const data = path.join(root, "data");
const env = { ...process.env, PGCLIENTENCODING: "UTF8" };
const args = ["-h", "127.0.0.1", "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A", "-f"];
let fileNo = 0, checks = 0;

const script = (sql) => { const file = path.join(root, `q${++fileNo}.sql`); fs.writeFileSync(file, sql); return file; };
const psql = (sql) => execFileSync(tool("psql"), [...args, script(sql)], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const psqlAsync = (sql) => new Promise((resolve, reject) => {
    const child = spawn(tool("psql"), [...args, script(sql)], { env });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err))));
});
const ok = (name) => { checks++; console.log("  ok  " + name); };

const id = (n) => `41000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const COMPANY = id(100), ADMIN = id(1);
const rows = (from, count) => Array.from({ length: count }, (_, i) => {
    const n = from + i;
    return { row: i + 2, supplier_id: id(1000 + (n % 10)), code: String(n).padStart(6, "0"), name: `Ürün ${n}`, category: "stor", pricing_mode: "m2", cost_price: 10.5, unit_price: 20 };
});
/** 200'luk gruplar halinde, her biri ayri islem (istemcinin davranisi). */
const batches = (list) => Array.from({ length: Math.ceil(list.length / 200) }, (_, i) => list.slice(i * 200, i * 200 + 200));
const call = (list) => `select public.import_supplier_products('${COMPANY}', $json$${JSON.stringify(list)}$json$::jsonb);`;
const session = `set role authenticated;\nset test.uid = '${ADMIN}';\nset statement_timeout = '8s';\n`;
const statuses = (out) => out.split("\n").filter((l) => l.startsWith("[")).flatMap((l) => JSON.parse(l).map((r) => r.status));
const tally = (list) => list.reduce((m, s) => ({ ...m, [s]: (m[s] ?? 0) + 1 }), {});
const counts = () => psql("select (select count(*) from products) || '/' || (select count(*) from supplier_product_prices) || '/' || (select count(distinct (supplier_id, product_name)) from supplier_product_prices);");

execFileSync(tool("initdb"), ["-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale-provider=icu", "--icu-locale=en-US", "--locale=C"], { stdio: "ignore" });
execFileSync(tool("pg_ctl"), ["-D", data, "-w", "-l", path.join(root, "server.log"), "-o", `-p ${port} -c listen_addresses=127.0.0.1`, "start"], { stdio: "ignore" });
try {
    console.log(psql("select version();").slice(0, 40));
    const read = (f) => fs.readFileSync(f, "utf8");
    const table = read("supabase_supplier_product_prices.sql");
    psql(read("tests/sql/migration_041/fixture.sql"));
    psql(table.slice(0, table.indexOf("alter table public.supplier_product_prices enable")));
    psql(read("supabase_super_admin_write_mode_hotfix.sql"));
    psql("drop trigger trg_company_members_tenant_write on public.company_members; alter table public.company_members disable row level security;");
    psql(read("supabase_fix_supplier_product_prices_rls.sql"));
    psql(read("supabase_migration_041_supplier_product_import.sql"));
    psql(read("supabase_migration_041_supplier_product_import.sql"));
    ok("041 temiz kurulur ve ikinci kez calistirilabilir");
    psql(read("supabase_migration_042_product_variants.sql"));
    psql(read("supabase_migration_042_product_variants.sql"));
    ok("042 temiz kurulur ve ikinci kez calistirilabilir");

    psql(`insert into companies values ('${COMPANY}','A',true);
        insert into company_members(company_id,user_id,role) values ('${COMPANY}','${ADMIN}','admin');
        set test.uid = '${ADMIN}';
        insert into suppliers(id,company_id,name) select ('41000000-0000-0000-0000-' || lpad((1000+g)::text,12,'0'))::uuid, '${COMPANY}', 'Marka ' || g from generate_series(0,9) g;`);

    // 1) Kilit kaniti: ilk islem 3 sn acik kalirken ikinci baglanti ayni satirlari gonderir.
    const first = psqlAsync(`${session}begin;\n${call(rows(0, 200))}\nselect pg_sleep(3);\ncommit;`);
    await new Promise((r) => setTimeout(r, 1000));
    const started = Date.now();
    const second = await psqlAsync(session + call(rows(0, 200)));
    const waited = Date.now() - started;
    assert.deepEqual(tally(statuses(await first)), { inserted: 200 });
    assert.deepEqual(tally(statuses(second)), { duplicate: 200 });
    assert.ok(waited >= 1500, `ikinci islem beklemedi: ${waited} ms`);
    assert.equal(counts(), "200/200/200");
    ok(`ikinci baglanti kilidi bekledi (${waited} ms) ve 200 satiri mukerrer saydi`);

    // 2) Ayni 1.000 satirlik dosya dort baglantidan ayni anda.
    const file = batches(rows(1000, 1000)).map(call).join("\n");
    const t0 = Date.now();
    const parallel = await Promise.all([1, 2, 3, 4].map(() => psqlAsync(session + file)));
    assert.deepEqual(tally(parallel.flatMap(statuses)), { inserted: 1000, duplicate: 3000 });
    assert.equal(counts(), "1200/1200/1200");
    ok(`4 es zamanli yukleme: 1.000 eklendi, 3.000 mukerrer (${Date.now() - t0} ms, grup basina 8 sn siniri asilmadi)`);

    // 3) Yeniden yukleme.
    assert.deepEqual(tally(statuses(psql(session + file))), { duplicate: 1000 });
    assert.equal(counts(), "1200/1200/1200");
    ok("ayni dosya yeniden: 0 kayit");

    // 4) Bos sirkette 1.000 yeni satirin suresi; var olan kayitlar 5.000 iken.
    let slowestFill = 0;
    for (const group of batches(rows(10000, 3800))) {
        const t2 = Date.now();
        psql(session + call(group));
        slowestFill = Math.max(slowestFill, Date.now() - t2);
    }
    console.log(`      5.000 kayda kadar doldurma: en yavas istek ${slowestFill} ms`);
    const t1 = Date.now();
    assert.deepEqual(tally(statuses(psql(session + batches(rows(20000, 1000)).map(call).join("\n")))), { inserted: 1000 });
    ok(`5.000 kayit varken 1.000 yeni satir: ${Date.now() - t1} ms`);

    // En kotu durum: tek urun adinda 1.000 varyant (karsilastirma sayisi en yuksek).
    const sameName = Array.from({ length: 1000 }, (_, i) => ({ row: i + 2, supplier_id: id(1000), name: "Mat Stor", collection: "K1", color: `Renk ${i}`, variant_code: String(i).padStart(4, "0"), code: "0001", category: "stor", pricing_mode: "m2", cost_price: 1, unit_price: 2 }));
    let slowest = 0;
    for (const group of batches(sameName)) {
        const t2 = Date.now();
        assert.deepEqual(tally(statuses(psql(session + call(group)))), { inserted: 200 });
        slowest = Math.max(slowest, Date.now() - t2);
    }
    ok(`tek urun adinda 1.000 varyant: en yavas istek ${slowest} ms`);

    psql(read("supabase_migration_042_rollback.sql"));
    psql(read("supabase_migration_041_rollback.sql"));
    assert.equal(psql("select coalesce(to_regprocedure('public.import_supplier_products(uuid,jsonb)')::text, 'yok');"), "yok");
    assert.equal(counts(), "7000/7000/7000");
    ok("geri alma: fonksiyon kalkar, veri kalir");
    console.log(`\n${checks} kontrol gecti.`);
} finally {
    try { execFileSync(tool("pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "ignore" }); } catch { /* zaten durmus */ }
    fs.rmSync(root, { recursive: true, force: true });
}
