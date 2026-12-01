// Android: sistemin gercek dosya secicisiyle (DocumentsUI) .xlsx secme. Emulatorde, platforms.ts sonrasinda:
//   npx tsx tests/supabase-local/android-picker.ts <yerel .xlsx yolu>
import assert from "node:assert/strict";
import { _android } from "@playwright/test";

const file = process.argv[2];
const email = "android-sahip@qa041.test", PASSWORD = "Yerel-Test-041!";
const [device] = await _android.devices();
assert.ok(device, "cihaz yok");
await device.push(file, "/sdcard/Download/qa-secici.xlsx");
await device.shell("am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/qa-secici.xlsx").catch(() => {});
let page = await (await device.webView({ pkg: "com.curtainsaas.app" }, { timeout: 30000 })).page();
await page.evaluate((id) => { localStorage.clear(); localStorage.setItem("curtain_saas_device_id", id); location.hash = "#/login"; location.reload(); }, "qa041-android-sahip").catch(() => {});
await new Promise((r) => setTimeout(r, 3000));
page = await (await device.webView({ pkg: "com.curtainsaas.app" }, { timeout: 30000 })).page();
await page.locator('input[type="email"]').fill(email);
await page.locator('input[type="password"]').fill(PASSWORD);
await page.getByRole("button", { name: /Giriş Yap/ }).click();
await page.waitForFunction(() => !location.hash.startsWith("#/login"), undefined, { timeout: 60000 });
await page.evaluate(() => { location.hash = "#/suppliers"; });
await page.getByRole("button", { name: "Ürünler", exact: true }).first().click();
await page.getByRole("button", { name: "Excel'den Yükle" }).click();
await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

const dump = async () => { await device.shell("uiautomator dump /sdcard/ui.xml"); return (await device.shell("cat /sdcard/ui.xml")).toString(); };
const tap = async (xml: string, pattern: RegExp) => {
    const m = [...xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].find((x) => pattern.test(x[1]));
    if (!m) return false;
    await device.shell(`input tap ${Math.round((+m[2] + +m[4]) / 2)} ${Math.round((+m[3] + +m[5]) / 2)}`);
    return true;
};
// 1) Gercek "Choose File" dugmesi: sistem secicisi acilir
await page.locator('input[type="file"]').click();
let picker = "";
for (let i = 0; i < 30 && !/documentsui/i.test(picker); i++) { await new Promise((r) => setTimeout(r, 400)); picker = (await device.shell("dumpsys window | grep mCurrentFocus")).toString(); }
console.log("secici: " + picker.trim().slice(0, 120));
assert.match(picker, /documentsui/i, "dosya secicisi acilmadi");
await device.screenshot({ path: (process.env.QA_SHOTS || ".") + "/android-secici.png" });
// 2) Indirilenler > qa-secici.xlsx
let xml = await dump();
if (!/qa-secici\.xlsx/.test(xml)) {
    if (!(await tap(xml, /Downloads|İndirilenler|Download/i))) await device.shell("input keyevent 4"); // sol menu
    await new Promise((r) => setTimeout(r, 1500));
    xml = await dump();
}
assert.ok(await tap(xml, /^qa-secici\.xlsx$/), "dosya secicide qa-secici.xlsx gorunmuyor");
await new Promise((r) => setTimeout(r, 3000));
page = await (await device.webView({ pkg: "com.curtainsaas.app" }, { timeout: 30000 })).page();
const dialog = page.getByRole("dialog", { name: "Excel'den Ürün Yükle" });
await dialog.getByText("Dosya: qa-secici.xlsx").waitFor({ timeout: 60000 });
await dialog.getByRole("heading", { name: "Kartelalar (10)" }).waitFor({ timeout: 60000 });
console.log("PASS gercek dosya seciciyle secilen .xlsx onizlendi: " + (await dialog.innerText()).replace(/\s+/g, " ").slice(120, 330));
await device.shell("rm -f /sdcard/Download/qa-secici.xlsx");
await device.close();
