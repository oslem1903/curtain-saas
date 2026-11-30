import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileSpreadsheet, X } from "lucide-react";
import { getEffectiveTenantContext, supabase } from "../supabaseClient";
import { fetchAllRows } from "../utils/fetchAllRows";
import { withoutDeleted } from "../utils/softDelete";
import { shareOrDownloadBinaryFile } from "../utils/nativeShare";
import {
    classifyImportRows, groupByCollection, runImport,
    type ImportOutcome, type ImportPriceRow, type ImportProduct, type ImportSupplier, type PreviewRow,
} from "../utils/productImport";
import { MAX_IMPORT_FILE_BYTES, XLSX_MIME, buildImportWorkbook, readImportWorkbook } from "../utils/productImportExcel";

const SERVER_NOT_READY = "Excel'den yükleme için sunucu güncellemesi (migration 041 ve 042) henüz uygulanmamış. Yöneticinize bildirin.";
const MAX_LISTED = 200;

function importErrorMessage(error: any): string {
    const message = String(error?.message ?? "");
    if (error?.code === "PGRST202" || /product_code|collection_name|base_name|variant_code|\bbrand\b|import_supplier_products/.test(message)) return SERVER_NOT_READY;
    return message || "İşlem tamamlanamadı.";
}

async function loadSuppliers(companyId: string) {
    const res = await fetchAllRows<ImportSupplier>((from, to) =>
        withoutDeleted(supabase.from("suppliers").select("id,name").eq("company_id", companyId))
            .order("name").order("id").range(from, to));
    if (res.error) throw res.error;
    return res.data;
}

type RowList = Array<{ rowNumber: number; label: string; reason: string }>;

function RowTable({ title, rows, tone }: { title: string; rows: RowList; tone: string }) {
    if (rows.length === 0) return null;
    return (
        <div>
            <h4 className={`text-sm font-bold mb-2 ${tone}`}>{title} ({rows.length})</h4>
            {/* Tablo yerine liste: genel mobil tablo stili dar ekranda satirlari gizliyor. */}
            <ul className="max-h-60 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700 text-xs divide-y divide-slate-100 dark:divide-slate-800">
                {rows.slice(0, MAX_LISTED).map((row) => (
                    <li key={row.rowNumber} className="p-2 break-words">
                        <p className="font-bold">Excel satırı {row.rowNumber} · {row.label}</p>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-400">{row.reason}</p>
                    </li>
                ))}
            </ul>
            {rows.length > MAX_LISTED && (
                <p className="mt-1 text-xs text-slate-500">İlk {MAX_LISTED} satır gösteriliyor. Tamamı için sorunlu satırları indirin.</p>
            )}
        </div>
    );
}

const rowLabel = (raw: PreviewRow["raw"]) =>
    [raw.supplier, raw.brand, raw.collection, raw.code, raw.name, raw.color, raw.variantCode].filter((v) => v !== null && v !== "").join(" · ") || "-";

const MAX_GROUPS = 100;
const MAX_GROUP_PRODUCTS = 100;

function CollectionGroups({ preview }: { preview: PreviewRow[] }) {
    const groups = groupByCollection(preview);
    return (
        <div>
            <h4 className="text-sm font-bold mb-2">Kartelalar ({groups.length})</h4>
            <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                {groups.slice(0, MAX_GROUPS).map((group) => (
                    <details key={group.key} className="text-xs">
                        <summary className="cursor-pointer p-2 break-words">
                            <b>{group.title}</b> — {group.products.length} ürün, {group.rows} varyant satırı ({group.valid} geçerli)
                        </summary>
                        <ul className="px-5 pb-2 space-y-0.5 text-slate-600 dark:text-slate-400">
                            {group.products.slice(0, MAX_GROUP_PRODUCTS).map((product) => (
                                <li key={product.name} className="break-words">{product.name}: {product.variants} varyant ({product.valid} geçerli)</li>
                            ))}
                            {group.products.length > MAX_GROUP_PRODUCTS && <li>İlk {MAX_GROUP_PRODUCTS} ürün gösteriliyor.</li>}
                        </ul>
                    </details>
                ))}
            </div>
        </div>
    );
}

function Count({ label, value, className }: { label: string; value: number; className: string }) {
    return (
        <div className={`rounded-xl p-3 text-center ${className}`}>
            <p className="text-2xl font-black">{value}</p>
            <p className="text-xs font-semibold">{label}</p>
        </div>
    );
}

export function SupplierProductImportModal({ supplier, onClose, onImported }: {
    supplier: { id: string; name: string };
    onClose: () => void;
    onImported: () => void | Promise<void>;
}) {
    const [ignoredColumns, setIgnoredColumns] = useState<string[]>([]);
    const [fileName, setFileName] = useState("");
    const [preview, setPreview] = useState<PreviewRow[] | null>(null);
    const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState<"" | "template" | "reading" | "importing">("");
    const [progress, setProgress] = useState("");
    const lock = useRef(false);
    const companyRef = useRef("");

    /** Ayni anda tek islem (cift tiklama korumasi). */
    async function exclusive(kind: Exclude<typeof busy, "">, work: () => Promise<void>) {
        if (lock.current) return;
        lock.current = true;
        setBusy(kind);
        setError("");
        try {
            await work();
        } catch (e) {
            setError(importErrorMessage(e));
        } finally {
            lock.current = false;
            setBusy("");
            setProgress("");
        }
    }

    function downloadWorkbook(filename: string, rows: ImportOutcome["failed"] = []) {
        return exclusive("template", async () => {
            const ctx = await getEffectiveTenantContext();
            const suppliers = await loadSuppliers(ctx.company_id);
            const data = await buildImportWorkbook(suppliers.map((s) => s.name ?? "").filter(Boolean), rows);
            await shareOrDownloadBinaryFile({ filename, mimeType: XLSX_MIME, data });
        });
    }

    function readFile(file: File) {
        return exclusive("reading", async () => {
            setFileName(file.name);
            setPreview(null);
            setOutcome(null);
            if (!/\.xlsx$/i.test(file.name)) throw new Error("Yalnızca .xlsx dosyası yüklenebilir.");
            if (file.size > MAX_IMPORT_FILE_BYTES) throw new Error("Dosya 5 MB'tan büyük.");
            const { rows, ignoredColumns: ignored } = await readImportWorkbook(await file.arrayBuffer());

            const ctx = await getEffectiveTenantContext();
            companyRef.current = ctx.company_id;
            const [suppliers, products, prices] = await Promise.all([
                loadSuppliers(ctx.company_id),
                fetchAllRows<ImportProduct>((from, to) => supabase.from("products")
                    .select("id,name,category,pricing_mode,unit_price").eq("company_id", ctx.company_id)
                    .order("created_at").order("id").range(from, to)),
                fetchAllRows<ImportPriceRow>((from, to) => supabase.from("supplier_product_prices")
                    .select("supplier_id,product_id,product_name,product_code,brand,collection_name,base_name,color_name,variant_code").eq("company_id", ctx.company_id)
                    .order("id").range(from, to)),
            ]);
            if (products.error) throw products.error;
            if (prices.error) throw prices.error;
            setIgnoredColumns(ignored);
            setPreview(classifyImportRows(rows, { suppliers, products: products.data, prices: prices.data }, supplier.id));
        });
    }

    function startImport() {
        return exclusive("importing", async () => {
            if (!preview) return;
            const ctx = await getEffectiveTenantContext();
            // Onizleme baska firma icin yapildiysa (firma degistirme) aktarma.
            if (ctx.company_id !== companyRef.current) throw new Error("Firma değişti. Dosyayı yeniden seçin.");
            let sendError = "";
            const result = await runImport(preview, async (rows) => {
                const { data, error: rpcError } = await supabase.rpc("import_supplier_products", { p_company_id: ctx.company_id, p_rows: rows });
                if (rpcError) {
                    sendError = importErrorMessage(rpcError);
                    throw new Error(sendError);
                }
                return data ?? [];
            }, (done, total) => setProgress(`${done} / ${total}`));
            setOutcome(result);
            setPreview(null);
            if (sendError) setError(sendError);
            await onImported();
        });
    }

    const valid = preview?.filter((r) => r.status === "valid") ?? [];
    const errors = preview?.filter((r) => r.status === "error") ?? [];
    const duplicates = preview?.filter((r) => r.status === "duplicate") ?? [];
    const reviews = preview?.filter((r) => r.status === "review") ?? [];
    const problems = [...errors, ...duplicates, ...reviews].sort((a, b) => a.rowNumber - b.rowNumber);
    const noted = valid.filter((r) => r.notes.length > 0);
    const toList = (rows: PreviewRow[], pick: (r: PreviewRow) => string[]): RowList =>
        rows.map((r) => ({ rowNumber: r.rowNumber, label: rowLabel(r.raw), reason: pick(r).join(" ") }));
    const secondary = "px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-bold text-sm hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2";

    return createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-3" role="dialog" aria-modal="true" aria-label="Excel'den Ürün Yükle">
            <div className="flex w-full max-w-3xl max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-3xl bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xl">
                <div className="shrink-0 flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-lg font-black flex items-center gap-2"><FileSpreadsheet className="w-5 h-5 text-primary-600" /> Excel'den Ürün Yükle</h3>
                    <button type="button" onClick={onClose} disabled={busy === "importing"} aria-label="Kapat" className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                        Tedarikçi sütunu boş satırlar <b>{supplier.name}</b> tedarikçisine eklenir. Başka tedarikçi için sütuna firma adını yazın.
                        Mevcut ürünlerin üzerine yazılmaz.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3">
                        <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => downloadWorkbook("perdepro_urun_sablonu.xlsx")}>
                            <Download className="w-4 h-4" /> Excel Şablonunu İndir
                        </button>
                        <label className="flex-1 text-sm font-semibold">
                            <span className="sr-only">Excel dosyası (.xlsx)</span>
                            <input
                                type="file"
                                accept={`.xlsx,${XLSX_MIME}`}
                                disabled={Boolean(busy)}
                                onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = ""; // ayni dosya yeniden secilebilsin
                                    if (file) void readFile(file);
                                }}
                                className="w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary-600 file:px-4 file:py-2 file:font-bold file:text-white disabled:opacity-50"
                            />
                        </label>
                    </div>
                    {fileName && <p className="text-xs text-slate-500">Dosya: {fileName}</p>}
                    {busy === "reading" && <p role="status" className="text-sm">Dosya okunuyor...</p>}
                    {busy === "importing" && <p role="status" className="text-sm font-semibold">Aktarılıyor... {progress} (pencereyi kapatmayın)</p>}
                    {error && <p role="alert" className="rounded-lg bg-red-50 dark:bg-red-950/30 p-3 text-sm text-red-700 dark:text-red-300">{error}</p>}

                    {preview && (
                        <>
                            {ignoredColumns.length > 0 && (
                                <p role="alert" className="rounded-lg bg-amber-50 dark:bg-amber-950/30 p-3 text-sm text-amber-800 dark:text-amber-300">
                                    Tanınmayan sütunlar aktarılmayacak: {ignoredColumns.join(", ")}
                                </p>
                            )}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                <Count label="Geçerli" value={valid.length} className="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300" />
                                <Count label="Hatalı" value={errors.length} className="bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300" />
                                <Count label="Mükerrer" value={duplicates.length} className="bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300" />
                                <Count label="İncelenecek" value={reviews.length} className="bg-sky-50 text-sky-700 dark:bg-sky-950/30 dark:text-sky-300" />
                            </div>
                            <CollectionGroups preview={preview} />
                            <RowTable title="Hatalı satırlar" rows={toList(errors, (r) => r.reasons)} tone="text-red-600" />
                            <RowTable title="İncelenecek satırlar (aktarılmayacak)" rows={toList(reviews, (r) => r.reasons)} tone="text-sky-600" />
                            <RowTable title="Mükerrer satırlar (aktarılmayacak)" rows={toList(duplicates, (r) => r.reasons)} tone="text-amber-600" />
                            <RowTable title="Uyarılı geçerli satırlar" rows={toList(noted, (r) => r.notes)} tone="text-slate-600 dark:text-slate-300" />
                        </>
                    )}

                    {outcome && (
                        <>
                            <div className="grid grid-cols-2 gap-3" role="status">
                                <Count label="Eklenen ürün" value={outcome.inserted} className="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300" />
                                <Count label="Eklenemeyen" value={outcome.failed.length} className="bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300" />
                            </div>
                            <RowTable title="Eklenemeyen satırlar" tone="text-red-600"
                                rows={outcome.failed.map((r) => ({ rowNumber: r.rowNumber, label: rowLabel(r.raw), reason: r.reason }))} />
                        </>
                    )}
                </div>

                <div className="shrink-0 flex flex-col sm:flex-row gap-3 border-t border-slate-200 dark:border-slate-800 p-4"
                    style={{ paddingBottom: "max(1rem, calc(env(safe-area-inset-bottom) + 0.5rem))" }}>
                    {(outcome ? outcome.failed.length : problems.length) > 0 && (
                        <button type="button" className={secondary} disabled={Boolean(busy)}
                            onClick={() => downloadWorkbook("perdepro_aktarilamayan_urunler.xlsx",
                                outcome ? outcome.failed : problems
                                    .map((r) => ({ rowNumber: r.rowNumber, raw: r.raw, reason: r.reasons.join(" ") })))}>
                            <Download className="w-4 h-4" /> Sorunlu Satırları İndir
                        </button>
                    )}
                    <div className="flex-1" />
                    <button type="button" className={secondary} onClick={onClose} disabled={busy === "importing"}>Kapat</button>
                    {preview && (
                        <button type="button" onClick={() => void startImport()} disabled={Boolean(busy) || valid.length === 0}
                            className="min-h-11 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                            {busy === "importing" ? "Aktarılıyor..." : `Geçerli Ürünleri Aktar (${valid.length})`}
                        </button>
                    )}
                </div>
            </div>
        </div>,
        document.body,
    );
}
