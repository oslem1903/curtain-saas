// Toplu urun aktarimi: Excel sablonu uretme ve .xlsx okuma (exceljs yalnizca kullanildiginda yuklenir).

import { PRICING_MODES, PRODUCT_CATEGORIES } from "../constants/productOptions.ts";
import { IMPORT_COLUMNS, MAX_IMPORT_ROWS, importKey, type ImportField, type RawImportRow } from "./productImport.ts";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
const DATA_SHEET = "Ürünler";
const TEMPLATE_ROWS = 2000;
const REASON_HEADER = "Aktarılamama Nedeni";

async function loadExcel() {
    return (await import("exceljs")).default;
}

const headerText = (column: (typeof IMPORT_COLUMNS)[number]) => (column.required ? `${column.header} *` : column.header);

/**
 * Sablon uretir. `rows` verilirse (aktarilamayan satirlar) duzeltilip yeniden yuklenebilecek
 * dosya olarak doldurulur.
 */
export async function buildImportWorkbook(
    supplierNames: string[],
    rows: Array<{ raw: RawImportRow["values"]; reason?: string }> = [],
): Promise<ArrayBuffer> {
    const ExcelJS = await loadExcel();
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(DATA_SHEET, { views: [{ state: "frozen", ySplit: 1 }] });
    const withReason = rows.some((r) => r.reason);

    IMPORT_COLUMNS.forEach((column, i) => {
        const col = ws.getColumn(i + 1);
        col.width = column.width;
        // Kod ve ad metin kalsin: bastaki sifirlar silinmesin.
        if (column.field === "code" || column.field === "name" || column.field === "supplier") col.numFmt = "@";
        const cell = ws.getCell(1, i + 1);
        cell.value = headerText(column);
        cell.font = { bold: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: column.required ? "FFFDE68A" : "FFE2E8F0" } };
    });
    if (withReason) {
        const i = IMPORT_COLUMNS.length + 1;
        ws.getColumn(i).width = 80;
        ws.getCell(1, i).value = REASON_HEADER;
        ws.getCell(1, i).font = { bold: true };
    }

    const lists: Partial<Record<ImportField, string[]>> = {
        category: PRODUCT_CATEGORIES.map((c) => c.label),
        pricing: PRICING_MODES.map((m) => m.short),
        active: ["Evet", "Hayır"],
    };
    const last = Math.max(TEMPLATE_ROWS, rows.length) + 1;
    for (let r = 2; r <= last; r++) {
        IMPORT_COLUMNS.forEach((column, i) => {
            const cell = ws.getCell(r, i + 1);
            if (column.field === "code" || column.field === "name" || column.field === "supplier") cell.numFmt = "@";
            const list = lists[column.field];
            if (list) cell.dataValidation = { type: "list", allowBlank: true, formulae: [`"${list.join(",")}"`] };
        });
    }

    rows.forEach((row, index) => {
        IMPORT_COLUMNS.forEach((column, i) => {
            const value = row.raw[column.field];
            if (value === null || value === "") return;
            const keepNumber = (column.field === "cost" || column.field === "sale") && typeof value === "number";
            ws.getCell(index + 2, i + 1).value = keepNumber ? value : String(value);
        });
        if (row.reason) ws.getCell(index + 2, IMPORT_COLUMNS.length + 1).value = row.reason;
    });

    const help = wb.addWorksheet("Açıklama");
    help.columns = [{ width: 22 }, { width: 10 }, { width: 110 }];
    help.addRow(["Sütun", "Zorunlu", "Açıklama"]).font = { bold: true };
    for (const column of IMPORT_COLUMNS) help.addRow([column.header, column.required ? "Evet" : "Hayır", column.help]);
    help.addRow([]);
    help.addRow(["Genel", "", `Ürünleri "${DATA_SHEET}" sayfasına yazın; başlık satırını değiştirmeyin. En fazla ${MAX_IMPORT_ROWS} satır. Mevcut ürünlerin üzerine yazılmaz.`]);

    const suppliers = wb.addWorksheet("Tedarikçiler");
    suppliers.columns = [{ width: 40, style: { numFmt: "@" } }];
    suppliers.addRow(["Kayıtlı tedarikçi adları"]).font = { bold: true };
    for (const name of supplierNames) suppliers.addRow([name]);

    return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

type CellValue = string | number | boolean | null;

/** exceljs hucre degerini duz degere indirger (formul sonucu, zengin metin, baglanti). */
function plainValue(value: unknown): CellValue {
    if (value === null || value === undefined) return null;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
    if (value instanceof Date) return value.toLocaleDateString("tr-TR");
    const v = value as { result?: unknown; richText?: Array<{ text: string }>; text?: unknown; error?: string; formula?: string; sharedFormula?: string };
    if (v.richText) return v.richText.map((part) => part.text).join("");
    if (v.formula !== undefined || v.sharedFormula !== undefined) return plainValue(v.result);
    if (v.text !== undefined) return plainValue(v.text);
    if (v.error) return v.error;
    return String(value);
}

export class ImportFileError extends Error {}

/** ignoredColumns: taninmadigi icin aktarilmayan basliklar (kullaniciya gosterilir). */
export async function readImportWorkbook(data: ArrayBuffer): Promise<{ rows: RawImportRow[]; ignoredColumns: string[] }> {
    const ExcelJS = await loadExcel();
    const wb = new ExcelJS.Workbook();
    try {
        await wb.xlsx.load(data);
    } catch {
        throw new ImportFileError("Dosya okunamadı. Geçerli bir .xlsx dosyası seçin.");
    }
    const ws = wb.getWorksheet(DATA_SHEET) ?? wb.worksheets[0];
    if (!ws) throw new ImportFileError("Dosyada çalışma sayfası yok.");

    const headerKey = (value: unknown) => importKey(String(plainValue(value) ?? "").replace(/\*|\(.*?\)/g, ""));
    const positions = new Map<ImportField, number>();
    const ignoredColumns: string[] = [];
    ws.getRow(1).eachCell((cell, index) => {
        const key = headerKey(cell.value);
        if (!key || key === headerKey(REASON_HEADER)) return;
        const column = IMPORT_COLUMNS.find((c) => headerKey(c.header) === key);
        if (column && !positions.has(column.field)) positions.set(column.field, index);
        else ignoredColumns.push(String(plainValue(cell.value)));
    });
    const missing = IMPORT_COLUMNS.filter((c) => c.required && !positions.has(c.field));
    if (missing.length > 0) {
        throw new ImportFileError(`Zorunlu sütun eksik: ${missing.map((c) => c.header).join(", ")}. "Excel Şablonunu İndir" ile alınan dosyayı kullanın.`);
    }

    const rows: RawImportRow[] = [];
    ws.eachRow((sheetRow, rowNumber) => {
        if (rowNumber === 1) return;
        const values = {} as Record<ImportField, CellValue>;
        let codeWasNumeric = false;
        let hasContent = false;
        for (const column of IMPORT_COLUMNS) {
            const index = positions.get(column.field);
            let value: CellValue = null;
            if (index) {
                const cell = sheetRow.getCell(index);
                value = plainValue(cell.value);
                if (column.field === "code" && typeof value === "number") {
                    // "00000" gibi ozel bicimde sifirlar gorunur ama degerde yoktur; bicimden geri kur.
                    const zeros = /^0+$/.exec(cell.numFmt ?? "")?.[0];
                    if (zeros && Number.isInteger(value) && value >= 0) value = String(value).padStart(zeros.length, "0");
                    else { value = String(value); codeWasNumeric = true; }
                }
            }
            values[column.field] = value;
            if (value !== null && String(value).trim() !== "") hasContent = true;
        }
        if (hasContent) rows.push({ rowNumber, values, codeWasNumeric });
    });

    if (rows.length === 0) throw new ImportFileError(`Dosyada ürün satırı yok ("${ws.name}" sayfası).`);
    if (rows.length > MAX_IMPORT_ROWS) throw new ImportFileError(`Dosyada ${rows.length} satır var; en fazla ${MAX_IMPORT_ROWS} satır yüklenebilir.`);
    return { rows, ignoredColumns };
}
