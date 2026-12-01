import { computeInstallationCost } from "../utils/installationCost";
import { decorativeRail, railDescription } from "../utils/decorativeRail";
import { useMemo, useState, useEffect, useRef, Fragment } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Camera as CapacitorCamera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Capacitor } from "@capacitor/core";
import { getEffectiveTenantContext, supabase } from "../supabaseClient";
import { type RoleState } from "../auth/roles";
import { useRole } from "../context/RoleContext";
import { createReadScope } from "../utils/readScope";
import { logAction } from "../utils/audit";
import { getErrorMessage } from "../utils/errorMessage";
import { notifyPaymentReceived } from "../services/notificationManager";
import { createFinanceService } from "../services/finance";
import { computePlanForOrder, buildInstallmentPlanFromDraft } from "../utils/installments";
import PaymentSetupSection from "../components/PaymentSetupSection";
import {
    Plus,
    Trash2,
    Phone,
    Image as ImageIcon,
    PackageCheck,
    Pencil,
    X,
    Camera as CameraIcon,
    CheckCircle2,
    ChevronDown,
    MessageCircle,
    Copy,
} from "lucide-react";
import { buildSupplierMessage, distinctSupplierIds, itemsForSupplier, whatsappPhoneDigits, whatsappUrl } from "../utils/supplierWhatsapp";
import { totalWidth } from "../utils/segmentedWidth";
import SecureImage from "../components/SecureImage";
import SecureLink from "../components/SecureLink";


import { assertRowsDeleted } from "../utils/strictDelete";
import { fetchAllRows } from "../utils/fetchAllRows";
import { VariantConflictNotice } from "../components/VariantConflictNotice";
import { conflictKey, findVariant, nextColorValue, variantColorValue, variantConflicts } from "../utils/variantSelection";
type ProductType = "plicell" | "stor" | "zebra" | "tul" | "fon" | "jalousie" | "picasso" | "dikey_tul" | "dikey_stor" | "rustik" | "dekoratif_ray" | "kruvaze" | "katlamali_mekanizma" | "ip_perde" | "aksesuar" | "diger";

type OrderRow = {
    id: string;
    created_at: string | null;
    status: string | null;
    note?: string | null;
    total_amount: number | null;
    paid_amount?: number | null;
    deposit_amount?: number | null;
    remaining_amount?: number | null;
    fabric_cost?: number | null;
    mechanism_cost?: number | null;
    installation_cost?: number | null;
    labor_cost?: number | null;
    transport_cost?: number | null;
    customer_id?: string | null;
    company_id?: string | null;
    assigned_to?: string | null;
    assigned_staff_id?: string | null;
    customers?: { id?: string; name: string; phone: string; address?: string | null; email?: string | null } | null;
};

type SupplierRow = { id: string; name: string | null; phone?: string | null };

type CatalogCodePhoto = {
    id: string;
    image_url: string;
    note?: string | null;
    catalog_code?: string | null;
};

type ProductCatalogRow = {
    id: string;
    name: string | null;
    category: string | null;
    unit_price: number | null;
    cost_price: number | null;
    min_area: number | null;
    rounding_rule: number | null;
    waste_rate: number | null;
};

type OrderItemRow = {
    id: string;
    product_type: ProductType | null;
    width_cm: number | null;
    height_cm: number | null;
    qty: number | null;
    unit_price: number | null;
    line_total: number | null;
    room: string | null;
    note: string | null;
    calculation_note?: string | null;
    fabric_width_cm?: number | null;
    supplier_id?: string | null;
    supplier_unit_cost?: number | null;
    supplier_total_cost?: number | null;
    supplier_transaction_id?: string | null;
    profit?: number | null;
    area_m2?: number | null;
    product_options?: Record<string, any> | null;
    suppliers?: SupplierRow | SupplierRow[] | null;
};

type VisualPreviewRow = {
    id: string;
    preview_image_url: string | null;
    original_photo_url: string | null;
    note: string | null;
    selected_catalog_variant_id: string | null;
    catalog_variant?: {
        variant_code: string | null;
        color_name: string | null;
        price_per_m2: number | null;
        texture_image_url: string | null;
        series?: {
            product_type: string | null;
            series_code: string | null;
            model_name: string | null;
        } | Array<{
            product_type: string | null;
            series_code: string | null;
            model_name: string | null;
        }> | null;
    } | Array<{
        variant_code: string | null;
        color_name: string | null;
        price_per_m2: number | null;
        texture_image_url: string | null;
        series?: {
            product_type: string | null;
            series_code: string | null;
            model_name: string | null;
        } | Array<{
            product_type: string | null;
            series_code: string | null;
            model_name: string | null;
        }> | null;
    }> | null;
};

type PaymentRow = {
    id: string;
    payment_date: string | null;
    amount: number | null;
    method: string | null;
    note: string | null;
    reverses_payment_id?: string | null;
};

type PaymentPlanRow = {
    id: string;
    order_id: string;
    opening_total_amount: number;
    opening_paid_amount: number;
    opening_remaining_amount: number;
    status: "active" | "cancelled";
};

type PaymentPlanInstallmentRow = {
    id: string;
    plan_id: string;
    order_id: string;
    installment_no: number;
    amount: number;
    due_date: string;
};

type InstallationJobRow = {
    id: string;
    status: string | null;
    assigned_staff_id?: string | null;
    is_internal_installation?: boolean;
};

function fmtTL(n?: number | null) {
    return new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY" }).format(Number(n ?? 0));
}

function staffRoleLabel(role: string) {
    if (role === "admin") return "Yönetici";
    if (role === "installer") return "Montajci";
    if (role === "accountant") return "Muhasebe";
    return "Personel";
}

function orderStatusLabel(status?: string | null) {
    const s = String(status ?? "").toLowerCase();
    if (s === "new_order") return "Yeni Sipariş";
    if (s === "montaja_hazir") return "Montaja Hazır";
    if (s === "montaj_planlandi") return "Montaj Planlandı";
    if (s === "montajda") return "Montajda";
    if (s === "montaj_tamamlandi") return "Montaj Tamamlandı";
    if (s === "installation_ready") return "Montaja Hazır";
    if (s === "installation_planned") return "Montaj Planlandı";
    if (s === "installing") return "Montajda";
    if (s === "installation_completed") return "Montaj Tamamlandı";
    if (s === "delivered_closed") return "Teslim Edildi / Kapandı";
    if (s === "measured") return "Ölçü Alındı";
    if (s === "quoted" || s === "draft") return "Teklif Verildi";
    if (s === "approved") return "Onaylandı";
    if (s === "production") return "İmalatta";
    if (s === "installation_waiting") return "Montaj Bekliyor";
    if (s === "completed") return "Tamamlandı";
    if (s === "paid") return "Ödendi";
    if (s === "partial") return "Kısmi Ödendi";
    if (s === "open") return "Açık";
    return status || "Sipariş";
}

function extractPhotoUrls(note?: string | null) {
    const matches = String(note ?? "").match(/https?:\/\/[^\s)]+/g) ?? [];
    return Array.from(new Set(matches.filter((url) => /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url))));
}

function safeNumber(v: unknown, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
}

function productLabel(t: ProductType | string | null | undefined) {
    switch (t) {
        case "plicell": return "Plicell";
        case "stor": return "Stor";
        case "zebra": return "Zebra";
        case "tul": return "Tül";
        case "fon": return "Fon";
        case "jalousie": return "Jaluzi";
        case "dikey_tul": return "Dikey Tül";
        case "dikey_stor": return "Dikey Stor";
        case "picasso": return "Picasso";
        case "rustik": return "Rustik";
        case "dekoratif_ray": return "Dekoratif Ray";
        case "kruvaze": return "Kruvaze Perde";
        case "katlamali_mekanizma": return "Katlamalı Mekanizma";
        case "ip_perde": return "İp Perde";
        case "aksesuar": return "Aksesuar";
        default: return "Diğer";
    }
}

// installer_fee hesabı için alan — TodayRoute.jobArea ile BİREBİR AYNI.
function jobArea(job: any) {
  let w = Number(job.width || 0);
  let h = Number(job.height || 0);
  if (w <= 0 || h <= 0) return 0;
  const minW = Number(job.min_width || 0);
  const minH = Number(job.min_height || 0);
  const minArea = Number(job.min_area || 0);

  if (minW > 0 && w < minW) w = minW;
  if (minH > 0 && h < minH) h = minH;

  let area = (w * h) / 10000;
  if (minArea > 0 && area < minArea) {
      area = minArea;
  }
  return area * Math.max(1, Number(job.qty ?? 1));
}

function computeLineItem(params: {
    width_cm: number;
    height_cm: number;
    qty: number;
    unit_price: number;
    supplier_unit_cost: number;
    // Ürün kartından gelen hesap kuralları (opsiyonel — yoksa eski davranış korunur)
    min_area?: number;
    rounding_rule?: number;
    waste_rate?: number;
    // Ürün tipine özgü kurallar (NewOrder ile birebir). Diğer tiplerde etkisiz.
    product_type?: string | null;
    pile?: string | null;              // "2" | "3" (tül/fon)
    mechanism?: string | null;         // "reducer" | "standard" (jaluzi/picasso)
    control_type?: string | null;      // "tape" | "corded" (jaluzi/picasso)
}) {
    const w = Math.max(0, params.width_cm);
    const h = Math.max(0, params.height_cm);
    const qty = Math.max(1, params.qty);
    const unit = Math.max(0, params.unit_price);
    const purchaseUnit = Math.max(0, params.supplier_unit_cost);
    const rounding = Math.max(0, params.rounding_rule ?? 0);
    // Yuvarlama kuralı varsa en/boy yukarı yuvarlanır (ör. 10 cm); yoksa ham ölçü kullanılır
    const rw = rounding >= 1 ? Math.ceil(w / rounding) * rounding : w;
    const rh = rounding >= 1 ? Math.ceil(h / rounding) * rounding : h;
    let area = rw > 0 && rh > 0 ? (rw / 100) * (rh / 100) : 1;
    const waste = Math.max(0, params.waste_rate ?? 0);
    if (waste > 0) area = area * (1 + waste / 100);
    const minArea = Math.max(0, params.min_area ?? 0);
    // Eski taban (min 1 m²) korunur; ürün min. alanı bundan büyükse o uygulanır
    let effectiveArea = Math.max(area, 1, minArea);
    let line_total = effectiveArea * unit * qty;

    // Ürün tipine özgü kurallar (NewOrder ile birebir) ----------------------
    if (params.product_type === "dekoratif_ray") {
        const rail = decorativeRail(w, qty, unit);
        effectiveArea = rail.areaM2;
        line_total = rail.total;
    } else if (["rustik", "katlamali_mekanizma"].includes(params.product_type || "")) {
        effectiveArea = Math.ceil(w / 25) * 25 / 100;
        line_total = effectiveArea * unit * qty;
    } else if (["ip_perde", "aksesuar"].includes(params.product_type || "")) {
        effectiveArea = 1;
        line_total = unit * qty;
    } else if (params.product_type === "tul" || params.product_type === "fon" || params.product_type === "kruvaze") {
        // Tül/Fon: en × pile + 20 cm dikim payı → kumaş metresi (yükseklik hariç).
        // "S" (S pile) 1'e 3 perde gibi hesaplanır.
        const pile = params.pile === "3" || params.pile === "S" ? 3 : 2;
        effectiveArea = (w * pile + 20) / 100;
        line_total = effectiveArea * unit * qty;
    } else if (params.product_type === "jalousie" || params.product_type === "picasso") {
        // Jaluzi/Picasso: alan bazlı tutara redüktör ve kurdele çarpanları.
        const mf = params.mechanism === "reducer" ? 1.12 : 1;
        const cf = params.control_type === "tape" ? 1.05 : 1;
        line_total = line_total * mf * cf;
    }

    const supplier_total_cost = purchaseUnit * effectiveArea * qty;
    const profit = line_total - supplier_total_cost;
    return { area_m2: effectiveArea, line_total, supplier_total_cost, profit };
}

/** Ürün kategorisini ProductType'a normalize eder. */
function normalizeCategory(c: string | null | undefined): ProductType {
    const v = String(c ?? "").toLowerCase().trim();
    const valid = ["plicell", "stor", "zebra", "tul", "fon", "jalousie", "picasso", "dikey_tul", "dikey_stor", "rustik", "dekoratif_ray", "kruvaze", "katlamali_mekanizma", "ip_perde", "aksesuar", "diger"];
    return (valid.includes(v) ? v : "diger") as ProductType;
}

function supplierNameFromItem(item: OrderItemRow, suppliers: SupplierRow[]) {
    const joined = Array.isArray(item.suppliers) ? item.suppliers[0] : item.suppliers;
    if (joined?.name) return joined.name;
    return suppliers.find((s) => s.id === item.supplier_id)?.name || "—";
}

function canEditOrderLines(role: RoleState) {
    return role === "admin" || role === "accountant";
}

export default function OrderDetail() {
    const { id } = useParams<{ id: string }>();
    const nav = useNavigate();
    const [order, setOrder] = useState<OrderRow | null>(null);
    const [items, setItems] = useState<OrderItemRow[]>([]);
    const [itemPhotos, setItemPhotos] = useState<Record<string, CatalogCodePhoto[]>>({});
    const [expandedItemIds, setExpandedItemIds] = useState<Set<string>>(new Set());
    const { effectiveRole: role } = useRole();
    const [loadError, setLoadError] = useState("");
    const readScopeRef = useRef<ReturnType<typeof createReadScope> | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const idempotencyKeyRef = useRef<string | null>(null);
    const [staffList, setStaffList] = useState<Array<{ id: string; employeeId: string | null; userId: string | null; full_name: string; role: string; hasAccount: boolean }>>([]);
    const [assignedTo, setAssignedTo] = useState("");
    const [selfInstall, setSelfInstall] = useState(false); // orders.installation_mode = "self"
    const [jobEarningsTotal, setJobEarningsTotal] = useState(0);
    const [showNewInstaller, setShowNewInstaller] = useState(false);
    const [newInstallerName, setNewInstallerName] = useState("");
    const [newInstallerSaving, setNewInstallerSaving] = useState(false);
    const [visualPreviews, setVisualPreviews] = useState<VisualPreviewRow[]>([]);
    const [payments, setPayments] = useState<PaymentRow[]>([]);
    const [showPaymentForm, setShowPaymentForm] = useState(false);
    const [paymentAmount, setPaymentAmount] = useState("");
    const [paymentMethod, setPaymentMethod] = useState("nakit");
    const [paymentNote, setPaymentNote] = useState("");
    useEffect(() => {
        // Tahsilat içeriği değişti → yeni niyet; sonraki denemede taze anahtar üretilir.
        idempotencyKeyRef.current = null;
    }, [paymentAmount, paymentMethod, paymentNote]);
    const [paymentError, setPaymentError] = useState("");
    const [paymentSuccess, setPaymentSuccess] = useState("");
    const [paymentPlan, setPaymentPlan] = useState<PaymentPlanRow | null>(null);
    const [planInstallmentRows, setPlanInstallmentRows] = useState<PaymentPlanInstallmentRow[]>([]);
    const [showPlanForm, setShowPlanForm] = useState(false);
    const [planMode, setPlanMode] = useState<"single" | "multi">("single");
    const [planSingleDueDate, setPlanSingleDueDate] = useState("");
    const [planRows, setPlanRows] = useState<Array<{ amount: string; dueDate: string }>>([{ amount: "", dueDate: "" }]);
    const [planSaving, setPlanSaving] = useState(false);
    const [planError, setPlanError] = useState("");
    const [installationJob, setInstallationJob] = useState<InstallationJobRow | null>(null);
    const [workflowMessage, setWorkflowMessage] = useState("");
    const [workflowError, setWorkflowError] = useState("");
    const [completionLoading, setCompletionLoading] = useState(false);
    const [showCompletionConfirm, setShowCompletionConfirm] = useState(false);

    // Maliyet giriş alanları
    const [mechanismCostInput, setMechanismCostInput] = useState("");
    const [installationCostInput, setInstallationCostInput] = useState("");
    const [laborCostInput, setLaborCostInput] = useState("");
    const [transportCostInput, setTransportCostInput] = useState("");
    const [costSaving, setCostSaving] = useState(false);
    const [costSaveMsg, setCostSaveMsg] = useState("");

    const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
    const [supplierPrices, setSupplierPrices] = useState<Array<{ supplier_id: string; product_name: string | null; product_category: string | null; unit_cost: number | null; product_id?: string | null; color_name?: string | null; variant_code?: string | null; product_code?: string | null }>>([]);
    /** Kullanicinin onayladigi renk / varyant celiskisi. */
    const [pVariantConfirm, setPVariantConfirm] = useState("");
    const [itemFormError, setItemFormError] = useState("");
    const [editingItemId, setEditingItemId] = useState<string | null>(null);

    // Yeni Ürün Formu State
    const [pType, setPType] = useState<ProductType>("stor");
    const [pWidth, setPWidth] = useState("");
    const [pHeight, setPHeight] = useState("");
    const [pQty, setPQty] = useState("1");
    const [pPrice, setPPrice] = useState("");
    const [pPurchaseCost, setPPurchaseCost] = useState("");
    const [pSupplierId, setPSupplierId] = useState("");
    const [pRoom, setPRoom] = useState("");
    const [pNote, setPNote] = useState("");
    const [pSupplierNote, setPSupplierNote] = useState("");
    // Tedarikçiye WhatsApp paylaşımı (salt-okunur; DB yazmaz)
    const [shareOpen, setShareOpen] = useState(false);
    const [shareSupplierId, setShareSupplierId] = useState("");
    const [shareCopied, setShareCopied] = useState(false);
    const [pModelName, setPModelName] = useState("");
    const [pColorName, setPColorName] = useState("");
    // Ürün fotoğrafı state'leri
    const [photo, setPhoto] = useState<File | null>(null);
    const [photoPreview, setPhotoPreview] = useState<string>("");
    const photoInputRef = useRef<HTMLInputElement>(null);
    // Ürün katalog seçimi (Ürünler / Fiyat Listesi'nden otomatik doldurma)
    const [productsCatalog, setProductsCatalog] = useState<ProductCatalogRow[]>([]);
    const [pProductId, setPProductId] = useState("");
    const [pMinArea, setPMinArea] = useState(0);
    const [pRounding, setPRounding] = useState(0);
    const [pWaste, setPWaste] = useState(0);
    // Tül/fon pile ve jaluzi mekanizma/kontrol: fiyatı etkiler; düzenlemede kalemin
    // kayıtlı değerleri korunur ki sadece not/renk değişince tutar sapmasın.
    const [pPile, setPPile] = useState<"2" | "3" | "S">("2");
    const [pMechanism, setPMechanism] = useState<"reducer" | "standard">("standard");
    const [pControlType, setPControlType] = useState<"corded" | "tape">("corded");

    async function loadData() {
        readScopeRef.current?.cancel();
        if (!id) {
            setLoadError("Sipariş kimliği bulunamadı. Siparişler listesinden yeniden açın.");
            setLoading(false);
            return;
        }
        const scope = createReadScope();
        readScopeRef.current = scope;
        setLoading(true);
        setLoadError("");
        setOrder(null);
        setStaffList([]);
        setItemPhotos({});
        try {
            const tenant = await getEffectiveTenantContext();
            const { data: o, error: orderError } = await scope.read(supabase.from("orders").select("*, customers(id, name, phone, address, email)").eq("company_id", tenant.company_id).eq("id", id).is("deleted_at", null).maybeSingle());
            if (orderError) throw orderError;
            if (!o) throw new Error("Sipariş bu firmada bulunamadı veya görüntüleme yetkiniz yok. Siparişler listesini yenileyip tekrar açın.");
            // eslint-disable-next-line prefer-const
            let { data: i, error: itemsErr } = await scope.read(supabase
                .from("order_items")
                .select("*, suppliers(id, name)")
                .eq("order_id", id)
                .order("created_at"));
            if (itemsErr) {
                // Fallback: bazı kolonlar yoksa temel alanlarla dene
                const fb = await scope.read(supabase
                    .from("order_items")
                    .select("id, product_type, width_cm, height_cm, qty, unit_price, line_total, room, note, supplier_id, supplier_unit_cost, supplier_total_cost, profit, area_m2, suppliers(id, name)")
                    .eq("order_id", id)
                    .order("created_at"));
                if (fb.error) throw fb.error;
                i = fb.data;
            }

            if (o?.company_id) {
                const { data: supplierRows, error: supplierRowsError } = await scope.read(supabase
                    .from("suppliers")
                    .select("id, name, phone")
                    .eq("company_id", o.company_id)
                    .order("name", { ascending: true }));
            if (supplierRowsError) throw supplierRowsError;
                setSuppliers((supplierRows ?? []) as SupplierRow[]);

                const priceRes = await fetchAllRows((from, to) => scope.read(supabase
                    .from("supplier_product_prices")
                    .select("*")
                    .eq("company_id", o.company_id)
                    .order("id")
                    .range(from, to)));
                if (priceRes.error) throw priceRes.error;
                setSupplierPrices((priceRes.data ?? []).map((p: any) => ({
                    supplier_id: p.supplier_id,
                    product_name: p.product_name ?? p.product_type ?? null,
                    product_category: p.product_category ?? p.product_type ?? null,
                    unit_cost: p.unit_cost ?? p.unit_price ?? 0,
                    product_id: p.product_id ?? null,
                    color_name: p.color_name ?? null,
                    variant_code: p.variant_code ?? null,
                    product_code: p.product_code ?? null,
                })));

                const prodRes = await fetchAllRows((from, to) => scope.read(supabase
                    .from("products")
                    .select("*")
                    .eq("company_id", o.company_id)
                    .order("name", { ascending: true }).order("id")
                    .range(from, to)));
                if (prodRes.error) throw prodRes.error;
                setProductsCatalog((prodRes.data ?? []).filter((p: any) => p.is_active !== false) as ProductCatalogRow[]);
            } else {
                setSuppliers([]);
                setSupplierPrices([]);
                setProductsCatalog([]);
            }
            const { data: previews } = await scope.read(supabase
                .from("visual_previews")
                .select("id, preview_image_url, original_photo_url, note, selected_catalog_variant_id, catalog_variant:catalog_variants(variant_code, color_name, price_per_m2, texture_image_url, series:catalog_series(product_type, series_code, model_name))")
                .eq("order_id", id)
                .order("created_at", { ascending: false }));
            const { data: paymentRows, error: paymentRowsError } = await scope.read(supabase
                .from("payments")
                .select("id,payment_date,amount,method,note,reverses_payment_id")
                .eq("order_id", id)
                .order("payment_date", { ascending: false }));
            if (paymentRowsError) throw paymentRowsError;
            const { data: planRow, error: planRowError } = await scope.read(supabase
                .from("order_payment_plans")
                .select("id,order_id,opening_total_amount,opening_paid_amount,opening_remaining_amount,status")
                .eq("order_id", id)
                .eq("status", "active")
                .maybeSingle());
            if (planRowError) throw planRowError;
            let installmentRows: PaymentPlanInstallmentRow[] = [];
            if (planRow?.id) {
                const { data: instData, error: instDataError } = await scope.read(supabase
                    .from("order_installments")
                    .select("id,plan_id,order_id,installment_no,amount,due_date")
                    .eq("plan_id", planRow.id)
                    .order("due_date", { ascending: true }));
            if (instDataError) throw instDataError;
                installmentRows = (instData ?? []) as PaymentPlanInstallmentRow[];
            }
            const { data: jobRow, error: jobRowError } = await scope.read(supabase
                .from("installation_jobs")
                .select("id,status,assigned_staff_id,is_internal_installation")
                .eq("order_id", id)
                .maybeSingle());
            if (jobRowError) throw jobRowError;
            
            setOrder(o);
            setItems(i ?? []);

            // Fetch catalog_code_photos for each order item
            if (i && i.length > 0) {
                const photosMap: Record<string, CatalogCodePhoto[]> = {};
                for (const item of i) {
                    const { data: photos } = await scope.read(supabase
                        .from("catalog_code_photos")
                        .select("id, image_url, note, catalog_code")
                        .eq("order_item_id", item.id)
                        .order("created_at", { ascending: true }));
                    if (photos && photos.length > 0) {
                        photosMap[item.id] = photos as CatalogCodePhoto[];
                    }
                }
                setItemPhotos(photosMap);
            }

            setVisualPreviews((previews ?? []) as VisualPreviewRow[]);
            setPayments((paymentRows ?? []) as PaymentRow[]);
            setPaymentPlan((planRow ?? null) as PaymentPlanRow | null);
            setPlanInstallmentRows(installmentRows);
            // Maliyet giriş alanlarını mevcut değerlerle doldur (null → "0")
            setMechanismCostInput(String(o?.mechanism_cost ?? 0));
            setInstallationCostInput(String(o?.installation_cost ?? 0));
            setLaborCostInput(String(o?.labor_cost ?? 0));
            setTransportCostInput(String(o?.transport_cost ?? 0));
            setInstallationJob((jobRow ?? null) as InstallationJobRow | null);
            // "Kendim yapıyorum" (orders.installation_mode=self; kolon henüz yoksa sorgu hatası yok sayılır)
            let modeSelf = false;
            try {
                const { data: modeRow, error: modeErr } = await supabase.from("orders").select("installation_mode").eq("id", id).maybeSingle();
                modeSelf = !modeErr && (modeRow as any)?.installation_mode === "self";
            } catch { /* kolon yok */ }
            const isSelf = Boolean(jobRow?.is_internal_installation) || modeSelf;
            setSelfInstall(isSelf);
            // Bu siparişin hakediş toplamı (montaj maliyeti kaynağı; ödemeler maliyet değildir)
            try {
                const { data: earnRows, error: earnErr } = await supabase.from("installer_earnings").select("total_earning").eq("order_id", id);
                setJobEarningsTotal(earnErr ? 0 : (earnRows ?? []).reduce((a: number, r: any) => a + (Number(r.total_earning) || 0), 0));
            } catch { setJobEarningsTotal(0); }
            setAssignedTo(isSelf ? "__self__" : (jobRow?.assigned_staff_id || o?.assigned_staff_id || o?.assigned_to || ""));

            // The order's tenant also owns its installers, including demo/support views.
            if (o.company_id) {
                    const { data: members, error: membersError } = await scope.read(supabase
                        .from("company_members")
                        .select("user_id")
                        .eq("company_id", o.company_id));
            if (membersError) throw membersError;

                    const { data: employees, error: employeesError } = await scope.read(supabase
                        .from("employees")
                        .select("id,user_id,full_name,target_role,is_active")
                        .eq("company_id", o.company_id)
                        .eq("is_active", true)
                        .order("full_name"));
            if (employeesError) throw employeesError;

                    const userIds = (members ?? []).map((m) => m.user_id).filter(Boolean);
                    const employeeUserIds = (employees ?? []).map((employee: any) => employee.user_id).filter(Boolean);
                    const allUserIds = Array.from(new Set([...userIds, ...employeeUserIds]));
                    if (allUserIds.length > 0 || (employees ?? []).length > 0) {
                        let profiles: any[] = [];
                        if (allUserIds.length > 0) {
                            const profileRes = await scope.read(supabase
                                .from("profiles")
                                .select("user_id, full_name, role")
                                .in("user_id", allUserIds)
                                .order("full_name"));
                            if (profileRes.error) throw profileRes.error;
                            profiles = profileRes.data ?? [];
                        }

                        const profileById = new Map((profiles ?? []).map((profile) => [profile.user_id, profile]));
                        const mergedStaff = new Map<string, { id: string; employeeId: string | null; userId: string | null; full_name: string; role: string; hasAccount: boolean }>();

                        (profiles ?? []).forEach((item) => {
                            mergedStaff.set(item.user_id, {
                                id: item.user_id,
                                employeeId: null,
                                userId: item.user_id,
                                full_name: item.full_name || "İsimsiz",
                                role: item.role || "installer",
                                hasAccount: true,
                            });
                        });

                        (employees ?? []).forEach((employee: any) => {
                            // Hesabı olan montajcı user_id ile, olmayan employee.id ile listelenir.
                            // Kalıcı kimlik kuralı: orders.assigned_to = daima user_id (FK), orders.assigned_staff_id
                            // ve installation_jobs.assigned_staff_id = daima employees.id.
                            const staffId = employee.user_id || employee.id;
                            const profile = employee.user_id ? profileById.get(employee.user_id) : null;
                            mergedStaff.set(staffId, {
                                id: staffId,
                                employeeId: employee.id,
                                userId: employee.user_id || null,
                                full_name: employee.full_name || profile?.full_name || "İsimsiz",
                                role: profile?.role || employee.target_role || "installer",
                                hasAccount: Boolean(employee.user_id),
                            });
                        });

                        setStaffList(Array.from(mergedStaff.values()).sort((a, b) => a.full_name.localeCompare(b.full_name, "tr")));

                        // Backward compat: assignedTo state'i UI'ın kullandığı composite id şemasıyla
                        // eşleştir (eski kayıtlarda assigned_to/assigned_staff_id ham employeeId ya da
                        // userId taşıyabilir — staffList.id bunların birleşik hâli).
                        const rawAssignedId = jobRow?.assigned_staff_id || o?.assigned_staff_id || o?.assigned_to || "";
                        if (rawAssignedId) {
                            const resolvedStaff = Array.from(mergedStaff.values()).find(
                                (s) => s.employeeId === rawAssignedId || s.userId === rawAssignedId || s.id === rawAssignedId
                            );
                            if (resolvedStaff) setAssignedTo(resolvedStaff.id);
                        }
                    }
            }
        } catch (e) {
            if (readScopeRef.current === scope && !scope.cancelled) {
                console.error("OrderDetail load failed", e);
                setLoadError(e instanceof Error ? e.message : String((e as { message?: string })?.message || "Sipariş yüklenemedi."));
            }
        } finally {
            scope.dispose();
            if (readScopeRef.current === scope && !scope.cancelled) setLoading(false);
        }
    }

    useEffect(() => {
        void loadData();
        return () => readScopeRef.current?.cancel();
        // `loadData` is intentionally excluded to prevent unnecessary reruns.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    const previewLine = useMemo(() => computeLineItem({
        width_cm: safeNumber(pWidth),
        height_cm: safeNumber(pHeight),
        qty: safeNumber(pQty, 1),
        unit_price: safeNumber(pPrice),
        supplier_unit_cost: safeNumber(pPurchaseCost),
        min_area: pMinArea,
        rounding_rule: pRounding,
        waste_rate: pWaste,
        product_type: pType,
        pile: pPile,
        mechanism: pMechanism,
        control_type: pControlType,
    }), [pWidth, pHeight, pQty, pPrice, pPurchaseCost, pMinArea, pRounding, pWaste, pType, pPile, pMechanism, pControlType]);

    const orderPhotoUrls = useMemo(() => {
        const urls = new Set<string>();
        if (order) {
            extractPhotoUrls(order.note).forEach(u => urls.add(u));
        }
        items.forEach(it => {
            extractPhotoUrls(it.note).forEach(u => urls.add(u));
        });
        return Array.from(urls);
    }, [order, items]);

    function resetItemForm() {
        setEditingItemId(null);
        setPType("stor");
        setPWidth("");
        setPHeight("");
        setPQty("1");
        setPPrice("");
        setPPurchaseCost("");
        setPSupplierId("");
        setPRoom("");
        setPNote("");
        setPSupplierNote("");
        setPModelName("");
        setPColorName("");
        setPVariantConfirm("");
        setPProductId("");
        setPMinArea(0);
        setPRounding(0);
        setPWaste(0);
        setPPile("2");
        setPMechanism("standard");
        setPControlType("corded");
        setItemFormError("");
        setPhoto(null);
        setPhotoPreview("");
    }

    function startEditItem(item: OrderItemRow) {
        setEditingItemId(item.id);
        setPVariantConfirm("");
        setPType((item.product_type || "stor") as ProductType);
        setPWidth(String(item.width_cm ?? ""));
        setPHeight(String(item.height_cm ?? ""));
        setPQty(String(item.qty ?? 1));
        setPPrice(String(item.unit_price ?? ""));
        setPPurchaseCost(String(item.supplier_unit_cost ?? ""));
        setPSupplierId(item.supplier_id || "");
        setPRoom(item.room || "");
        
        // Extract photo from item.note
        const urls = extractPhotoUrls(item.note);
        const itemPhotoUrl = urls[0] || "";
        setPhotoPreview(itemPhotoUrl);
        setPhoto(null);

        // Remove the photo url from the displayed note
        const textNote = item.note ? item.note.replace(/https?:\/\/[^\s)]+/g, "").trim() : "";
        setPNote(textNote);

        // product_options içinden model/renk + fiyatı etkileyen tip alanlarını al
        const opts = item.product_options ?? {};
        setPModelName(opts.model_name ?? opts.product_name ?? "");
        setPColorName(opts.color_name ?? "");
        setPSupplierNote(opts.supplier_note ?? "");
        setPPile(opts.pile === "S" ? "S" : opts.pile === "3" ? "3" : "2");
        setPMechanism(opts.mechanism === "reducer" ? "reducer" : "standard");
        setPControlType(opts.control_type === "tape" ? "tape" : "corded");
        // Mevcut satır düzenlenirken kayıtlı ölçü/tutar korunur (yeni hesap kuralı uygulanmaz)
        setPProductId("");
        setPMinArea(0);
        setPRounding(0);
        setPWaste(0);
        setItemFormError("");
        window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function onPhotoChange(event: React.ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0] ?? null;
        setPhoto(file);
        if (photoPreview && !photoPreview.startsWith("data:")) URL.revokeObjectURL(photoPreview);

        if (file) {
            const reader = new FileReader();
            reader.onload = (e) => {
                const base64 = e.target?.result as string;
                setPhotoPreview(base64);
            };
            reader.readAsDataURL(file);
        } else {
            setPhotoPreview("");
        }
    }

    async function handlePhotoPick() {
        if (!Capacitor.isNativePlatform()) {
            photoInputRef.current?.click();
            return;
        }

        try {
            const captured = await CapacitorCamera.getPhoto({
                quality: 80,
                resultType: CameraResultType.Uri,
                source: CameraSource.Prompt,
                saveToGallery: false,
                promptLabelHeader: "Fotoğraf ekle",
                promptLabelPhoto: "Kameradan çek",
                promptLabelPicture: "Galeriden seç",
            });

            if (!captured.webPath) return;
            const response = await fetch(captured.webPath);
            const blob = await response.blob();
            const extension = captured.format || blob.type.split("/")[1] || "jpg";
            const file = new File([blob], `olcu-fotografi-${Date.now()}.${extension}`, { type: blob.type || `image/${extension}` });

            const reader = new FileReader();
            reader.onload = (e) => {
                const base64 = e.target?.result as string;
                setPhoto(file);
                setPhotoPreview(base64);
            };
            reader.readAsDataURL(file);
        } catch (err: any) {
            const message = String(err?.message ?? err ?? "");
            if (!/cancel|cancelled|canceled|dismiss/i.test(message)) {
                alert(`Fotoğraf alınamadı: ${message || "Kamera açılamadı."}`);
            }
        }
    }

    async function uploadPhoto(companyId: string) {
        let fileToUpload = photo;

        if (!fileToUpload && photoPreview.startsWith("data:")) {
            try {
                const res = await fetch(photoPreview);
                const blob = await res.blob();
                const name = `olcu-${Date.now()}.jpg`;
                fileToUpload = new File([blob], name, { type: blob.type });
            } catch {
                return { url: null as string | null, warning: "" };
            }
        }

        if (!fileToUpload) {
            if (photoPreview && /^https?:\/\//i.test(photoPreview)) return { url: photoPreview, warning: "" };
            return { url: null as string | null, warning: "" };
        }

        const safeName = fileToUpload.name.replace(/[^a-zA-Z0-9._-]/g, "-");
        const path = `${companyId}/${Date.now()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from("measurement-photos").upload(path, fileToUpload, { upsert: false });
        if (uploadError) return { url: null, warning: `Fotoğraf kaydı atlandı: ${uploadError.message}` };
        const { data } = supabase.storage.from("measurement-photos").getPublicUrl(path);
        return { url: data.publicUrl, warning: "" };
    }

    /** Seçili ürün için varsayılan tedarikçi ve alış fiyatını bulur. */
    function defaultSupplierForProduct(p: ProductCatalogRow): { supplierId: string; cost: number } {
        const norm = (s: string | null | undefined) => (s ?? "").trim().toLocaleLowerCase("tr-TR");
        const nameN = norm(p.name);
        const catN = norm(p.category);
        const labelN = norm(productLabel(normalizeCategory(p.category)));
        const productCost = safeNumber(p.cost_price);
        // Once secilen urunun adiyla birebir kayit; yoksa kategori eslesmesi.
        const exact = supplierPrices.filter((price) => !!nameN && norm(price.product_name) === nameN);
        const matches = exact.length > 0 ? exact : supplierPrices.filter((price) => {
            const pn = norm(price.product_name);
            const pc = norm(price.product_category);
            return pc === catN || pc === labelN || pn === catN || pn === labelN;
        });
        // Fiyatı dolu olan eşleşmeyi tercih et; yoksa ilk eşleşmeyi al
        const hit = matches.find((m) => safeNumber(m.unit_cost) > 0) ?? matches[0];
        if (hit) {
            const hitCost = safeNumber(hit.unit_cost);
            // Tedarikçi fiyatı boşsa ürün kartındaki alış fiyatına (cost_price) düş
            return { supplierId: hit.supplier_id, cost: hitCost > 0 ? hitCost : productCost };
        }
        return { supplierId: "", cost: productCost };
    }

    /**
     * Fiyat Listesi'nden ürün seçilince formu otomatik doldurur:
     * ürün türü, varsayılan tedarikçi, alış fiyatı, hesap kuralları (min alan/yuvarlama/fire)
     * ve önerilen satış fiyatı. Kullanıcı sonra tedarikçi/fiyatı değiştirebilir.
     */
    /** Formdaki kalemin bagli oldugu urun: bu islemde secilen, yoksa kayitli olan. */
    function formProductId(next = pProductId): string {
        const saved = (items.find((x) => x.id === editingItemId)?.product_options as Record<string, any> | null)?.product_id;
        return next || (typeof saved === "string" ? saved : "");
    }

    function variantCheck() {
        const productId = formProductId();
        const variant = findVariant(supplierPrices, productId);
        const productName = productsCatalog.find((x) => x.id === productId)?.name || "";
        const options = (items.find((x) => x.id === editingItemId)?.product_options ?? {}) as Record<string, any>;
        const conflicts = variantConflicts({ variant, productName, color: pColorName, model: pModelName, fieldInfo: options.field_info });
        const key = conflictKey(productId, conflicts);
        return { productId, variant, productName, conflicts, key, options, confirmed: pVariantConfirm === key };
    }

    function applyVariantValues() {
        const { productId, variant, productName, options } = variantCheck();
        if (!variant) return;
        const color = variantColorValue(variant);
        setPColorName(color);
        setPModelName(productName);
        // Geriye yalniz olcu kaydindaki eski bilgi kalir; kullanici varyanti sectigi icin onaylanmis sayilir.
        setPVariantConfirm(conflictKey(productId, variantConflicts({ variant, productName, color, model: productName, fieldInfo: options.field_info })));
        setItemFormError("");
    }

    function applyCatalogProduct(productId: string) {
        const previousVariant = findVariant(supplierPrices, formProductId());
        const nextVariant = findVariant(supplierPrices, formProductId(productId));
        if (productId) setPColorName((current) => nextColorValue(current, previousVariant, nextVariant));
        setPProductId(productId);
        if (!productId) return;
        const p = productsCatalog.find((x) => x.id === productId);
        if (!p) return;
        setPType(normalizeCategory(p.category));
        setPModelName(p.name || "");
        setPMinArea(safeNumber(p.min_area));
        setPRounding(safeNumber(p.rounding_rule));
        setPWaste(safeNumber(p.waste_rate));
        if (p.unit_price != null && safeNumber(p.unit_price) > 0) setPPrice(String(safeNumber(p.unit_price)));
        const def = defaultSupplierForProduct(p);
        setPSupplierId(def.supplierId);
        setPPurchaseCost(def.cost > 0 ? String(def.cost) : "");
    }

    // ── Kaydedilmemiş değişiklik takibi ───────────────────────────────────────
    const editingOriginal = useMemo(
        () => items.find((i) => i.id === editingItemId) ?? null,
        [items, editingItemId],
    );
    const itemFormDirty = useMemo(() => {
        if (editingItemId && editingOriginal) {
            const o = editingOriginal;
            const opts = o.product_options ?? {};
            return (
                pType !== ((o.product_type || "stor") as ProductType) ||
                pWidth !== String(o.width_cm ?? "") ||
                pHeight !== String(o.height_cm ?? "") ||
                pQty !== String(o.qty ?? 1) ||
                pPrice !== String(o.unit_price ?? "") ||
                pPurchaseCost !== String(o.supplier_unit_cost ?? "") ||
                pSupplierId !== (o.supplier_id || "") ||
                pRoom !== (o.room || "") ||
                pNote !== (o.note || "") ||
                pModelName !== (opts.model_name ?? opts.product_name ?? "") ||
                pColorName !== (opts.color_name ?? "") ||
                pSupplierNote !== (opts.supplier_note ?? "")
            );
        }
        // Yeni satır modu: anlamlı bir alan dolduysa kirli say
        return !!(pWidth || pHeight || pPrice || pModelName.trim() || pColorName.trim() || pRoom.trim() || pNote.trim() || pSupplierNote.trim() || pSupplierId);
    }, [editingItemId, editingOriginal, pType, pWidth, pHeight, pQty, pPrice, pPurchaseCost, pSupplierId, pRoom, pNote, pSupplierNote, pModelName, pColorName]);

    // Sayfa yenileme / kapatma / donanım geri tuşunda kaydedilmemiş değişiklik uyarısı
    useEffect(() => {
        if (!itemFormDirty) return;
        const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
        window.addEventListener("beforeunload", handler);
        return () => window.removeEventListener("beforeunload", handler);
    }, [itemFormDirty]);

    async function recalcAndSaveOrderTotals(nextItems: OrderItemRow[]) {
        if (!id || !order) return;
        const salesTotal = nextItems.reduce((s, x) => s + safeNumber(x.line_total), 0);
        const purchaseTotal = nextItems.reduce((s, x) => s + safeNumber(x.supplier_total_cost), 0);
        const lineProfit = nextItems.reduce((s, x) => s + safeNumber(x.profit), 0);
        const paid = safeNumber(order.paid_amount ?? order.deposit_amount);
        const remaining = Math.max(salesTotal - paid, 0);

        const { error } = await supabase.from("orders").update({
            total_amount: salesTotal,
            supplier_total_cost: purchaseTotal,
            fabric_cost: purchaseTotal,
            gross_profit: lineProfit,
            profit: lineProfit,
            remaining_amount: remaining,
        }).eq("id", id);

        if (error) throw error;
    }

    async function postSupplierDebtForLine(params: {
        companyId: string;
        orderId: string;
        orderItemId: string;
        supplierId: string;
        amount: number;
        description: string;
    }) {
        if (params.amount <= 0 || !params.supplierId) return;
        const { data, error } = await supabase
            .from("supplier_transactions")
            .insert({
                company_id: params.companyId,
                supplier_id: params.supplierId,
                order_id: params.orderId,
                order_item_id: params.orderItemId,
                transaction_date: new Date().toISOString(),
                transaction_type: "debt",
                amount: params.amount,
                description: params.description,
                reference_no: params.orderId.slice(0, 8).toUpperCase(),
            })
            .select("id")
            .single();
        if (error) {
            console.warn("Tedarikçi cari kaydı oluşturulamadı:", error.message);
            return;
        }
        if (data?.id) {
            await supabase.from("order_items").update({ supplier_transaction_id: data.id }).eq("id", params.orderItemId);
        }
    }

    function supplierNameById(sid: string) {
        return suppliers.find((s) => s.id === sid)?.name || "Tedarikçi";
    }

    // Seçili ürün + tedarikçi için kayıtlı alış fiyatını bulur (yoksa null).
    function purchaseCostForSupplier(supplierId: string): number | null {
        if (!supplierId) return null;
        const norm = (s: string | null | undefined) => (s ?? "").trim().toLocaleLowerCase("tr-TR");
        const nameN = norm(pModelName);
        const labelN = norm(productLabel(pType));
        const typeN = norm(pType);
        const own = supplierPrices.filter((p) => p.supplier_id === supplierId);
        const hit = own.find((p) => !!nameN && norm(p.product_name) === nameN) ?? own.find((p) => {
            const pn = norm(p.product_name);
            const pc = norm(p.product_category);
            return pc === labelN || pc === typeN || pn === labelN || pn === typeN;
        });
        return hit ? safeNumber(hit.unit_cost) : null;
    }

    // Tedarikçi seçimi değişince alış fiyatını otomatik doldur (satış fiyatı sabit kalır).
    function applySupplierToForm(supplierId: string) {
        setPSupplierId(supplierId);
        const cost = purchaseCostForSupplier(supplierId);
        if (cost != null && cost > 0) setPPurchaseCost(String(cost));
    }

    function buildItemPayload(photoUrl?: string | null) {
        const w = safeNumber(pWidth);
        const h = pType === "dekoratif_ray" ? 0 : safeNumber(pHeight);
        const q = Math.max(1, safeNumber(pQty, 1));
        const u = safeNumber(pPrice);
        const purchaseUnit = safeNumber(pPurchaseCost);
        const computed = computeLineItem({ width_cm: w, height_cm: h, qty: q, unit_price: u, supplier_unit_cost: purchaseUnit, min_area: pMinArea, rounding_rule: pRounding, waste_rate: pWaste, product_type: pType, pile: pPile, mechanism: pMechanism, control_type: pControlType });

        if (w <= 0 || (pType !== "dekoratif_ray" && h <= 0)) throw new Error(pType === "dekoratif_ray" ? "En 0'dan büyük olmalı." : "En ve boy 0'dan büyük olmalı.");
        if (u <= 0) throw new Error("Birim fiyat 0'dan büyük olmalı.");

        const check = variantCheck();
        if (check.conflicts.length > 0 && !check.confirmed) {
            throw new Error("Seçilen varyantla uyuşmayan renk / kod bilgisi var. Kaydetmeden önce doğrulayın.");
        }
        const colorName = pColorName.trim() || (check.variant ? variantColorValue(check.variant) : "");

        // Düzenlemede kalemin mevcut product_options'ı (field_info, parçalı en vb.) korunur;
        // en değiştiyse artık geçerli olmayan parçalı en bilgisi düşer.
        const existingOptions: Record<string, any> = { ...((items.find(x => x.id === editingItemId)?.product_options as Record<string, any> | null) ?? {}) };
        const seg = existingOptions.width_segments;
        if (seg && Number(seg.covered_cm) !== w) delete existingOptions.width_segments;
        // Yeni siparis ekraninin urun adlarindan urettigi not, urun / renk degisince eski rengi gostermesin.
        // Elle yazilmis notlara dokunulmaz.
        const autoNote = (...parts: unknown[]) => parts.filter(Boolean).join(" / ");
        const typedNote = pNote.trim();
        // Otomatik not: ilk parcasi bir urun adi, her parcasi urun adi ya da renk olan metin.
        const knownNames = new Set([existingOptions.product_name, existingOptions.model_name, ...productsCatalog.map((p) => p.name)].filter(Boolean));
        const knownColors = new Set([existingOptions.color_name, ...supplierPrices.map((p) => p.color_name)].filter(Boolean));
        const noteParts = typedNote.split(" / ");
        const wasAuto = noteParts.length > 1 && knownNames.has(noteParts[0]) && noteParts.every((part) => knownNames.has(part) || knownColors.has(part));
        const cleanNote = wasAuto ? autoNote(pModelName.trim(), pModelName.trim(), colorName) : typedNote;
        const finalNote = [cleanNote, photoUrl].filter(Boolean).join("\n");

        return {
            product_type: pType,
            width_cm: w,
            height_cm: h,
            qty: q,
            unit_price: u,
            area_m2: computed.area_m2,
            line_total: computed.line_total,
            room: pRoom.trim() || null,
            note: finalNote || null,
            supplier_id: pSupplierId || null,
            supplier_unit_cost: purchaseUnit,
            supplier_total_cost: computed.supplier_total_cost,
            profit: computed.profit,
            product_options: {
                ...existingOptions,
                // Bu islemde listeden urun / renk secildiyse kalem o urune baglanir.
                ...(pProductId ? { product_id: pProductId } : {}),
                ...(pType === "dekoratif_ray" ? { rounded_width_cm: decorativeRail(w).roundedWidth, rounded_height_cm: 0 } : {}),
                product_name: pModelName.trim() || "",
                model_name: pModelName.trim() || "",
                color_name: colorName,
                // Secilen varyantin kodu; varyantsiz urune gecilirse eski kod kalmaz.
                ...(check.variant
                    ? { variant: check.variant, product_code: check.variant.code }
                    : existingOptions.variant ? { variant: null, product_code: "" } : {}),
                supplier_note: pSupplierNote.trim() || "",
                pile: pPile,
                mechanism: pMechanism,
                control_type: pControlType,
            },
        };
    }

    async function handleSaveItem() {
        if (!id || !order) return;
        setSaving(true);
        setItemFormError("");
        try {
            const companyId = order.company_id;
            if (!companyId) throw new Error("Şirket bilgisi bulunamadı.");

            const uploaded = await uploadPhoto(companyId);
            const payload = buildItemPayload(uploaded.url);

            if (editingItemId) {
                const { error } = await supabase
                    .from("order_items")
                    .update(payload)
                    .eq("id", editingItemId);
                if (error) throw error;

                // ── Tedarikçi cari senkronizasyonu ────────────────────────────────
                // Tedarikçi değişiminde mevcut borcu MUTASYONA UĞRATMAYIZ; çünkü eski
                // tedarikçiye ödeme yapılmış olabilir. Bunun yerine eski tedarikçiye
                // "iptal" (cancel) hareketi, yeni tedarikçiye temiz bir "borç" atarız.
                const oldItem = items.find((item) => item.id === editingItemId);
                const oldTxId = oldItem?.supplier_transaction_id;
                const oldSupplierId = oldItem?.supplier_id || "";
                const oldCost = safeNumber(oldItem?.supplier_total_cost);
                const newSupplierId = payload.supplier_id || "";
                const newCost = payload.supplier_total_cost;
                const custName = order.customers?.name || "Müşteri";
                const lineLabel = `${productLabel(payload.product_type)} (${payload.room || "Alan"})`;
                const refNo = id.slice(0, 8).toUpperCase();
                const nowIso = new Date().toISOString();

                if (oldSupplierId && newSupplierId && oldSupplierId === newSupplierId) {
                    // Aynı tedarikçi — yalnızca borç tutarını güncelle
                    if (oldTxId) {
                        await supabase.from("supplier_transactions").update({
                            amount: newCost,
                            description: `Sipariş ürün güncellendi: ${custName} - ${lineLabel}`,
                        }).eq("id", oldTxId);
                    } else if (newCost > 0) {
                        await postSupplierDebtForLine({
                            companyId, orderId: id, orderItemId: editingItemId,
                            supplierId: newSupplierId, amount: newCost,
                            description: `Sipariş ürün güncellendi: ${custName} - ${lineLabel}`,
                        });
                    }
                } else if (oldSupplierId !== newSupplierId) {
                    // Tedarikçi değişti / kaldırıldı / yeni eklendi
                    // 1) Eski tedarikçinin borcunu iptal et (ödeme yapılmışsa bakiye düzeltme hareketi)
                    if (oldSupplierId && oldCost > 0) {
                        await supabase.from("supplier_transactions").insert({
                            company_id: companyId,
                            supplier_id: oldSupplierId,
                            order_id: id,
                            order_item_id: editingItemId,
                            transaction_date: nowIso,
                            transaction_type: "cancel",
                            amount: oldCost,
                            description: newSupplierId
                                ? `Tedarikçi değişikliği: ${supplierNameById(oldSupplierId)} firmasından ${supplierNameById(newSupplierId)} firmasına aktarıldı (eski borç iptal)`
                                : `Tedarikçi kaldırıldı: ${custName} - ${lineLabel}`,
                            reference_no: refNo,
                        });
                    }
                    // 2) Yeni tedarikçiye borç işle (ya da tedarikçi kaldırıldıysa bağlantıyı temizle)
                    if (newSupplierId && newCost > 0) {
                        await postSupplierDebtForLine({
                            companyId, orderId: id, orderItemId: editingItemId,
                            supplierId: newSupplierId, amount: newCost,
                            description: oldSupplierId
                                ? `Tedarikçi değişikliği: ${supplierNameById(oldSupplierId)} firmasından ${supplierNameById(newSupplierId)} firmasına aktarıldı`
                                : `Sipariş ürün eklendi: ${custName} - ${lineLabel}`,
                        });
                    } else {
                        await supabase.from("order_items").update({ supplier_transaction_id: null }).eq("id", editingItemId);
                    }
                }
            } else {
                const { data: inserted, error } = await supabase
                    .from("order_items")
                    .insert({ ...payload, order_id: id, company_id: companyId })
                    .select("id")
                    .single();
                if (error) throw error;

                if (payload.supplier_id) {
                    await postSupplierDebtForLine({
                        companyId,
                        orderId: id,
                        orderItemId: inserted.id,
                        supplierId: payload.supplier_id,
                        amount: payload.supplier_total_cost,
                        description: `Sipariş ürün eklendi: ${order.customers?.name || "Müşteri"} - ${productLabel(payload.product_type)} (${payload.room || "Alan"})`,
                    });
                }
            }

            const { data: freshItems } = await supabase
                .from("order_items")
                .select("line_total, supplier_total_cost, profit")
                .eq("order_id", id);
            await recalcAndSaveOrderTotals((freshItems ?? []) as OrderItemRow[]);
            resetItemForm();
            await loadData();
        } catch (e: unknown) {
            setItemFormError(getErrorMessage(e, "Ürün satırı kaydedilemedi."));
        } finally {
            setSaving(false);
        }
    }

    async function handleDeleteItem(itemId: string) {
        if (!id || !order) return;
        // window.confirm kaldırıldı
        setSaving(true);
        setItemFormError("");
        try {
            // Silinmeden önce tedarikçi cari iptal kaydı oluştur
            const itemToDelete = items.find((item) => item.id === itemId);
            if (itemToDelete?.supplier_id && safeNumber(itemToDelete.supplier_total_cost) > 0) {
                await supabase.from("supplier_transactions").insert({
                    company_id: order.company_id,
                    supplier_id: itemToDelete.supplier_id,
                    order_id: id,
                    order_item_id: itemId,
                    transaction_date: new Date().toISOString(),
                    transaction_type: "cancel",
                    amount: safeNumber(itemToDelete.supplier_total_cost),
                    description: `Sipariş satırı silindi: ${order.customers?.name || "Müşteri"} - ${productLabel(itemToDelete.product_type)} (${itemToDelete.room || "Alan"})`,
                    reference_no: id.slice(0, 8).toUpperCase(),
                });
            }

            const delRes = await supabase.from("order_items").delete().eq("id", itemId).select("id");
            assertRowsDeleted(delRes, "Ürün kalemi");
            if (editingItemId === itemId) resetItemForm();

            const { data: freshItems } = await supabase
                .from("order_items")
                .select("line_total, supplier_total_cost, profit")
                .eq("order_id", id);
            await recalcAndSaveOrderTotals((freshItems ?? []) as OrderItemRow[]);
            await loadData();
        } catch (e: unknown) {
            setItemFormError(getErrorMessage(e, "Ürün satırı silinemedi."));
        } finally {
            setSaving(false);
        }
    }

    async function handleUpdateAssignedTo() {
        if (!id) return;
        setSaving(true);
        try {
            if (assignedTo === "__self__") {
                // Kendim yapıyorum: dış montajcı yok, montaj maliyeti 0, montajcı borcu oluşmaz.
                const { error: clearErr } = await supabase.from("orders").update({ assigned_to: null, assigned_staff_id: null }).eq("id", id);
                if (clearErr) { alert(clearErr.message); return; }
                const { error: modeErr } = await supabase.from("orders").update({ installation_mode: "self" }).eq("id", id);
                if (modeErr && !/installation_mode|schema cache|column/i.test(modeErr.message)) { alert(modeErr.message); return; }
                const { error: jobErr } = await supabase.from("installation_jobs")
                    .update({ assigned_staff_id: null, is_internal_installation: true }).eq("order_id", id);
                if (jobErr) { alert(`Seçim kaydedildi fakat montaj işi güncellenemedi: ${jobErr.message}`); }
                else if (modeErr && !installationJob?.id) {
                    alert("Seçim bu sipariş için henüz kalıcı saklanamıyor (veritabanı güncellemesi bekleniyor). Montaj işi oluşunca tekrar seçin.");
                }
                await loadData();
                return;
            }
            const selected = staffList.find((s) => s.id === assignedTo);

            // Kalıcı kimlik kuralı: orders.assigned_to = daima user_id (auth.users FK'sı,
            // hesabı olmayanlarda null), orders.assigned_staff_id = daima employees.id.
            const orderAssignedTo = selected?.userId || null;
            const orderAssignedStaffId = selected?.employeeId || null;
            const { error } = await supabase.from("orders")
                .update({ assigned_to: orderAssignedTo, assigned_staff_id: orderAssignedStaffId })
                .eq("id", id);
            if (!error) {
                // "Kendim yapıyorum" işareti varsa kaldır (kolon yoksa sessizce geç)
                await supabase.from("orders").update({ installation_mode: null }).eq("id", id);
            }
            if (error) {
                const isFK = /foreign key|fkey|assigned_to/i.test(error.message);
                alert(isFK ? "Montajcı atanamadı: Seçilen kişi sistemde kayıtlı kullanıcı değil." : error.message);
                return;
            }

            // Montaj Takibi + Montajcı Cari bağlantısı: bu siparişin montaj işine montajcıyı işle
            // (montaj işi henüz yoksa sorun değil — "Montaja Hazır" yapılırken montajcı taşınır)
            // is_internal_installation:false — daha önce "Firma Kendisi" seçilmişse, gerçek bir
            // montajcıya atama yapıldığında bu işareti temizler (bkz. handleAssignInternal).
            const { error: assignmentError } = await supabase.from("installation_jobs")
                .update({ assigned_staff_id: orderAssignedStaffId, is_internal_installation: false })
                .eq("order_id", id);
            if (assignmentError) {
                alert(`Sipariş ataması kaydedildi fakat montaj işi güncellenemedi: ${assignmentError.message}`);
            }

            await loadData();
        } finally {
            setSaving(false);
        }
    }

    // Firma kendi montajını yapacaksa: dış montajcı ataması YOK, installer_earnings/
    // installer_transactions hiç oluşmasın (bkz. migration 007). orders tablosuna
    // dokunulmuyor — kaynak yalnızca installation_jobs.is_internal_installation.
    // Bu yüzden yalnızca montaj işi (installationJob) zaten oluşmuşsa etkinleştirilir;
    // sipariş henüz "Montaja Hazır" aşamasına gelmediyse (installation_jobs satırı
    // yoksa) bu buton kullanılamaz — tamamlama zaten aynı satırı gerektirdiği için
    // bu gerçek bir kısıtlama yaratmıyor.
    async function handleAssignInternal() {
        if (!installationJob?.id) return;
        setSaving(true);
        try {
            const { error } = await supabase.from("installation_jobs")
                .update({ assigned_staff_id: null, is_internal_installation: true })
                .eq("id", installationJob.id);
            if (error) {
                alert(error.message);
                return;
            }
            await loadData();
        } finally {
            setSaving(false);
        }
    }

    async function handleAddInstaller() {
        const name = newInstallerName.trim();
        if (!name) { alert("Montajcı adı girin."); return; }
        if (!order?.company_id) return;
        setNewInstallerSaving(true);
        try {
            // Aynı isimle kayıtlı aktif montajcı varsa yenisini oluşturma, onu seç
            const existing = staffList.find((s) => s.full_name.toLocaleLowerCase("tr-TR") === name.toLocaleLowerCase("tr-TR"));
            if (existing) {
                setAssignedTo(existing.id);
                setNewInstallerName("");
                setShowNewInstaller(false);
                return;
            }

            const { data, error } = await supabase.from("employees").insert({
                company_id: order.company_id,
                full_name: name,
                target_role: "installer",
                is_active: true,
            }).select("id, full_name").single();
            if (error) {
                if (/duplicate|unique/i.test(String(error.message || ""))) {
                    alert("Bu isimde bir montajcı zaten kayıtlı. Listeden seçebilirsiniz.");
                    return;
                }
                throw error;
            }
            setStaffList((prev) =>
                [...prev, { id: data.id, employeeId: data.id, userId: null, full_name: data.full_name || name, role: "installer", hasAccount: false }]
                    .sort((a, b) => a.full_name.localeCompare(b.full_name, "tr")));
            setAssignedTo(data.id);
            setNewInstallerName("");
            setShowNewInstaller(false);
        } catch {
            alert("Montajcı eklenemedi. Lütfen tekrar deneyin.");
        } finally {
            setNewInstallerSaving(false);
        }
    }

    async function handleSaveCosts() {
        if (!id) return;
        const mechCost    = Math.max(0, safeNumber(mechanismCostInput));
        const instCost    = Math.max(0, safeNumber(installationCostInput));
        const laborCost   = Math.max(0, safeNumber(laborCostInput));
        const transCost   = Math.max(0, safeNumber(transportCostInput));
        setCostSaving(true);
        setCostSaveMsg("");
        try {
            const { error } = await supabase
                .from("orders")
                .update({
                    mechanism_cost:    mechCost,
                    installation_cost: instCost,
                    labor_cost:        laborCost,
                    transport_cost:    transCost,
                })
                .eq("id", id);
            if (error) {
                // labor_cost / transport_cost sütunları henüz migration uygulanmamışsa
                // graceful fallback: sadece mevcut sütunları kaydet
                if (/labor_cost|transport_cost|column.*does not exist/i.test(error.message)) {
                    const { error: fallbackErr } = await supabase
                        .from("orders")
                        .update({ mechanism_cost: mechCost, installation_cost: instCost })
                        .eq("id", id);
                    if (fallbackErr) throw fallbackErr;
                    setOrder((prev) => prev ? { ...prev, mechanism_cost: mechCost, installation_cost: instCost } : prev);
                    setCostSaveMsg("⚠️ İşçilik/nakliye kaydedilemedi (migration bekleniyor). Diğer maliyetler kaydedildi.");
                    window.setTimeout(() => setCostSaveMsg(""), 5000);
                    return;
                }
                throw error;
            }
            setOrder((prev) => prev
                ? { ...prev, mechanism_cost: mechCost, installation_cost: instCost, labor_cost: laborCost, transport_cost: transCost }
                : prev
            );
            setCostSaveMsg("Maliyetler kaydedildi.");
            window.setTimeout(() => setCostSaveMsg(""), 3000);
        } catch (e: any) {
            setCostSaveMsg("Hata: " + (e?.message ?? "Kaydedilemedi."));
        } finally {
            setCostSaving(false);
        }
    }

    async function handleAddPayment() {
        if (saving) return;
        if (!id || !order) return;
        const amount = Number(paymentAmount);
        if (!Number.isFinite(amount) || amount <= 0) {
            setPaymentError("Tahsilat tutarı 0'dan büyük olmalı.");
            return;
        }
        if (amount > remaining + 0.01) {
            setPaymentError(`Tahsilat tutarı siparişin kalan borcunu (${fmtTL(remaining)}) aşamaz.`);
            return;
        }

        setSaving(true);
        setPaymentError("");
        setPaymentSuccess("");
        try {
            // Niyet başına stabil anahtar: hata/yanıt kaybında korunur, yeniden
            // denemede aynı kalır → RPC replay eder, mükerrer tahsilat olmaz.
            if (!idempotencyKeyRef.current) idempotencyKeyRef.current = crypto.randomUUID();
            // Use atomic RPC function for payment recording
            const finance = createFinanceService();
            const result = await finance.customerCollections.recordCollection({
                companyId: order.company_id!,
                orderId: id!,
                amount,
                method: paymentMethod as any || undefined,
                note: paymentNote || "Sipariş tahsilatı",
                idempotencyKey: idempotencyKeyRef.current
            });

            if (result.status !== "success") throw new Error(result.status === "error" ? result.error.message : "Ödeme kaydedilemedi.");

            // Başarılı → idempotency niyeti tamamlandı, anahtarı temizle.
            idempotencyKeyRef.current = null;

            const overpayment = result.data.overpaymentAmount ?? 0;

            // Log audit trail (fire-and-forget, don't block if it fails)
            logAction("payment_created", "payment", result.data.paymentId || "", {
                amount,
                payment_method: paymentMethod,
                order_id: id,
                timestamp: new Date().toISOString()
            }).catch(err => console.error("Audit log failed:", err));

            // Send payment confirmation email to customer (fire-and-forget)
            if (order?.customers?.email) {
              notifyPaymentReceived({
                customerEmail: order.customers.email,
                customerName: order.customers.name || "Müşteri",
                paymentId: result.data.paymentId || "",
                amount,
                paymentMethod: paymentMethod || "Belirtilmemiş",
                createdAt: new Date().toISOString(),
              }).catch(err => console.error("Payment notification failed:", err));
            }

            setPaymentAmount("");
            setPaymentNote("");
            setShowPaymentForm(false);
            setPaymentSuccess(overpayment > 0 ? `Ödeme kaydedildi. Müşteri alacaklı: ${fmtTL(overpayment)}` : "Ödeme kaydedildi.");
            await loadData();
        } catch (e: any) {
            setPaymentError(e?.message ?? "Ödeme kaydedilemedi.");
        } finally {
            setSaving(false);
        }
    }

    // Taksit satırındaki "Tahsil Et" — o anki kalan tutarı MEVCUT tahsilat
    // formuna ön doldurur. Ayrı bir ödeme sistemi/RPC YOKTUR: kullanıcı tutarı
    // değiştirebilir ve kaydettiğinde aynı handleAddPayment() → customer_record_collection
    // akışı çalışır; dağıtım her zamanki gibi FIFO'dur (bu taksite "bağlı" bir
    // ödeme oluşmaz — bkz. computePlanForOrder).
    function handleCollectInstallment(installmentRemainingAmount: number) {
        setPaymentError("");
        setPaymentSuccess("");
        setPaymentAmount(String(Math.round(installmentRemainingAmount * 100) / 100));
        setShowPaymentForm(true);
    }

    function resetPlanForm() {
        setPlanMode("single");
        setPlanSingleDueDate("");
        setPlanRows([{ amount: "", dueDate: "" }]);
        setPlanError("");
    }

    function openPlanForm() {
        resetPlanForm();
        setShowPlanForm(true);
    }

    async function submitPlan(isRebuild: boolean) {
        if (planSaving) return;
        if (!id || !order) return;
        setPlanError("");

        const draft = buildInstallmentPlanFromDraft(planMode, remaining, planSingleDueDate, planRows);
        if ("error" in draft) {
            setPlanError(draft.error);
            return;
        }
        const installments = draft.installments;

        setPlanSaving(true);
        try {
            const finance = createFinanceService();
            const params = { companyId: order.company_id!, orderId: id!, installments };
            const result = isRebuild
                ? await finance.customerInstallments.rebuildPlan(params)
                : await finance.customerInstallments.createPlan(params);

            if (result.status !== "success") {
                setPlanError(result.status === "error" ? result.error.message : "Plan kaydedilemedi.");
                return;
            }

            setShowPlanForm(false);
            resetPlanForm();
            await loadData();
        } catch (e: any) {
            setPlanError(e?.message ?? "Plan kaydedilemedi.");
        } finally {
            setPlanSaving(false);
        }
    }

    async function handleCancelPlan() {
        if (planSaving) return;
        if (!id || !order) return;
        if (!window.confirm("Bu ödeme planını iptal etmek istediğinize emin misiniz? Geçmiş taksit kayıtları saklanır, ancak plan artık aktif olmayacak.")) return;
        setPlanSaving(true);
        setPlanError("");
        try {
            const finance = createFinanceService();
            const result = await finance.customerInstallments.cancelPlan({ companyId: order.company_id!, orderId: id! });
            if (result.status !== "success") {
                setPlanError(result.status === "error" ? result.error.message : "Plan iptal edilemedi.");
                return;
            }
            await loadData();
        } catch (e: any) {
            setPlanError(e?.message ?? "Plan iptal edilemedi.");
        } finally {
            setPlanSaving(false);
        }
    }

    if (loading) return <div className="p-10 text-center font-bold">Yükleniyor...</div>;
    if (loadError) return (
        <div className="p-10 text-center" role="alert">
            <p className="font-bold">Sipariş yüklenemedi</p>
            <p className="mt-2">{loadError}</p>
            <button type="button" className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-white" onClick={() => void loadData()}>Yeniden Dene</button>
            <button type="button" className="ml-3 px-4 py-2" onClick={() => nav(-1)}>Geri Dön</button>
        </div>
    );
    if (!order) return <div className="p-10 ">Sipariş bulunamadı.</div>;

    // Yalnızca OKUR: yeni sipariş/tedarikçi hareketi/borç kaydı oluşturmaz.
    function renderSupplierShareModal() {
        const supplierIds = distinctSupplierIds(items);
        const refNo = (order?.id ?? "").slice(0, 8).toUpperCase();
        const chosen = supplierIds.includes(shareSupplierId) ? shareSupplierId : "";
        const supplier = suppliers.find(s => s.id === chosen);
        const shareItems = chosen ? itemsForSupplier(items, chosen) : [];
        const message = chosen
            ? buildSupplierMessage({
                orderNo: refNo,
                supplierName: supplier?.name || "",
                items: shareItems.map(it => ({ ...it, productLabel: productLabel(it.product_type) })),
            })
            : "";
        const phoneDigits = whatsappPhoneDigits(supplier?.phone);
        const missingSupplierItems = items.filter(it => !it.supplier_id).length;
        async function copyMessage() {
            try {
                await navigator.clipboard.writeText(message);
                setShareCopied(true);
            } catch {
                setShareCopied(false);
                window.prompt("Mesajı kopyalayın:", message);
            }
        }
        return (
            <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Tedarikçiye WhatsApp'tan Gönder">
                <div className="w-full max-w-lg rounded-3xl bg-white p-5 shadow-xl dark:bg-slate-900">
                    <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-base font-black text-slate-900 dark:text-white">Tedarikçiye WhatsApp'tan Gönder</h3>
                        <button type="button" onClick={() => setShareOpen(false)} aria-label="Kapat" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
                    </div>
                    {supplierIds.length === 0 ? (
                        <div className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-800" data-testid="share-no-supplier">Bu siparişin hiçbir kaleminde tedarikçi seçilmemiş. Önce ürün satırlarına tedarikçi atayın.</div>
                    ) : (
                        <>
                            {supplierIds.length > 1 && (
                                <label className="mb-3 block text-xs font-black uppercase tracking-wide text-slate-500">
                                    Tedarikçi seçin
                                    <select data-testid="share-supplier-select" value={chosen} onChange={e => { setShareSupplierId(e.target.value); setShareCopied(false); }} className="mt-1 w-full rounded-xl border border-slate-200 p-3 text-sm font-bold dark:border-slate-700 dark:bg-slate-950">
                                        <option value="">— Seçin —</option>
                                        {supplierIds.map(sid => <option key={sid} value={sid}>{suppliers.find(s => s.id === sid)?.name || "Tedarikçi"} ({itemsForSupplier(items, sid).length} kalem)</option>)}
                                    </select>
                                </label>
                            )}
                            {missingSupplierItems > 0 && <div className="mb-2 text-[11px] font-bold text-slate-500">{missingSupplierItems} kalemde tedarikçi seçilmediği için mesaja girmez.</div>}
                            {chosen && (
                                <>
                                    <div className="mb-1 text-xs font-black uppercase tracking-wide text-slate-500">Mesaj önizleme (göndermeden önce kontrol edin)</div>
                                    <pre data-testid="share-message" className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs text-slate-800 dark:bg-slate-800 dark:text-slate-100">{message}</pre>
                                    {!phoneDigits && (
                                        <div data-testid="share-phone-warning" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">
                                            {supplier?.phone ? "Tedarikçinin kayıtlı telefonu geçersiz görünüyor." : "Tedarikçinin kayıtlı telefonu yok."} WhatsApp açılamaz. Tedarikçi kartına geçerli bir telefon ekleyin veya mesajı kopyalayıp elle gönderin.
                                        </div>
                                    )}
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        {phoneDigits && (
                                            <a data-testid="share-open-whatsapp" href={whatsappUrl(phoneDigits, message)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-black text-white hover:bg-emerald-700">
                                                <MessageCircle className="h-4 w-4" /> WhatsApp'ta Aç
                                            </a>
                                        )}
                                        <button type="button" data-testid="share-copy" onClick={copyMessage} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-black text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200">
                                            <Copy className="h-4 w-4" /> {shareCopied ? "Kopyalandı" : "Mesajı Kopyala"}
                                        </button>
                                    </div>
                                </>
                            )}
                        </>
                    )}
                </div>
            </div>
        );
    }

    const itemSalesTotal = items.reduce((s, x) => s + safeNumber(x.line_total), 0);
    // Eski/yarım taşınmış kayıtlarda order_items boş olsa bile orders.total_amount
    // finansal başlıktaki kayıtlı toplamdır. Kullanıcıya yanlışlıkla ₺0 göstermeyelim.
    const salesTotal = items.length > 0 ? itemSalesTotal : safeNumber(order.total_amount);
    const purchaseTotal = items.reduce((s, x) => s + safeNumber(x.supplier_total_cost), 0);
    const paid = Number(order.paid_amount ?? order.deposit_amount ?? 0);
    const remaining = Math.max(salesTotal - paid, 0);
    const overpayment = Math.max(paid - salesTotal, 0);
    const linesEditable = canEditOrderLines(role);
    const showCostColumns = role === "admin" || role === "accountant";
    const canManagePlan = role === "admin" || role === "accountant";
    const planComputation = paymentPlan
        ? computePlanForOrder(
              paymentPlan,
              planInstallmentRows,
              payments.map((p) => ({ amount: p.amount, reverses_payment_id: p.reverses_payment_id })),
              salesTotal,
          )
        : null;
    const itemTableColSpan = 5 + (showCostColumns ? 2 : 0) + (linesEditable ? 1 : 0);

    async function handleMarkInstallationReady() {
        if (!id || !order) return;
        setSaving(true);
        setWorkflowError("");
        setWorkflowMessage("");
        try {
            if (installationJob) {
                setWorkflowError("Bu sipariş zaten montaj takibinde.");
                return;
            }

            const firstItem = items[0] ?? null;
            const productType = Array.from(new Set(items.map((item) => String(item.product_type ?? "").trim()).filter(Boolean))).join(", ");
            const room = Array.from(new Set(items.map((item) => item.room).filter(Boolean) as string[])).join(", ");
            const measurementNotes = items
                .map((item) => `${item.room || "Alan"}: ${item.width_cm || "-"}x${item.height_cm || "-"} cm x${item.qty || 1}`)
                .join("\n");

            // Kalıcı kimlik kuralı: installation_jobs.assigned_staff_id daima employees.id olmalı.
            // order.assigned_to bir user_id'dir — doğrudan fallback olarak kullanılmaz; yalnızca
            // staffList üzerinden o user_id'ye karşılık gelen employees kaydı bulunursa resolve edilir.
            const installationEmployeeId =
                order.assigned_staff_id ||
                staffList.find((s) => s.userId === order.assigned_to)?.employeeId ||
                null;

            const { data, error } = await supabase
                .from("installation_jobs")
                .insert([{
                    company_id: order.company_id,
                    order_id: id,
                    customer_id: order.customer_id || null,
                    customer_name: order.customers?.name || null,
                    phone: order.customers?.phone || null,
                    address: order.customers?.address || null,
                    product_type: productType || null,
                    room: room || null,
                    width: firstItem?.width_cm ?? null,
                    height: firstItem?.height_cm ?? null,
                    total_amount: Number(order.total_amount ?? salesTotal ?? 0),
                    notes: [order.note, measurementNotes].filter(Boolean).join("\n") || null,
                    status: "waiting",
                    // Siparişte montajcı seçildiyse montaj işine taşı
                    // (Montaj Takibi + Montajcı Cari bu alandan okur; kalıcı kimlik kuralı: her zaman employees.id)
                    assigned_staff_id: installationEmployeeId,
                    // "Kendim yapıyorum" seçiliyse iş baştan firma-içi olarak açılır (hakediş/borç oluşmaz)
                    ...(selfInstall ? { is_internal_installation: true } : {}),
                }])
                .select("id,status,assigned_staff_id")
                .single();

            if (error) {
                if (/installation_jobs|schema cache|could not find|does not exist/i.test(String(error.message || ""))) {
                    setWorkflowError("Montaj takip tablosu henüz Supabase'te yok veya schema cache yenilenmedi. Lütfen supabase_installation_workflow.sql migration dosyasını çalıştırın.");
                    return;
                }
                if (/duplicate|unique|installation_jobs_order_unique/i.test(String(error.message || ""))) {
                    setWorkflowError("Bu sipariş zaten montaj takibinde.");
                    return;
                }
                throw error;
            }

            const { error: updateError } = await supabase
                .from("orders")
                .update({ status: "installation_ready" })
                .eq("id", id);
            if (updateError) throw updateError;

            setInstallationJob(data as InstallationJobRow);
            setOrder((prev) => prev ? { ...prev, status: "installation_ready" } : prev);
            setWorkflowMessage("Sipariş Montaj Takibi'ne aktarıldı.");
        } catch (e: any) {
            setWorkflowError(e?.message ?? "Montaj kaydı oluşturulamadı.");
        } finally {
            setSaving(false);
        }
    }

    async function handleCompleteInstallation() {
        if (!order?.company_id || !installationJob?.id || !id) return;
        if (!installationJob.assigned_staff_id && !installationJob.is_internal_installation) {
            setWorkflowError("Montajı tamamlamak için montajcı atayın ya da \"Firma Kendisi Montaj Yapacak\" seçin.");
            return;
        }
        if (installationJob.status === "completed") {
            setWorkflowError("Bu montaj zaten tamamlanmış.");
            return;
        }
        if (completionLoading || saving) return;

        setCompletionLoading(true);
        setWorkflowError("");
        setWorkflowMessage("");
        try {
            const { data: rpcResult, error: rpcError } = await supabase.rpc(
                'update_installation_completion',
                {
                    p_company_id: order.company_id,
                    p_job_id: installationJob.id,
                    p_new_status: 'completed',
                    p_order_id: id,
                    p_order_new_status: 'montaj_tamamlandi'
                }
            );

            if (rpcError) throw rpcError;
            if (!rpcResult?.success) {
                throw new Error(rpcResult?.error || 'Montaj tamamlanamadı');
            }

            // Montajcı carisi installer_fee'den beslendiği için, RPC sonrası
            // TodayRoute ile BİREBİR AYNI formülle installer_fee'yi yaz.
            const { data: fullJob } = await supabase
                .from("installation_jobs")
                .select("*")
                .eq("id", installationJob.id)
                .eq("company_id", order.company_id)
                .maybeSingle();
            if (fullJob) {
                let fee = Number(fullJob.installer_fee || 0);
                const rate = Number(fullJob.unit_rate || 0);
                if (fee === 0 && rate > 0) {
                    if (fullJob.price_type === "m2") {
                        fee = Math.round(jobArea(fullJob) * rate * 100) / 100;
                    } else if (fullJob.price_type === "adet") {
                        const q = Math.max(1, Number(fullJob.qty || 1));
                        fee = Math.round(q * rate * 100) / 100;
                    }
                }
                await supabase.from("installation_jobs")
                    .update({ installer_fee: fee > 0 ? fee : null })
                    .eq("id", installationJob.id)
                    .eq("company_id", order.company_id);
            }

            setWorkflowMessage('✅ Montaj tamamlandı.');
            setShowCompletionConfirm(false);
            await loadData();
        } catch (e: any) {
            setWorkflowError(e?.message ?? 'Montaj tamamlanamadı.');
        } finally {
            setCompletionLoading(false);
        }
    }

    const currentInstallerId = installationJob?.assigned_staff_id || order?.assigned_staff_id || order?.assigned_to || "";
    // Backward compat: currentInstallerId eski kayıtlarda ham employeeId ya da userId olabilir;
    // staffList.id composite şema kullandığı için eşleştirmeyi alt kimliklerle de dener.
    const currentInstaller = staffList.find(
        (staff) => staff.employeeId === currentInstallerId || staff.userId === currentInstallerId || staff.id === currentInstallerId
    );

    return (
        <div className="max-w-6xl mx-auto space-y-6 pb-24 px-4">
            {/* Header / Üst Kart */}
            <div className="bg-white dark:bg-slate-900 rounded-[24px] sm:rounded-[32px] border border-slate-100 dark:border-slate-800 p-4 sm:p-6 lg:p-8 shadow-sm">
                <div className="flex flex-col md:flex-row justify-between items-start gap-6">
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-primary-600 mb-2">
                            <span className="px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-900/20 text-[10px] font-black tracking-widest uppercase text-emerald-700 dark:text-emerald-300">
                                {orderStatusLabel(order.status)}
                            </span>
                            <span className="px-3 py-1 rounded-full bg-primary-50 dark:bg-primary-900/20 text-[10px] font-black tracking-widest uppercase">
                                {order.status === 'draft' ? 'TEKLİF / ÖLÇÜ' : 'SİPARİŞ'}
                            </span>
                            <span className="text-xs text-slate-400 font-bold">Sipariş No: #{order.id.slice(0,8).toUpperCase()}</span>
                        </div>
                        {order.status !== "draft" && (
                            <button
                                type="button"
                                data-testid="supplier-whatsapp-btn"
                                onClick={() => {
                                    const ids = distinctSupplierIds(items);
                                    setShareSupplierId(ids.length === 1 ? ids[0] : "");
                                    setShareCopied(false);
                                    setShareOpen(true);
                                }}
                                className="mb-2 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white shadow-sm hover:bg-emerald-700"
                            >
                                <MessageCircle className="h-4 w-4" /> Tedarikçiye WhatsApp'tan Gönder
                            </button>
                        )}
                        <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black text-slate-900 dark:text-white uppercase tracking-tighter">
                            {order.customers?.name || "İsimsiz Müşteri"}
                        </h1>
                        <div className="mt-4 flex flex-wrap gap-4">
                            <div className="flex items-center gap-2 text-sm text-slate-500 font-medium">
                                <Phone className="w-4 h-4" /> {order.customers?.phone || "-"}
                            </div>
                        </div>
                    </div>

                    <div className="w-full bg-slate-50 dark:bg-slate-800/50 rounded-3xl p-4 text-left sm:w-auto sm:min-w-[240px] sm:p-6 sm:text-right">
                        <div className="text-[10px] text-slate-400 font-black uppercase tracking-widest mb-1">Sipariş Toplamı</div>
                        <div className="text-2xl sm:text-3xl font-black text-primary-600 tracking-tighter">{fmtTL(salesTotal)}</div>
                    </div>
                </div>

                {shareOpen && renderSupplierShareModal()}

                {(role === "admin" || role === "accountant") && (
                    <div className="mt-6 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-3">
                            <div>
                                <div className="text-xs text-slate-400 font-black uppercase tracking-widest">Atanan Montajcı</div>
                                <div className="mt-1 text-sm font-bold text-slate-700 dark:text-slate-200">
                                    {installationJob?.is_internal_installation
                                        ? "🏠 Firma Kendisi Montaj Yapıyor"
                                        : currentInstaller
                                        ? `${currentInstaller.full_name} (${staffRoleLabel(currentInstaller.role || "installer")})`
                                        : "Henüz montajcı atanmadı"}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowNewInstaller((v) => !v)}
                                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-primary-200 bg-white px-4 py-2 text-sm font-black text-primary-700 hover:bg-primary-50 dark:border-primary-900 dark:bg-slate-900 dark:text-primary-300 sm:w-auto"
                            >
                                <Plus className="w-4 h-4" />
                                Yeni Montajcı Ekle
                            </button>
                        </div>
                        {showNewInstaller && (
                            <div className="mb-3 flex flex-col sm:flex-row gap-2">
                                <input
                                    value={newInstallerName}
                                    onChange={(e) => setNewInstallerName(e.target.value)}
                                    placeholder="Montajcı adı soyadı"
                                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-sm"
                                />
                                <button
                                    onClick={handleAddInstaller}
                                    disabled={newInstallerSaving}
                                    className="w-full rounded-xl bg-primary-600 px-4 py-3 text-sm font-black text-white hover:bg-primary-700 disabled:opacity-60 sm:w-auto"
                                >
                                    {newInstallerSaving ? "Ekleniyor..." : "Ekle"}
                                </button>
                            </div>
                        )}
                        <div className="flex flex-col sm:flex-row gap-3">
                            <select
                                value={assignedTo}
                                onChange={(e) => setAssignedTo(e.target.value)}
                                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3"
                            >
                                <option value="">Montajcı seç / atamayı kaldır</option>
                                <option value="__self__">Kendim yapıyorum (montajcı yok, montaj maliyeti 0)</option>
                                {staffList.map((staff) => (
                                    <option key={staff.id} value={staff.id}>
                                        {staff.full_name} ({staffRoleLabel(staff.role)})
                                    </option>
                                ))}
                            </select>
                            <button
                                onClick={handleUpdateAssignedTo}
                                disabled={saving || assignedTo === (selfInstall ? "__self__" : (currentInstaller?.id ?? currentInstallerId))}
                                className="w-full px-5 py-3 rounded-xl bg-primary-600 text-white font-bold disabled:opacity-60 sm:w-auto"
                            >
                                {saving ? "Kaydediliyor..." : currentInstallerId ? "Montajcıyı Değiştir" : "Montajcıyı Ata"}
                            </button>
                        </div>
                        {installationJob?.id && installationJob.status !== "completed" && (
                            <button
                                type="button"
                                onClick={handleAssignInternal}
                                disabled={saving || Boolean(installationJob?.is_internal_installation)}
                                className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 sm:w-auto"
                            >
                                {installationJob?.is_internal_installation ? "🏠 Firma Kendisi Montaj Yapacak (seçili)" : "🏠 Firma Kendisi Montaj Yapacak"}
                            </button>
                        )}
                        {staffList.length === 0 ? (
                            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-800">
                                Henüz montajcı kartı yok. "Yeni Montajcı Ekle" ile hemen oluşturabilirsiniz.
                            </div>
                        ) : null}
                    </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-8 pt-6 border-t border-slate-50 dark:border-slate-800">
                    <div className="p-4 rounded-2xl bg-emerald-50/50 dark:bg-emerald-900/10 border border-emerald-100/50">
                        <div className="text-[10px] text-emerald-600 font-black mb-1">TAHSİLAT</div>
                        <div className="text-xl font-black text-emerald-700">{fmtTL(paid)}</div>
                    </div>
                    <div className="p-4 rounded-2xl bg-rose-50/50 dark:bg-rose-900/10 border border-rose-100/50">
                        <div className="text-[10px] text-rose-600 font-black mb-1">KALAN</div>
                        <div className="text-xl font-black text-rose-700">{fmtTL(remaining)}</div>
                    </div>
                    {overpayment > 0 ? (
                        <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-900/10 border border-blue-100">
                            <div className="text-[10px] text-blue-600 font-black mb-1">MÜŞTERİ ALACAKLI</div>
                            <div className="text-xl font-black text-blue-700">{fmtTL(overpayment)}</div>
                        </div>
                    ) : null}
                    {(role === 'admin' || role === 'accountant') && (
                        <button type="button" onClick={() => setShowPaymentForm((value) => !value)} className="bg-emerald-600 hover:bg-emerald-700 text-white p-4 rounded-2xl font-black shadow-lg shadow-emerald-600/20 transition-all flex items-center justify-center gap-2">
                             + Ödeme Ekle
                        </button>
                    )}
                </div>

                {paymentSuccess ? <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-700">{paymentSuccess}</div> : null}
                {workflowError ? <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-800">{workflowError}</div> : null}
                {workflowMessage ? <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-700">{workflowMessage}</div> : null}

                {(role === "admin" || role === "accountant") ? (
                    <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-slate-100 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                            <div>
                                <div className="text-xs font-black uppercase tracking-widest text-slate-400">Montaj İş Akışı</div>
                                <div className="mt-1 text-sm font-bold text-slate-700 dark:text-slate-200">
                                    {installationJob ? (
                                        installationJob.status === "completed"
                                            ? "✅ Bu montaj tamamlanmış."
                                            : `Bu sipariş montaj takibinde (${installationJob.status || "waiting"}).`
                                    ) : "Üretim tamamlandıysa siparişi montaj takibine aktarın."}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => installationJob ? nav("/installations") : void handleMarkInstallationReady()}
                                disabled={saving}
                                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-black text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                            >
                                <PackageCheck className="h-5 w-5" />
                                {installationJob ? "Montaj Takibine Git" : "Montaja Hazır"}
                            </button>
                        </div>

                        {installationJob && installationJob.status !== "completed" && (
                            <div className="flex flex-col sm:flex-row gap-3">
                                {!installationJob.assigned_staff_id && !installationJob.is_internal_installation ? (
                                    <div className="w-full sm:w-auto text-sm font-bold text-amber-700 bg-amber-50 dark:bg-amber-900/20 dark:text-amber-200 rounded-xl px-4 py-2">
                                        ⚠️ Montajı tamamlamak için önce montajcı atayın ya da "Firma Kendisi Montaj Yapacak" seçin.
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setShowCompletionConfirm(true)}
                                        disabled={completionLoading || saving || (!installationJob.assigned_staff_id && !installationJob.is_internal_installation)}
                                        className="flex-1 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-black text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none"
                                    >
                                        {completionLoading ? "⏳ Tamamlanıyor..." : "✅ Montaj Tamamlandı"}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                ) : null}

                {showCompletionConfirm && installationJob && (
                    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl max-w-sm w-full p-6 max-h-[calc(100dvh-2rem)] overflow-y-auto">
                            <div className="flex justify-center mb-4">
                                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/40">
                                    <CheckCircle2 className="h-8 w-8 text-emerald-600" />
                                </div>
                            </div>
                            <h2 className="text-center text-lg font-black text-slate-900 dark:text-white mb-2">Montaj Tamamlansın mı?</h2>
                            <p className="text-center text-sm text-slate-600 dark:text-slate-400 mb-4">
                                <strong>{order.customers?.name || "Bu sipariş"}</strong> için montajı tamamlamak istiyor musunuz?
                                {installationJob.is_internal_installation
                                    ? " Bu montaj firma tarafından yapıldığı için hakediş/cari kaydı oluşturulmayacak."
                                    : " Montajcı hakedişi otomatik oluşturulacak."}
                            </p>
                            <div className="flex gap-3">
                                <button
                                    type="button"
                                    onClick={() => setShowCompletionConfirm(false)}
                                    disabled={completionLoading}
                                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-sm font-black text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
                                >
                                    İptal
                                </button>
                                <button
                                    type="button"
                                    onClick={handleCompleteInstallation}
                                    disabled={completionLoading}
                                    className="flex-1 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-black text-white hover:bg-emerald-700 disabled:opacity-60 shadow-lg shadow-emerald-600/20"
                                >
                                    {completionLoading ? "İşleniyor..." : "✅ Evet, Tamamla"}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {showPaymentForm ? (
                    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
                        <div className="flex max-h-full w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl dark:bg-slate-900 sm:max-w-lg sm:rounded-3xl">
                            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 p-5 dark:border-slate-800">
                                <h3 className="text-lg font-black text-slate-900 dark:text-white">Ödeme Ekle</h3>
                                <button type="button" onClick={() => setShowPaymentForm(false)} className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
                                    <X className="h-5 w-5" />
                                </button>
                            </div>

                            <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-3">
                                {paymentError ? <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-700">{paymentError}</div> : null}
                                <label className="block">
                                    <span className="mb-1 block text-xs font-black uppercase tracking-widest text-slate-400">Tahsilat Tutarı</span>
                                    <input type="number" min={0} value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} className="min-h-12 w-full rounded-xl border border-emerald-200 bg-white px-4 font-bold outline-none dark:border-emerald-900 dark:bg-slate-900" placeholder="0,00" autoFocus />
                                </label>
                                <label className="block">
                                    <span className="mb-1 block text-xs font-black uppercase tracking-widest text-slate-400">Ödeme Yöntemi</span>
                                    <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className="min-h-12 w-full rounded-xl border border-emerald-200 bg-white px-4 font-bold outline-none dark:border-emerald-900 dark:bg-slate-900">
                                        <option value="nakit">Nakit</option>
                                        <option value="kart">Kart</option>
                                        <option value="havale">Havale/EFT</option>
                                        <option value="diger">Diğer</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className="mb-1 block text-xs font-black uppercase tracking-widest text-slate-400">Açıklama</span>
                                    <input value={paymentNote} onChange={(e) => setPaymentNote(e.target.value)} className="min-h-12 w-full rounded-xl border border-emerald-200 bg-white px-4 font-bold outline-none dark:border-emerald-900 dark:bg-slate-900" placeholder="İsteğe bağlı" />
                                </label>
                            </div>

                            <div className="flex shrink-0 gap-3 border-t border-slate-100 p-5 dark:border-slate-800" style={{ paddingBottom: "max(1.25rem, calc(env(safe-area-inset-bottom) + 0.75rem))" }}>
                                <button type="button" onClick={() => setShowPaymentForm(false)} disabled={saving} className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm font-black text-slate-600 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
                                    İptal
                                </button>
                                <button type="button" onClick={handleAddPayment} disabled={saving} className="flex-1 min-h-12 rounded-xl bg-emerald-600 px-5 font-black text-white disabled:opacity-60">
                                    {saving ? "Kaydediliyor..." : "Kaydet"}
                                </button>
                            </div>
                        </div>
                    </div>
                ) : null}

                {payments.length > 0 ? (
                    <div className="mt-4 rounded-2xl border border-slate-100 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="text-xs font-black uppercase tracking-widest text-slate-400">Tahsilat Geçmişi</div>
                        <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                            {payments.map((payment) => (
                                <div key={payment.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                                    <div>
                                        <div className="font-black">{fmtTL(payment.amount)}</div>
                                        <div className="text-xs text-slate-500">{payment.method || "Ödeme"} - {payment.note || "Açıklama yok"}</div>
                                    </div>
                                    <div className="text-xs font-bold text-slate-500">{payment.payment_date ? new Date(payment.payment_date).toLocaleDateString("tr-TR") : "-"}</div>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : null}

                <div className="mt-4 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4 dark:border-indigo-900/40 dark:bg-indigo-900/10">
                    <div className="flex items-center justify-between gap-3">
                        <div className="text-xs font-black uppercase tracking-widest text-indigo-500">Ödeme Planı</div>
                        {canManagePlan && !paymentPlan && remaining > 0.01 && !showPlanForm ? (
                            <button type="button" onClick={openPlanForm} className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-black text-white hover:bg-indigo-700">
                                Tek Vade Belirle / Taksitlendir
                            </button>
                        ) : null}
                    </div>

                    {planComputation ? (
                        <div className="mt-3 space-y-3">
                            <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-2 text-[11px] font-bold text-indigo-700 dark:border-indigo-900/40 dark:bg-indigo-950/20 dark:text-indigo-300">
                                ℹ Tahsilat en eski açık taksitten başlayarak dağıtılır.
                            </div>
                            {planComputation.isStale ? (
                                <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                                    ⚠ Sipariş tutarı plan oluşturulduğundan beri değişmiş. Planı güncel duruma göre yeniden oluşturun.
                                </div>
                            ) : null}
                            {planComputation.isInconsistent ? (
                                <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-2 text-xs font-bold text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
                                    ⚠ Plan tutarsız: plan oluşturulmadan önceki bir tahsilat sonradan iptal edilmiş görünüyor. Gerçek kalan bakiye planın kapsadığı tutarı aşıyor. Planı yeniden oluşturun.
                                </div>
                            ) : null}

                            <div className="overflow-x-auto rounded-xl border border-indigo-100 dark:border-indigo-900/40">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="bg-indigo-100/50 dark:bg-indigo-900/20">
                                            <th className="px-3 py-2 text-left text-[10px] font-black uppercase text-indigo-600">Taksit</th>
                                            <th className="px-3 py-2 text-right text-[10px] font-black uppercase text-indigo-600">Tutar</th>
                                            <th className="px-3 py-2 text-right text-[10px] font-black uppercase text-indigo-600">Kalan</th>
                                            <th className="px-3 py-2 text-left text-[10px] font-black uppercase text-indigo-600">Vade</th>
                                            <th className="px-3 py-2 text-left text-[10px] font-black uppercase text-indigo-600">Durum</th>
                                            {canManagePlan ? <th className="px-3 py-2 text-right text-[10px] font-black uppercase text-indigo-600">İşlem</th> : null}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {planComputation.installments.map((inst) => (
                                            <tr key={inst.id} className="border-t border-indigo-50 dark:border-indigo-900/20">
                                                <td className="px-3 py-2 font-bold">{inst.installment_no}/{planComputation.installments.length}</td>
                                                <td className="px-3 py-2 text-right">{fmtTL(inst.amount)}</td>
                                                <td className="px-3 py-2 text-right font-bold">{fmtTL(inst.remainingAmount)}</td>
                                                <td className="px-3 py-2">{new Date(`${inst.due_date}T12:00:00`).toLocaleDateString("tr-TR")}</td>
                                                <td className="px-3 py-2">
                                                    <span className={
                                                        inst.status === "paid" ? "rounded-lg bg-emerald-100 px-2 py-1 text-[10px] font-black text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" :
                                                        inst.status === "partial" ? "rounded-lg bg-amber-100 px-2 py-1 text-[10px] font-black text-amber-700 dark:bg-amber-900/30 dark:text-amber-300" :
                                                        inst.status === "overdue" ? "rounded-lg bg-red-100 px-2 py-1 text-[10px] font-black text-red-700 dark:bg-red-900/30 dark:text-red-300" :
                                                        "rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-black text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                                    }>
                                                        {inst.status === "paid" ? "Ödendi" : inst.status === "partial" ? "Kısmi" : inst.status === "overdue" ? `Gecikti (${inst.daysUntilDue * -1} gün)` : `${inst.daysUntilDue} gün kaldı`}
                                                    </span>
                                                </td>
                                                {canManagePlan ? (
                                                    <td className="px-3 py-2 text-right">
                                                        {inst.status !== "paid" ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleCollectInstallment(inst.remainingAmount)}
                                                                title="Tahsilat formunu bu taksidin kalan tutarıyla ön doldurur; tutarı değiştirebilirsiniz. Ödeme yine en eski açık taksitten başlayarak dağıtılır."
                                                                className="rounded-lg border border-emerald-300 px-2.5 py-1 text-[10px] font-black text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300"
                                                            >
                                                                Tahsil Et
                                                            </button>
                                                        ) : null}
                                                    </td>
                                                ) : null}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {canManagePlan ? (
                                <div className="flex flex-wrap gap-2">
                                    <button type="button" onClick={openPlanForm} className="rounded-xl border border-indigo-300 px-4 py-2 text-xs font-black text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:text-indigo-300">
                                        Planı Yeniden Oluştur
                                    </button>
                                    <button type="button" onClick={handleCancelPlan} disabled={planSaving} className="rounded-xl border border-red-300 px-4 py-2 text-xs font-black text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-900/50 dark:text-red-300">
                                        Planı İptal Et
                                    </button>
                                </div>
                            ) : null}
                        </div>
                    ) : !showPlanForm ? (
                        <div className="mt-2 text-xs font-bold text-slate-500">
                            {remaining > 0.01 ? "Bu sipariş için henüz bir ödeme planı yok." : "Kalan borç yok."}
                        </div>
                    ) : null}

                    {showPlanForm ? (
                        <div className="mt-3 space-y-3 rounded-xl border border-indigo-200 bg-white p-4 dark:border-indigo-900/50 dark:bg-slate-900">
                            <div className="flex items-center justify-between">
                                <div className="text-xs font-black text-slate-500">Kalan borç: {fmtTL(remaining)}</div>
                                <button type="button" onClick={() => setShowPlanForm(false)} className="text-slate-400 hover:text-slate-600">✕</button>
                            </div>
                            <PaymentSetupSection
                                remainingAmount={remaining}
                                mode={planMode}
                                onModeChange={setPlanMode}
                                singleDueDate={planSingleDueDate}
                                onSingleDueDateChange={setPlanSingleDueDate}
                                rows={planRows}
                                onRowsChange={setPlanRows}
                                formatMoney={fmtTL}
                            />

                            {planError ? <div className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700 dark:bg-red-950/30 dark:text-red-300">{planError}</div> : null}

                            <button
                                type="button"
                                onClick={() => submitPlan(!!paymentPlan)}
                                disabled={planSaving}
                                className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-black text-white hover:bg-indigo-700 disabled:opacity-60"
                            >
                                {planSaving ? "Kaydediliyor..." : paymentPlan ? "Planı Yeniden Oluştur" : "Planı Kaydet"}
                            </button>
                        </div>
                    ) : null}
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Sol: Ürün Listesi ve Ekleme */}
                <div className="lg:col-span-8 space-y-6">
                    {/* Ürün Ekleme Formu */}
                    {linesEditable && (
                        <div className="bg-white dark:bg-slate-900 rounded-3xl border-2 border-primary-100 dark:border-primary-900/30 p-6">
                            <div className="flex items-center justify-between gap-3 mb-4">
                                <h2 className="text-lg font-black flex items-center gap-2 text-slate-900 dark:text-white uppercase tracking-tighter">
                                    {editingItemId ? <Pencil className="w-5 h-5 text-primary-600" /> : <Plus className="w-5 h-5 text-primary-600" />}
                                    {editingItemId ? "Ürün Satırını Düzenle" : "Yeni Ölçü / Ürün Ekle"}
                                </h2>
                                {editingItemId ? (
                                    <button type="button" onClick={resetItemForm} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-black text-slate-600">
                                        <X className="w-4 h-4" /> İptal
                                    </button>
                                ) : null}
                            </div>
                            {productsCatalog.length > 0 && (
                                <div className="mb-3">
                                    <label className="text-[11px] font-black uppercase tracking-wide text-slate-400">Ürün (Fiyat Listesi)</label>
                                    <select value={pProductId} onChange={e => applyCatalogProduct(e.target.value)} className="mt-1 w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold">
                                        <option value="">Ürün seç (tedarikçi & alış fiyatı otomatik gelir)</option>
                                        {productsCatalog.map((p) => (
                                            <option key={p.id} value={p.id}>{(p.name || "İsimsiz")} — {productLabel(normalizeCategory(p.category))}</option>
                                        ))}
                                    </select>
                                    <div className="mt-1 text-[11px] text-slate-400">Ürün seçilince tedarikçi, alış fiyatı, min. alan, yuvarlama ve fire otomatik dolar. İstersen aşağıdan değiştirebilirsin.</div>
                                </div>
                            )}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                <select value={pType} onChange={e => setPType(e.target.value as ProductType)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold">
                                    <option value="plicell">Plicell</option>
                                    <option value="rustik">Rustik</option>
                                    <option value="dekoratif_ray">Dekoratif Ray</option>
                                    <option value="kruvaze">Kruvaze Perde</option>
                                    <option value="katlamali_mekanizma">Katlamalı Mekanizma</option>
                                    <option value="ip_perde">İp Perde</option>
                                    <option value="aksesuar">Aksesuar</option>

                                    <option value="stor">Stor</option>
                                    <option value="zebra">Zebra</option>
                                    <option value="tul">Tül</option>
                                    <option value="fon">Fon</option>
                                    <option value="jalousie">Jaluzi</option>
                                    <option value="dikey_tul">Dikey Tül</option>
                                    <option value="dikey_stor">Dikey Stor</option>
                                    <option value="picasso">Picasso</option>
                                    <option value="diger">Diğer</option>
                                </select>
                                <input type="number" min={0} placeholder="En (cm) *" value={pWidth} onChange={e => setPWidth(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                                {pType !== "dekoratif_ray" && <input type="number" min={0} placeholder="Boy (cm) *" value={pHeight} onChange={e => setPHeight(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />}
                                <input type="number" min={0} placeholder={pType === "dekoratif_ray" ? "Birim Fiyat (₺/mtül) *" : "Birim Fiyat (₺/m²) *"} value={pPrice} onChange={e => setPPrice(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
                                <input placeholder="Oda / Bölüm" value={pRoom} onChange={e => setPRoom(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                                <select value={pSupplierId} onChange={e => applySupplierToForm(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" required>
                                    <option value="">Tedarikçi seç *</option>
                                    {suppliers.map((s) => (
                                        <option key={s.id} value={s.id}>{s.name || "İsimsiz"}</option>
                                    ))}
                                </select>
                                <input type="number" min={0} placeholder={pType === "dekoratif_ray" ? "Alış maliyeti (₺/mtül)" : "Alış maliyeti (₺/m²)"} value={pPurchaseCost} onChange={e => setPPurchaseCost(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                                <input type="number" min={1} placeholder="Adet" value={pQty} onChange={e => setPQty(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3">
                                <input placeholder="Model adı" value={pModelName} onChange={e => setPModelName(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                                <input placeholder="Renk / kod" value={pColorName} onChange={e => setPColorName(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                                <input placeholder="Ürün notu (iç not)" value={pNote} onChange={e => setPNote(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                                <input placeholder="Tedarikçi notu (mesaja girer)" value={pSupplierNote} onChange={e => setPSupplierNote(e.target.value)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold" />
                            </div>
                            {(() => {
                                const check = variantCheck();
                                return check.variant ? (
                                    <VariantConflictNotice variant={check.variant} productName={check.productName} conflicts={check.conflicts} confirmed={check.confirmed}
                                        onUseVariant={applyVariantValues} onKeep={() => { setPVariantConfirm(check.key); setItemFormError(""); }} />
                                ) : null;
                            })()}
                            {(pType === "tul" || pType === "fon" || pType === "kruvaze") && (
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
                                    <label className="flex flex-col gap-1">
                                        <span className="text-[11px] font-black uppercase tracking-wide text-slate-500">Pile Tipi</span>
                                        <select
                                            value={pPile}
                                            onChange={e => setPPile(e.target.value as "2" | "3" | "S")}
                                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-none text-sm font-bold"
                                        >
                                            <option value="2">1'e 2</option>
                                            <option value="3">1'e 3</option>
                                            <option value="S">S pile (1'e 3 perde)</option>
                                        </select>
                                    </label>
                                </div>
                            )}
                            <div className="mt-3">
                                <div className="flex items-center gap-3">
                                    <button
                                        type="button"
                                        onClick={handlePhotoPick}
                                        className="inline-flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-2 text-xs font-black uppercase tracking-wide text-slate-500 hover:border-primary-400 hover:text-primary-600"
                                    >
                                        <CameraIcon className="h-4 w-4" />
                                        Fotoğraf Çek / Ekle
                                    </button>
                                    {photoPreview && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setPhoto(null);
                                                setPhotoPreview("");
                                            }}
                                            className="text-xs text-rose-500 hover:underline font-bold"
                                        >
                                            Fotoğrafı Kaldır
                                        </button>
                                    )}
                                </div>
                                <input
                                    ref={photoInputRef}
                                    type="file"
                                    accept="image/*"
                                    capture="environment"
                                    onChange={onPhotoChange}
                                    className="hidden"
                                />
                                {photoPreview && (
                                    <div className="mt-2 relative inline-block">
                                        <img src={photoPreview} alt="Ürün fotoğrafı önizleme" className="h-32 w-48 object-cover rounded-xl border border-slate-200 dark:border-slate-700" />
                                    </div>
                                )}
                            </div>
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 px-4 py-3 text-sm">
                                <span className="font-bold text-slate-500">Hesaplanan satış tutarı</span>
                                <span className="font-black text-primary-600">{fmtTL(previewLine.line_total)}</span>
                            </div>
                            {itemFormError ? <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-700">{itemFormError}</div> : null}
                            {itemFormDirty ? (
                                <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                                    ⚠️ Kaydedilmemiş değişiklikler var. Çıkmadan önce kaydedin.
                                </div>
                            ) : null}
                            <div className="mt-4 flex flex-col sm:flex-row gap-3">
                                <button type="button" onClick={handleSaveItem} disabled={saving} className="flex-1 bg-primary-600 hover:bg-primary-700 text-white p-4 rounded-2xl font-black shadow-lg disabled:opacity-60">
                                    {saving ? "Kaydediliyor..." : editingItemId ? "SATIRI GÜNCELLE" : "SATIRA EKLE"}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { if (!itemFormDirty || window.confirm("Kaydedilmemiş değişiklikler var. Vazgeçilsin mi?")) resetItemForm(); }}
                                    disabled={saving}
                                    className="px-5 py-4 rounded-2xl border border-slate-200 dark:border-slate-700 font-black text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
                                >
                                    Vazgeç
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Ürün Tablosu */}
                    <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
                        <div className="p-6 border-b border-slate-50 dark:border-slate-800 flex justify-between items-center">
                            <h2 className="text-xl font-black text-slate-900 dark:text-white uppercase tracking-tighter">🛒 Ürün Listesi</h2>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left">
                                <thead>
                                    <tr className="bg-slate-50/50 dark:bg-slate-800/30 text-[10px] text-slate-400 font-black uppercase tracking-widest">
                                        <th className="px-4 py-4">Ürün Türü</th>
                                        <th className="px-4 py-4">Oda</th>
                                        <th className="px-4 py-4 text-center">Ölçü</th>
                                        <th className="px-4 py-4">Tedarikçi</th>
                                        {showCostColumns && <th className="px-4 py-4 text-right">Alış</th>}
                                        <th className="px-4 py-4 text-right">Satış</th>
                                        {showCostColumns && <th className="px-4 py-4 text-right">Kar</th>}
                                        {linesEditable && <th className="px-4 py-4 text-right">İşlem</th>}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50 dark:divide-slate-800">
                                    {items.length === 0 ? (
                                        <tr>
                                            <td colSpan={itemTableColSpan} className="px-6 py-10 text-center text-sm font-bold text-slate-400">
                                                Ürün satırı bulunamadı. Kayıtlı sipariş toplamı üst bölümde gösteriliyor.
                                            </td>
                                        </tr>
                                    ) : items.map(it => {
                                        const isRowExpanded = expandedItemIds.has(it.id);
                                        const toggleRowExpand = () => {
                                            setExpandedItemIds(prev => {
                                                const next = new Set(prev);
                                                if (next.has(it.id)) next.delete(it.id);
                                                else next.add(it.id);
                                                return next;
                                            });
                                        };
                                        // Eski siparişlerde product_options/field_info hiç yazılmamış olabilir —
                                        // güvenli fallback ile boş obje kabul edilir, hata vermez.
                                        const fieldInfo = ((it.product_options as any)?.field_info ?? {}) as Record<string, string>;
                                        const roundedWidth = (it.product_options as any)?.rounded_width_cm as number | undefined;
                                        const roundedHeight = (it.product_options as any)?.rounded_height_cm as number | undefined;
                                        const rowPhotos = itemPhotos[it.id] || [];
                                        const widthSegs = ((it.product_options as any)?.width_segments?.parts ?? null) as Array<{ name: string; cm: number }> | null;
                                        const detailRows: Array<[string, string]> = [
                                            ["Gerçek Ölçü", it.product_type === "dekoratif_ray" ? railDescription(it.width_cm ?? 0) : `${it.width_cm ?? "—"}×${it.height_cm ?? "—"} cm`],
                                            ...(it.product_type !== "dekoratif_ray" && roundedWidth != null && roundedHeight != null ? [["Yuvarlanmış Üretim Ölçüsü", `${roundedWidth}×${roundedHeight} cm`] as [string, string]] : []),
                                            ...(widthSegs ? [["Toplam En / Parçalar", `${totalWidth(widthSegs.map(g => ({ cm: Number(g.cm) })))} cm — ${widthSegs.map((g, gi) => `${(g.name || "").trim() || `Parça ${gi + 1}`} ${g.cm} cm`).join(" + ")}`] as [string, string]] : []),
                                            ["Adet", String(it.qty ?? 1)],
                                            ...((it.product_options as any)?.variant ? [["Renk / Kod", [(it.product_options as any).color_name, (it.product_options as any).product_code].filter(Boolean).join(" / ")] as [string, string]] : []),
                                            ...(fieldInfo.color_name ? [[(it.product_options as any)?.variant ? "Ölçüde yazılan renk" : "Renk / Kartela Kodu", fieldInfo.color_name] as [string, string]] : []),
                                            ...(fieldInfo.model_name ? [["Model", fieldInfo.model_name] as [string, string]] : []),
                                            ...(fieldInfo.kumas_grubu ? [["Kumaş Grubu", fieldInfo.kumas_grubu] as [string, string]] : []),
                                            ...(fieldInfo.mekanizma ? [["Mekanizma", fieldInfo.mekanizma] as [string, string]] : []),
                                            ...(fieldInfo.zincir_yonu ? [["Zincir Yönü", fieldInfo.zincir_yonu] as [string, string]] : []),
                                            ...(fieldInfo.kasa_tipi ? [["Kasa Tipi", fieldInfo.kasa_tipi] as [string, string]] : []),
                                            ...(fieldInfo.kasa_rengi ? [["Kasa Rengi", fieldInfo.kasa_rengi] as [string, string]] : []),
                                            ...(fieldInfo.kornis_tipi ? [["Korniş Tipi", fieldInfo.kornis_tipi] as [string, string]] : []),
                                            ["Tedarikçi", supplierNameFromItem(it, suppliers)],
                                        ];
                                        return (
                                        <Fragment key={it.id}>
                                        <tr
                                            className="group hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-all cursor-pointer"
                                            onClick={toggleRowExpand}
                                            title={isRowExpanded ? "Detayı kapat" : "Detayı göster"}
                                        >
                                            <td className="px-4 py-5">
                                                <div className="flex items-center gap-2">
                                                    <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${isRowExpanded ? "rotate-180" : ""}`} />
                                                    <div>
                                                        <div className="font-black text-slate-900 dark:text-white uppercase text-sm">{productLabel(it.product_type)}</div>
                                                        {it.note ? <div className="mt-1 text-[11px] text-slate-400">{it.note}</div> : null}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-4 py-5 text-sm font-bold text-slate-600">{it.room || "—"}</td>
                                            <td className="px-4 py-5 text-center font-mono text-xs">{it.product_type === "dekoratif_ray" ? railDescription(it.width_cm ?? 0) : `${it.width_cm}×${it.height_cm}`} <span className="text-slate-400">x{it.qty ?? 1}</span></td>
                                            <td className="px-4 py-5 text-sm font-bold text-slate-700 dark:text-slate-200">
                                                {it.supplier_id ? (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); nav(`/suppliers/${it.supplier_id}`); }}
                                                        className="inline-flex items-center gap-1 text-primary-600 hover:underline"
                                                        title="Tedarikçiye git"
                                                    >
                                                        {supplierNameFromItem(it, suppliers)}
                                                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-3 w-3 opacity-60"><path fillRule="evenodd" d="M4.25 5.5a.75.75 0 00-.75.75v8.5c0 .414.336.75.75.75h8.5a.75.75 0 00.75-.75v-4a.75.75 0 011.5 0v4A2.25 2.25 0 0112.75 17h-8.5A2.25 2.25 0 012 14.75v-8.5A2.25 2.25 0 014.25 4h5a.75.75 0 010 1.5h-5z" clipRule="evenodd"/><path fillRule="evenodd" d="M6.194 12.753a.75.75 0 001.06.053L16.5 4.44v2.81a.75.75 0 001.5 0v-4.5a.75.75 0 00-.75-.75h-4.5a.75.75 0 000 1.5h2.553l-9.056 8.194a.75.75 0 00-.053 1.06z" clipRule="evenodd"/></svg>
                                                    </button>
                                                ) : (
                                                    <span>{supplierNameFromItem(it, suppliers)}</span>
                                                )}
                                            </td>
                                            {showCostColumns && (
                                                <td className="px-4 py-5 text-right text-sm font-bold text-slate-600">{fmtTL(it.supplier_total_cost)}</td>
                                            )}
                                            <td className="px-4 py-5 text-right font-black text-slate-900 dark:text-white">{fmtTL(it.line_total)}</td>
                                            {showCostColumns && (
                                                <td className="px-4 py-5 text-right font-black text-emerald-600">{fmtTL(it.profit ?? safeNumber(it.line_total) - safeNumber(it.supplier_total_cost))}</td>
                                            )}
                                            {linesEditable && (
                                                <td className="px-4 py-5 text-right">
                                                    <div className="inline-flex gap-1">
                                                        <button type="button" onClick={(e) => { e.stopPropagation(); startEditItem(it); }} className="p-2 text-primary-600 hover:bg-primary-50 rounded-xl" title="Düzenle">
                                                            <Pencil className="w-4 h-4" />
                                                        </button>
                                                        <button type="button" onClick={(e) => { e.stopPropagation(); handleDeleteItem(it.id); }} className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl" title="Sil">
                                                            <Trash2 className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                </td>
                                            )}
                                        </tr>
                                        {isRowExpanded && (
                                            <tr className="bg-slate-50/60 dark:bg-slate-800/30">
                                                <td colSpan={itemTableColSpan} className="px-6 py-5">
                                                    <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                                                        {detailRows.map(([label, value]) => (
                                                            <div key={label} className="text-sm">
                                                                <span className="font-bold text-slate-500 dark:text-slate-400">{label}:</span>{" "}
                                                                <span className="text-slate-800 dark:text-slate-200">{value}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                    {fieldInfo.field_notes ? (
                                                        <div className="mt-3 text-sm">
                                                            <span className="font-bold text-slate-500 dark:text-slate-400">Saha / Montaj Notu:</span>{" "}
                                                            <span className="text-slate-800 dark:text-slate-200">{fieldInfo.field_notes}</span>
                                                        </div>
                                                    ) : null}
                                                    {rowPhotos.length > 0 && (
                                                        <div className="mt-4">
                                                            <p className="mb-2 text-xs font-bold text-slate-600 dark:text-slate-400">Fotoğraflar</p>
                                                            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
                                                                {rowPhotos.map(photo => (
                                                                    <SecureLink
                                                                        key={photo.id}
                                                                        href={photo.image_url}
                                                                        target="_blank"
                                                                        rel="noreferrer"
                                                                        className="aspect-square rounded-lg border border-slate-300 overflow-hidden hover:border-primary-500 dark:border-slate-600"
                                                                    >
                                                                        <SecureImage src={photo.image_url} alt="Saha fotoğrafı" className="h-full w-full object-cover" />
                                                                    </SecureLink>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        )}
                                        </Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                {/* Sağ: Maliyet & Notlar */}
                <div className="lg:col-span-4 space-y-6">
                    {visualPreviews.length > 0 && (
                        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-100 dark:border-slate-800 p-6">
                            <h2 className="text-xl font-black mb-4 uppercase tracking-tighter flex items-center gap-2">
                                <ImageIcon className="w-5 h-5 text-primary-600" />
                                Seçilen Kartela
                            </h2>
                            <div className="space-y-4">
                                {visualPreviews.map((preview) => {
                                    const variant = Array.isArray(preview.catalog_variant) ? preview.catalog_variant[0] : preview.catalog_variant;
                                    const series = Array.isArray(variant?.series) ? variant?.series[0] : variant?.series;
                                    return (
                                        <div key={preview.id} className="rounded-2xl border border-slate-100 dark:border-slate-800 overflow-hidden">
                                            {preview.preview_image_url ? (
                                                <SecureImage src={preview.preview_image_url} alt="Önizleme Görseli" className="h-48 w-full object-cover" />
                                            ) : null}
                                            <div className="p-4 text-sm">
                                                <div className="font-black text-slate-900 dark:text-white">
                                                    {series?.series_code || "-"} {series?.model_name || ""} {variant?.variant_code || ""}
                                                </div>
                                                <div className="mt-1 text-slate-500">Müşteri Seçimi: {variant?.color_name || "-"} / {series?.product_type || "-"}</div>
                                                {variant?.texture_image_url ? <div className="mt-1 text-slate-500 break-all">Texture: {variant.texture_image_url}</div> : null}
                                                <div className="mt-2 font-bold text-primary-600">{fmtTL(variant?.price_per_m2)} / m²</div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {orderPhotoUrls.length > 0 && (
                        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-100 dark:border-slate-800 p-6">
                            <h2 className="text-xl font-black mb-4 uppercase tracking-tighter flex items-center gap-2">
                                <ImageIcon className="w-5 h-5 text-primary-600" />
                                Ölçü Fotoğrafları
                            </h2>
                            <div className="grid grid-cols-2 gap-3">
                                {orderPhotoUrls.map((url) => (
                                    <SecureLink key={url} href={url} target="_blank" rel="noreferrer" className="overflow-hidden rounded-2xl border border-slate-100 dark:border-slate-800">
                                        <SecureImage src={url} alt="Ölçü fotoğrafı" className="h-32 w-full object-cover" />
                                    </SecureLink>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Maliyet Kutusu (Sadece Admin/Muhasebe) */}
                    {(role === 'admin' || role === 'accountant') && (() => {
                        const mechCostVal   = Math.max(0, safeNumber(mechanismCostInput));
                        const instCalc      = computeInstallationCost({ isInternal: selfInstall, earningsTotal: jobEarningsTotal, manualCost: safeNumber(installationCostInput) });
                        const instCostVal   = instCalc.cost;
                        const laborCostVal  = Math.max(0, safeNumber(laborCostInput));
                        const transCostVal  = Math.max(0, safeNumber(transportCostInput));
                        const totalCostAll  = purchaseTotal + mechCostVal + instCostVal + laborCostVal + transCostVal;
                        const netProfit     = salesTotal - totalCostAll;
                        const profitMargin  = salesTotal > 0 ? (netProfit / salesTotal) * 100 : 0;

                        return (
                            <div className="bg-slate-900 text-white rounded-3xl p-8 shadow-2xl relative overflow-hidden">
                                <div className="absolute top-0 right-0 w-32 h-32 bg-emerald-500/10 rounded-full blur-2xl -mr-16 -mt-16" />
                                <h2 className="text-lg font-black mb-6 text-primary-400 uppercase tracking-tighter">🚨 Kâr Analizi</h2>

                                {/* Özet kartları */}
                                <div className="grid grid-cols-2 gap-3 mb-6">
                                    <div className="min-w-0 rounded-2xl bg-white/5 p-3 text-center">
                                        <div className="text-[10px] font-black opacity-50 mb-1 uppercase tracking-wider">Toplam Satış</div>
                                        <div className="whitespace-nowrap text-sm font-black tabular-nums text-white">{fmtTL(salesTotal)}</div>
                                    </div>
                                    <div className="min-w-0 rounded-2xl bg-white/5 p-3 text-center">
                                        <div className="text-[10px] font-black opacity-50 mb-1 uppercase tracking-wider">Toplam Maliyet</div>
                                        <div className="whitespace-nowrap text-sm font-black tabular-nums text-rose-400">{fmtTL(totalCostAll)}</div>
                                    </div>
                                    <div className="min-w-0 rounded-2xl bg-emerald-500/10 p-3 text-center">
                                        <div className="text-[10px] font-black opacity-50 mb-1 uppercase tracking-wider">Net Kâr</div>
                                        <div className={`whitespace-nowrap text-sm font-black tabular-nums ${netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{fmtTL(netProfit)}</div>
                                    </div>
                                    <div className="min-w-0 rounded-2xl bg-white/5 p-3 text-center">
                                        <div className="text-[10px] font-black opacity-50 mb-1 uppercase tracking-wider">Kâr Marjı</div>
                                        <div className={`whitespace-nowrap text-sm font-black tabular-nums ${profitMargin >= 0 ? "text-emerald-400" : "text-rose-400"}`}>%{profitMargin.toFixed(1)}</div>
                                    </div>
                                </div>

                                {/* Detaylı maliyet kalemleri */}
                                <div className="space-y-1 mb-5 border-t border-white/5 pt-4">
                                    <div className="flex justify-between text-xs opacity-50">
                                        <span>Ürün maliyeti</span><span>{fmtTL(purchaseTotal)}</span>
                                    </div>
                                    <div className="flex justify-between text-xs opacity-80">
                                        <span>Montaj maliyeti {instCalc.source === "self" ? "(Kendim yapıyorum)" : instCalc.source === "earnings" ? "(montajcı hakedişi)" : "(elle girilen)"}</span><span>{fmtTL(instCostVal)}</span>
                                    </div>
                                    <div className="flex justify-between text-xs font-black opacity-90">
                                        <span>Toplam maliyet</span><span>{fmtTL(totalCostAll)}</span>
                                    </div>

                                    {/* Giriş alanları */}
                                    {([
                                        { label: "Mekanizma",  value: mechanismCostInput,    setter: setMechanismCostInput },
                                        ...(instCalc.source === "manual" ? [{ label: "Montaj (tahmini)", value: installationCostInput, setter: setInstallationCostInput }] : []),
                                        { label: "İşçilik",    value: laborCostInput,        setter: setLaborCostInput },
                                        { label: "Nakliye",    value: transportCostInput,    setter: setTransportCostInput },
                                    ] as const).map(({ label, value, setter }) => (
                                        <div key={label} className="flex items-center justify-between gap-2">
                                            <label className="text-xs opacity-50 shrink-0">{label}</label>
                                            <input
                                                type="number"
                                                min={0}
                                                step="0.01"
                                                value={value}
                                                onChange={(e) => setter(e.target.value)}
                                                placeholder="0"
                                                className="w-28 rounded-lg bg-white/10 border border-white/15 px-2 py-1 text-xs font-bold text-white placeholder-white/25 outline-none focus:ring-1 focus:ring-emerald-400 text-right"
                                            />
                                        </div>
                                    ))}
                                </div>

                                {/* Kaydet butonu */}
                                <button
                                    type="button"
                                    onClick={handleSaveCosts}
                                    disabled={costSaving}
                                    className="w-full rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 px-4 py-2 text-xs font-black text-white disabled:opacity-50 transition"
                                >
                                    {costSaving ? "Kaydediliyor..." : "Maliyetleri Kaydet"}
                                </button>
                                {costSaveMsg && (
                                    <div className={`mt-2 text-xs font-bold text-center ${costSaveMsg.startsWith("Hata") ? "text-rose-400" : costSaveMsg.startsWith("⚠️") ? "text-amber-400" : "text-emerald-400"}`}>
                                        {costSaveMsg}
                                    </div>
                                )}
                            </div>
                        );
                    })()}

                    <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-100 dark:border-slate-800 p-8">
                        <h2 className="text-xl font-black mb-4 uppercase tracking-tighter">📝 Sipariş Notu</h2>
                        <div className="text-sm text-slate-500 font-medium leading-relaxed bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl min-h-[100px]">
                            {order.note || "Herhangi bir özel not eklenmemiş."}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
