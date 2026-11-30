import { decorativeRail } from "../utils/decorativeRail";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft, Calculator, ChevronRight,
  Clock, Copy, AlertCircle, MapPin, MessageCircle, Phone, Plus, Save, Trash2
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { getEffectiveTenantContext, supabase } from "../supabaseClient";
import Quotes from "./Quotes";
import FieldInfoSection from "../components/FieldInfoSection";
import { extractSahaBilgileriFromNote } from "../utils/sahaJsonParser";
import { fetchAllRows } from "../utils/fetchAllRows";
import {
  MAX_WIDTH_SEGMENTS, coveredWidth, describeSegments, isValidCm, parseSegments,
  serializeSegments, totalWidth, validateSegments, type SegmentedWidth,
} from "../utils/segmentedWidth";

// ---- TYPES & CONSTANTS ----
export type ProductType = "stor" | "zebra" | "tul" | "fon" | "jalousie" | "picasso" | "plicell" | "rustik" | "dekoratif_ray" | "kruvaze" | "katlamali_mekanizma" | "ip_perde" | "aksesuar" | "diger";

export type Photo = { id: string; url: string; note?: string };
export type ProductRow = { id: string; name: string | null; category: string | null; unit_price: number | null; cost_price?: number | null; is_active: boolean | null; };
export type SupplierRow = { id: string; name: string | null; };
export type SupplierProductPriceRow = { supplier_id: string; product_id: string | null; product_name: string | null; product_category?: string | null; product_type?: string | null; unit_cost: number | null; unit_price?: number | null; };
export type CustomerRow = { id: string; name: string | null; phone: string | null; address?: string | null; };

export type MeasurementItem = {
  id: string;
  roomName: string;
  widthCm: number;
  heightCm: number;
  productType: ProductType;
  selectedProductName: string;
  supplierId: string;
  supplierCost: number;
  modelName: string;
  colorName: string;
  qty: number;
  unitPrice: number;
  pile: "2" | "3" | "S";
  note: string;
  photos: Photo[];
  fieldNotes?: string;
  /** Parçalı En (opsiyonel). null/undefined = klasik tek en girişi. */
  segmented?: SegmentedWidth | null;
  kumasGrubu?: string;
  mekanizma?: string;
  zincirYonu?: string;
  kasaTipi?: string;
  kasaRengi?: string;
  kornisTipi?: string;
};

const PRODUCT_OPTIONS: Array<{ value: ProductType; label: string; defaultPrice: number }> = [
  { value: "stor", label: "Stor", defaultPrice: 650 },
  { value: "zebra", label: "Zebra", defaultPrice: 850 },
  { value: "tul", label: "Tül", defaultPrice: 420 },
  { value: "fon", label: "Fon", defaultPrice: 520 },
  { value: "jalousie", label: "Jaluzi", defaultPrice: 950 },
  { value: "picasso", label: "Picasso", defaultPrice: 950 },
  { value: "plicell", label: "Plise / Plicell", defaultPrice: 0 },
  { value: "rustik", label: "Rustik", defaultPrice: 0 },
  { value: "dekoratif_ray", label: "Dekoratif Ray", defaultPrice: 0 },
  { value: "kruvaze", label: "Kruvaze Perde", defaultPrice: 0 },
  { value: "katlamali_mekanizma", label: "Katlamalı Mekanizma", defaultPrice: 0 },
  { value: "ip_perde", label: "İp Perde", defaultPrice: 0 },
  { value: "aksesuar", label: "Aksesuar", defaultPrice: 0 },
  { value: "diger", label: "Diğer", defaultPrice: 500 },
];

function isLinear(type: ProductType) { return ["rustik", "dekoratif_ray", "katlamali_mekanizma"].includes(type); }
function isManual(type: ProductType) { return ["ip_perde", "aksesuar"].includes(type); }
function pricingUnit(type: ProductType) { return isManual(type) ? "adet" : isLinear(type) || ["tul", "fon", "kruvaze"].includes(type) ? "m" : "m²"; }

function ceil10(value: number) { return Math.ceil(Math.max(0, value) / 10) * 10; }
function formatMoney(value: number) { return new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 2 }).format(value); }
function productLabel(type: ProductType) { return PRODUCT_OPTIONS.find((item) => item.value === type)?.label ?? "Ürün"; }

function calculate(productType: ProductType, widthCm: number, heightCm: number, qty: number, unitPrice: number, pile: "2" | "3" | "S") {
  if (productType === "dekoratif_ray") return decorativeRail(widthCm, qty, unitPrice);
  if (isManual(productType) || isLinear(productType)) {
    const roundedWidth = isLinear(productType) ? Math.ceil(Math.max(0, widthCm) / 25) * 25 : 0;
    const areaM2 = isManual(productType) ? 1 : roundedWidth / 100;
    return { roundedWidth, roundedHeight: 0, areaM2,
      total: areaM2 * Math.max(1, qty) * Math.max(0, unitPrice), fabricWidthCm: null as number | null };
  }
  if (productType === "tul" || productType === "fon" || productType === "kruvaze") {
    const pileMultiplier = pile === "2" ? 2 : 3;
    const fabricWidthCm = Math.max(0, widthCm) * pileMultiplier + 20;
    const areaM2 = fabricWidthCm / 100;
    const total = areaM2 * Math.max(1, qty) * Math.max(0, unitPrice);
    return { roundedWidth: widthCm, roundedHeight: heightCm, areaM2, total, fabricWidthCm };
  }
  const minWidth = productType === "stor" ? 100 : 1;
  const minHeight = productType === "stor" ? 200 : 1;
  const roundedWidth = ceil10(Math.max(widthCm, minWidth));
  const roundedHeight = ceil10(Math.max(heightCm, minHeight));
  const areaM2 = (roundedWidth / 100) * (roundedHeight / 100);
  const total = areaM2 * Math.max(1, qty) * Math.max(0, unitPrice);
  return { roundedWidth, roundedHeight, areaM2, total, fabricWidthCm: null as number | null };
}

function normalizeProductType(value: string | null | undefined): ProductType {
  const normalized = String(value ?? "").trim().toLocaleLowerCase("tr-TR");
  if (normalized === "plise" || normalized === "pilise") return "plicell";
  if (normalized === "tül") return "tul";
  if (normalized === "jaluzi") return "jalousie";
  if (normalized === "diğer" || normalized === "diger") return "diger";
  if (PRODUCT_OPTIONS.some(option => option.value === normalized)) return normalized as ProductType;
  return "diger";
}

function normalizeText(v: string | null | undefined) { return (v ?? "").trim().toLocaleLowerCase("tr-TR"); }

/** Find best supplier cost from supplier_product_prices catalog.
 *  Matching priority:
 *  1. Exact product_name match (e.g. "Stor Perde Beyaz")
 *  2. product_category match (e.g. "stor")
 *  3. product_name contains productType label (e.g. product_name includes "Stor")
 *  4. Any price row for this supplier (fallback)
 */
function findSupplierCost(
  supplierId: string,
  productType: ProductType,
  modelName: string,
  supplierPrices: SupplierProductPriceRow[],
  products: ProductRow[],
): number {
  if (!supplierId) return 0;
  const forSupplier = supplierPrices.filter(sp => sp.supplier_id === supplierId);
  if (forSupplier.length === 0) return 0;

  const typeLabel = normalizeText(productLabel(productType)); // "stor", "zebra", "tül" etc.
  const normModel = normalizeText(modelName);

  // 1) exact product_name match with model_name
  if (normModel) {
    const hit = forSupplier.find(sp => normalizeText(sp.product_name) === normModel);
    if (hit?.unit_cost) return hit.unit_cost;
  }

  // 2) product_category matches productType
  const catHit = forSupplier.find(sp => normalizeText(sp.product_category) === typeLabel || normalizeText(sp.product_category) === productType);
  if (catHit?.unit_cost) return catHit.unit_cost;

  // 3) product_name contains product type label
  const nameHit = forSupplier.find(sp => normalizeText(sp.product_name).includes(typeLabel) || normalizeText(sp.product_name).includes(productType));
  if (nameHit?.unit_cost) return nameHit.unit_cost;

  // 4) Try matching through products catalog (cost_price from product)
  const product = products.find(p => normalizeText(p.name) === normModel) || products.find(p => normalizeText(p.category) === typeLabel || normalizeText(p.category) === productType);
  if (product) {
    const prodHit = forSupplier.find(sp => normalizeText(sp.product_name) === normalizeText(product.name));
    if (prodHit?.unit_cost) return prodHit.unit_cost;
    if (product.cost_price && product.cost_price > 0) return product.cost_price;
  }

  // 5) Fallback: first available price for this supplier
  const fallback = forSupplier.find(sp => (sp.unit_cost ?? 0) > 0);
  return fallback?.unit_cost ?? 0;
}

function makeNewItem(): MeasurementItem {
  return {
    id: crypto.randomUUID(),
    roomName: "", widthCm: 100, heightCm: 200, productType: "stor",
    selectedProductName: "", supplierId: "", supplierCost: 0,
    modelName: "", colorName: "", qty: 1, unitPrice: 0, pile: "2",
    note: "", photos: [],
  };
}

// ---- MAIN COMPONENT ----
export default function MeasurementEntry() {
  const navigate = useNavigate();
  const location = useLocation();
  const { company } = useAuth();
  const state = (location.state ?? {}) as any;

  // Persist form state to localStorage for refresh resilience
  // But skip localStorage if fresh=true (starting a new measurement)
  const isFresh = state?.fresh === true;
  const savedState = !isFresh && typeof window !== 'undefined' ? JSON.parse(localStorage.getItem('measurement_draft') || '{}') : {};
  const initialState = state && Object.keys(state).length > 0 ? state : savedState;

  const [groupId, setGroupId] = useState(initialState.groupId ?? crypto.randomUUID());
  // Sahadan ("Ölçü Al") mevcut bir randevu uzerinden gelindiyse, olcu kaydedildikten
  // sonra o randevunun durumunu "measured" yapmak icin saklanir — aksi halde randevu
  // sonsuza kadar "Planlandi" durumunda kalip listede takili kaliyordu.
  const sourceAppointmentId: string | null = initialState.appointmentId ?? null;
  const [customerId, setCustomerId] = useState(initialState.customerId ?? "");
  const [customerName, setCustomerName] = useState(initialState.customerName ?? "");
  const [phone, setPhone] = useState(initialState.phone ?? "");
  const [address, setAddress] = useState(initialState.address ?? "");

  // Auto-save draft to localStorage
  useEffect(() => {
    localStorage.setItem('measurement_draft', JSON.stringify({
      groupId, customerId, customerName, phone, address
    }));
  }, [groupId, customerId, customerName, phone, address]);
  const [deliveryDate, setDeliveryDate] = useState("");

  const [items, setItems] = useState<MeasurementItem[]>([]);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [supplierPrices, setSupplierPrices] = useState<SupplierProductPriceRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());

  // Clear localStorage draft and reset form when fresh=true (new measurement)
  useEffect(() => {
    if (isFresh) {
      localStorage.removeItem('measurement_draft');
      // Reset all form fields for fresh start
      setGroupId(crypto.randomUUID());
      setCustomerId("");
      setCustomerName("");
      setPhone("");
      setAddress("");
      setDeliveryDate("");
      setItems([]);
      setError("");
      setSuccess("");
    }
  }, [isFresh]);

  // Tek sayfa akışında artık "4. adıma girince" tetiklenen bir olay yok;
  // düzenleme modunda değilsek (appointment'lardan groupId ile yüklemiyorsak)
  // kullanıcı boş bir ürün listesiyle karşılaşmasın diye ilk kartı otomatik ekleriz.
  useEffect(() => {
    if (!state.groupId && items.length === 0) {
      const first = makeNewItem();
      setItems([first]);
      setExpandedItems(new Set([first.id]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load existing group if in edit mode
  useEffect(() => {
    if (!state.groupId) return;
    let alive = true;
    async function loadGroup() {
      try {
        const ctx = await getEffectiveTenantContext();
        let data, error;

        if (state.groupId.startsWith("single-")) {
          const singleId = state.groupId.replace("single-", "");
          const res = await supabase
            .from("appointments")
            .select("id,customer_id,address,room_name,width_cm,height_cm,product_type,model_name,color_name,quantity,unit_price,supplier_id,supplier_unit_cost,note,delivery_due_date,customer:customers(name,phone)")
            .eq("company_id", ctx.company_id)
            .eq("id", singleId);
          data = res.data;
          error = res.error;
        } else {
          const res = await supabase
            .from("appointments")
            .select("id,customer_id,address,room_name,width_cm,height_cm,product_type,model_name,color_name,quantity,unit_price,supplier_id,supplier_unit_cost,note,delivery_due_date,customer:customers(name,phone)")
            .eq("company_id", ctx.company_id)
            .ilike("note", `%[Grup: ${state.groupId}]%`);
          data = res.data;
          error = res.error;
        }

        if (!alive || error || !data || data.length === 0) return;

        const first = data[0];
        setGroupId(state.groupId);
        setCustomerId(first.customer_id || "");
        if (first.customer) {
          const cust = Array.isArray(first.customer) ? first.customer[0] : first.customer;
          setCustomerName(cust?.name || "");
          setPhone(cust?.phone || "");
        }
        setAddress(first.address || "");
        if (first.delivery_due_date) {
          setDeliveryDate(String(first.delivery_due_date).substring(0, 10));
        }

        const loadedItems: MeasurementItem[] = data.map(row => {
          const noteStr = String(row.note || "");
          const kumasMatch = noteStr.match(/Kumaş Grubu: (.+)/);
          const mekMatch = noteStr.match(/Mekanizma: (.+)/);
          const zincirMatch = noteStr.match(/Zincir Yönü: (.+)/);
          const kasaTMatch = noteStr.match(/Kasa Tipi: (.+)/);
          const kasaRMatch = noteStr.match(/Kasa Rengi: (.+)/);
          const kornisMatch = noteStr.match(/Korniş Tipi: (.+)/);

          // extractSahaBilgileriFromNote: Quotes.tsx'in siparişe çevirirken kullandığı
          // AYNI, bracket-counting'e dayanan sağlam parser — hem [Photos: [...]] (dizi)
          // hem [Photos: {...}] (obje, mevcut kayıt formatı) biçimini doğru okur.
          const sahaBilgileri = extractSahaBilgileriFromNote(noteStr);
          const photos: Photo[] = (sahaBilgileri?.photos ?? []).map((p: any) =>
            typeof p === 'string' ? { id: p, url: p } : p
          );

          const cleanNote = noteStr
            .replace(/\[Grup: .*\]/g, "")
            .replace(/Kumaş Grubu: .*/g, "")
            .replace(/Mekanizma: .*/g, "")
            .replace(/Zincir Yönü: .*/g, "")
            .replace(/Kasa Tipi: .*/g, "")
            .replace(/Kasa Rengi: .*/g, "")
            .replace(/Korniş Tipi: .*/g, "")
            .replace(/Pile: [23S]/g, "")
            .replace(/\[Photos: .*\]/g, "")
            .replace(/\[Parcalar: .*\]/g, "")
            .trim();
          const segmented = parseSegments(noteStr);

          return {
            id: row.id,
            roomName: row.room_name || "",
            widthCm: row.width_cm || 100,
            heightCm: row.height_cm || 200,
            productType: normalizeProductType(row.product_type),
            selectedProductName: row.model_name || "",
            supplierId: row.supplier_id || "",
            supplierCost: row.supplier_unit_cost || 0,
            modelName: row.model_name || "",
            colorName: row.color_name || "",
            qty: row.quantity || 1,
            unitPrice: row.unit_price || 0,
            pile: /Pile: S/.test(noteStr) ? "S" : /Pile: 3/.test(noteStr) ? "3" : "2",
            kumasGrubu: kumasMatch ? kumasMatch[1].trim() : undefined,
            mekanizma: mekMatch ? mekMatch[1].trim() : undefined,
            zincirYonu: zincirMatch ? zincirMatch[1].trim() : undefined,
            kasaTipi: kasaTMatch ? kasaTMatch[1].trim() : undefined,
            kasaRengi: kasaRMatch ? kasaRMatch[1].trim() : undefined,
            kornisTipi: kornisMatch ? kornisMatch[1].trim() : undefined,
            note: cleanNote,
            photos,
            fieldNotes: sahaBilgileri?.fieldNotes || "",
            segmented,
          };
        });
        setItems(loadedItems);
        // Expand all loaded items
        setExpandedItems(new Set(loadedItems.map(i => i.id)));
      } catch {
        // Kalem listesi yuklenemedi: ekran bos kalir, kullanici tekrar deneyebilir.
      }
    }
    loadGroup();
    return () => { alive = false; };
  }, [state.groupId]);

  // Load catalogs
  useEffect(() => {
    let alive = true;
    async function loadCatalogData() {
      try {
        const ctx = await getEffectiveTenantContext();
        // products with fallback (some DBs don't have cost_price — see Products.tsx/NewOrder.tsx)
        let pRes: { data: unknown[] | null; error: { message?: string } | null } = await fetchAllRows((from, to) => supabase.from("products").select("id,name,category,unit_price,cost_price,is_active").eq("company_id", ctx.company_id).order("id").range(from, to));
        if (pRes.error && /cost_price/i.test(String(pRes.error.message || ""))) {
          pRes = await fetchAllRows((from, to) => supabase.from("products").select("id,name,category,unit_price,is_active").eq("company_id", ctx.company_id).order("id").range(from, to));
        }
        if (alive && pRes.data) setProducts(pRes.data as ProductRow[]);

        const sRes = await supabase.from("suppliers").select("id,name").eq("company_id", ctx.company_id);
        if (alive && sRes.data) setSuppliers(sRes.data as SupplierRow[]);

        // supplier_product_prices with fallback (some DBs have different column sets)
        const spRes = await fetchAllRows((from, to) => supabase.from("supplier_product_prices").select("supplier_id,product_name,product_category,unit_cost").eq("company_id", ctx.company_id).order("id").range(from, to));
        if (!spRes.error) {
          if (alive) setSupplierPrices((spRes.data ?? []) as SupplierProductPriceRow[]);
        } else if (/(product_id|product_category)/i.test(String(spRes.error.message || ""))) {
          const fb = await fetchAllRows((from, to) => supabase.from("supplier_product_prices").select("supplier_id,product_name,unit_cost").eq("company_id", ctx.company_id).order("id").range(from, to));
          if (alive) setSupplierPrices((fb.data ?? []) as SupplierProductPriceRow[]);
        } else if (/(product_name|unit_cost)/i.test(String(spRes.error.message || ""))) {
          const fb = await fetchAllRows((from, to) => supabase.from("supplier_product_prices").select("supplier_id,product_type,unit_price").eq("company_id", ctx.company_id).order("id").range(from, to));
          if (alive) setSupplierPrices((fb.data ?? []).map((p: any) => ({ ...p, product_name: p.product_type ?? null, product_category: p.product_type ?? null, unit_cost: p.unit_price ?? 0 })) as SupplierProductPriceRow[]);
        }

        const cRes = await supabase.from("customers").select("id,name,phone,address").eq("company_id", ctx.company_id).order("name").limit(500);
        if (alive && cRes.data) setCustomers(cRes.data as CustomerRow[]);
      } catch {
        // Katalog/musteri listesi opsiyoneldir; hata olusursa form bos listeyle calisir.
      }
    }
    void loadCatalogData();
    return () => { alive = false; };
  }, []);

  // Financial totals
  const { totalCost, totalSale, totalProfit } = useMemo(() => {
    let cost = 0, sale = 0;
    items.forEach(it => {
      const res = calculate(it.productType, it.widthCm, it.heightCm, it.qty, it.unitPrice, it.pile);
      sale += res.total;
      cost += res.areaM2 * Math.max(1, it.qty) * Math.max(0, it.supplierCost);
    });
    return { totalCost: cost, totalSale: sale, totalProfit: sale - cost };
  }, [items]);

  const daysUntilDelivery = useMemo(() => {
    if (!deliveryDate) return null;
    const diff = new Date(deliveryDate).getTime() - new Date().getTime();
    return Math.ceil(diff / (1000 * 3600 * 24));
  }, [deliveryDate]);

  function addNewItem() {
    const newItem = makeNewItem();
    setItems([...items, newItem]);
    setExpandedItems(prev => new Set(prev).add(newItem.id));
  }

  function updateItem(id: string, updates: Partial<MeasurementItem>) {
    setItems(items.map(it => {
      if (it.id !== id) return it;
      const next = { ...it, ...updates };
      // Parçalı En açıkken ürün eni = seçili parçaların toplamı (mevcut min/yuvarlama kuralları bu ene uygulanır).
      if (next.segmented && "segmented" in updates) next.widthCm = coveredWidth(next.segmented);
      return next;
    }));
  }

  function updateSegments(id: string, sw: SegmentedWidth | null) {
    updateItem(id, { segmented: sw });
  }

  function deleteItem(id: string) {
    setItems(items.filter(it => it.id !== id));
    setExpandedItems(prev => { const s = new Set(prev); s.delete(id); return s; });
  }

  function copyItem(id: string) {
    const it = items.find(i => i.id === id);
    if (!it) return;
    const newItem = { ...it, id: crypto.randomUUID(), roomName: it.roomName + " (Kopya)" };
    setItems([...items, newItem]);
    setExpandedItems(prev => new Set(prev).add(newItem.id));
  }

  function toggleExpand(id: string) {
    setExpandedItems(prev => {
      const s = new Set(prev);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
  }

  async function saveMeasurementGroup() {
    if (items.length === 0) { setError("En az 1 ürün eklemelisiniz."); return; }
    if (!customerName.trim()) { setError("Müşteri adı girilmelidir."); return; }
    for (const [i, it] of items.entries()) {
      const label = `${i + 1}. ürün`;
      if (it.segmented) {
        const segErr = validateSegments(it.segmented);
        if (segErr) { setError(`${label}: ${segErr}`); return; }
      } else if (!isManual(it.productType) && !isValidCm(it.widthCm)) {
        setError(`${label}: en 0'dan büyük geçerli bir sayı olmalı.`); return;
      }
      if (!isManual(it.productType) && !isLinear(it.productType) && !isValidCm(it.heightCm)) {
        setError(`${label}: boy 0'dan büyük geçerli bir sayı olmalı.`); return;
      }
      if (!Number.isFinite(it.qty) || it.qty < 1) { setError(`${label}: adet en az 1 olmalı.`); return; }
    }
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const ctx = await getEffectiveTenantContext();
      let cid = customerId;
      if (!cid && customerName) {
        const { data, error: custErr } = await supabase.from("customers").insert({ company_id: ctx.company_id, name: customerName, phone: phone || null, address: address || null }).select("id").single();
        if (custErr) throw custErr;
        if (data?.id) cid = data.id;
      }
      if (!cid) throw new Error("Müşteri belirlenemedi");

      const now = new Date().toISOString();
      const payloads = items.map(it => {
        const res = calculate(it.productType, it.widthCm, it.heightCm, it.qty, it.unitPrice, it.pile);
        const itemCost = res.areaM2 * Math.max(1, it.qty) * Math.max(0, it.supplierCost);

        let dynamicProps = ["tul", "fon", "kruvaze"].includes(it.productType) ? `\nPile: ${it.pile}` : "";
        if (it.kumasGrubu) dynamicProps += `\nKumaş Grubu: ${it.kumasGrubu}`;
        if (it.mekanizma) dynamicProps += `\nMekanizma: ${it.mekanizma}`;
        if (it.zincirYonu) dynamicProps += `\nZincir Yönü: ${it.zincirYonu}`;
        if (it.kasaTipi) dynamicProps += `\nKasa Tipi: ${it.kasaTipi}`;
        if (it.kasaRengi) dynamicProps += `\nKasa Rengi: ${it.kasaRengi}`;
        if (it.kornisTipi) dynamicProps += `\nKorniş Tipi: ${it.kornisTipi}`;
        const segMarker = serializeSegments(it.segmented);
        if (segMarker) dynamicProps += `\n${segMarker}`;
        // Saha Bilgileri (FieldInfoSection): photos, color, model, fieldNotes — JSON with backward-compat [Photos:...] marker
        if (it.photos.length || it.colorName || it.modelName || it.fieldNotes) {
          dynamicProps += `\n[Photos: ${JSON.stringify({
            photos: it.photos,
            color: it.colorName || undefined,
            model: it.modelName || undefined,
            fieldNotes: it.fieldNotes || undefined,
          })}]`;
        }

        return {
          company_id: ctx.company_id,
          customer_id: cid,
          type: "measurement",
          title: `${productLabel(it.productType)} ölçüsü`,
          address: address || null,
          status: "done",
          done: true,
          done_at: now,
          assigned_to: ctx.user.id,
          room_name: it.roomName || null,
          width_cm: it.widthCm,
          height_cm: it.productType === "dekoratif_ray" ? 0 : it.heightCm,
          rounded_width_cm: res.roundedWidth,
          rounded_height_cm: res.roundedHeight,
          product_type: it.productType,
          model_name: it.modelName || null,
          color_name: it.colorName || null,
          quantity: it.qty,
          unit_price: it.unitPrice,
          supplier_id: it.supplierId || null,
          supplier_unit_cost: it.supplierCost,
          supplier_total_cost: itemCost,
          estimated_area_m2: res.areaM2,
          estimated_total: res.total,
          delivery_due_date: deliveryDate || null,
          note: `${it.note || ""}\n[Grup: ${groupId}]${dynamicProps}`.trim(),
          measurement_notes: `${it.note || ""}\n[Grup: ${groupId}]${dynamicProps}`.trim(),
        };
      });

      // Atomic replace: delete old group items + insert new ones in single transaction via RPC
      const { data: rpcResult, error: rpcErr } = await supabase.rpc(
        'replace_measurement_group',
        {
          p_company_id: ctx.company_id,
          p_group_id: groupId,
          p_payloads: payloads,
        }
      );
      if (rpcErr) throw rpcErr;
      if (!rpcResult?.success) {
        throw new Error(rpcResult?.error || 'Ölçü grubu kaydedilemedi');
      }

      // Sahadan mevcut bir randevu uzerinden gelindiyse, o randevu artik
      // "Planlandi" durumunda takili kalmasin diye "Olcu Alindi" yapilir.
      // Ölçü kaydinin kendisini etkilemez, yalnizca kaynak randevu satirini gunceller.
      if (sourceAppointmentId) {
        try {
          await supabase
            .from("appointments")
            .update({ status: "measured", measurement_notes: `[Grup: ${groupId}]` })
            .eq("id", sourceAppointmentId);
        } catch {
          // Randevu güncellenemese bile ölçü kaydı başarılı sayılır.
        }
      }

      setSuccess("✅ Ölçü grubu kaydedildi.");
      // Kaydetme sonrası ölçü anasayfasına yönlendir
      setTimeout(() => {
        navigate("/quotes", { replace: true });
      }, 600);
    } catch (e: any) {
      setError(e.message || "Hata oluştu.");
    } finally {
      setSaving(false);
    }
  }

  const missingCostAlert = items.some(it => it.supplierCost <= 0);

  // ---- Shared input styles ----
  const inputCls = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition-colors focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-slate-700 dark:bg-slate-950 dark:focus:border-primary-400";
  const labelCls = "text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400";

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 sm:p-6 lg:p-8 pb-36">
      {/* HEADER */}
      <div className="flex items-center justify-between">
        <button onClick={() => navigate(-1)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-bold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
          <ArrowLeft className="h-4 w-4" /> Geri
        </button>
        <h1 className="text-xl font-black text-slate-900 dark:text-white">{state.groupId ? "Ölçü Düzenle" : "Yeni Ölçü"}</h1>
      </div>

      {/* ALERTS */}
      {error && <div className="animate-in fade-in rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700 dark:border-red-800 dark:bg-red-950/30">{error}</div>}
      {success && <div className="animate-in fade-in rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30">{success}</div>}

      {/* MÜŞTERİ / ADRES / TERMİN — tek sayfada, açık bölümler halinde */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6 space-y-6">
        <section>
          <h2 className="mb-3 text-xs font-black uppercase tracking-wider text-slate-400">Müşteri</h2>
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className={labelCls}>Müşteri Seçin veya Yazın</span>
              <select value={customerId} onChange={(e) => {
                const selectedValue = e.target.value;
                const c = customers.find(x => x.id === selectedValue);
                setCustomerId(selectedValue);
                if (c) {
                  setCustomerName(c.name || "");
                  setPhone(c.phone || "");
                  setAddress(c.address || "");
                } else if (!selectedValue) {
                  setCustomerName("");
                  setPhone("");
                  setAddress("");
                }
              }} className={inputCls}>
                <option value="">— Yeni Müşteri Ekle —</option>
                {customers.map(c => <option key={c.id} value={c.id}>{c.name} {c.phone ? `(${c.phone})` : ""}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>Ad Soyad *</span>
              <input value={customerName} onChange={e => { setCustomerName(e.target.value); if (customerId) setCustomerId(""); }} placeholder="Müşteri adı soyadı" className={inputCls} />
            </label>
            <label>
              <span className={labelCls}>Telefon</span>
              <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="05XX XXX XXXX" className={inputCls} />
            </label>
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-xs font-black uppercase tracking-wider text-slate-400">Adres / Konum</h2>
          <div className="grid gap-5">
            <label>
              <span className={labelCls}>Adres / Konum Detayı</span>
              <textarea value={address} onChange={e => setAddress(e.target.value)} rows={3} className={inputCls} placeholder="Açık adres yazın..." />
            </label>
            <div className="flex flex-wrap gap-3">
              {phone && (
                <>
                  <a href={`https://wa.me/90${phone?.replace(/\D/g, '').replace(/^90/, '').replace(/^0/, '')}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-green-100 px-4 py-2.5 text-sm font-black text-green-700 transition-colors hover:bg-green-200 dark:bg-green-900/30 dark:text-green-400"><MessageCircle className="h-4 w-4" /> WhatsApp</a>
                  <a href={`tel:${phone}`} className="inline-flex items-center gap-2 rounded-xl bg-blue-100 px-4 py-2.5 text-sm font-black text-blue-700 transition-colors hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-400"><Phone className="h-4 w-4" /> Ara</a>
                </>
              )}
              {address && (
                <a href={`https://maps.google.com/?q=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-purple-100 px-4 py-2.5 text-sm font-black text-purple-700 transition-colors hover:bg-purple-200 dark:bg-purple-900/30 dark:text-purple-400"><MapPin className="h-4 w-4" /> Haritada Aç</a>
              )}
            </div>
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-xs font-black uppercase tracking-wider text-slate-400">Termin</h2>
          <div className="grid gap-5">
            <label>
              <span className={labelCls}>Termin / Teslim Tarihi</span>
              <input type="date" value={deliveryDate} onChange={e => setDeliveryDate(e.target.value)} className={inputCls} />
            </label>
            {daysUntilDelivery !== null && (
              <div className={`flex items-center gap-3 rounded-2xl p-4 font-black ${daysUntilDelivery < 0 ? 'bg-red-100 text-red-700 dark:bg-red-950/30 dark:text-red-400' : daysUntilDelivery <= 2 ? 'bg-orange-100 text-orange-700 dark:bg-orange-950/30 dark:text-orange-400' : daysUntilDelivery <= 7 ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400'}`}>
                <Clock className="h-5 w-5 shrink-0" />
                {daysUntilDelivery < 0 ? `🔴 ${Math.abs(daysUntilDelivery)} gün gecikti!` : daysUntilDelivery === 0 ? '🔴 Bugün teslim!' : daysUntilDelivery <= 2 ? `🔴 ${daysUntilDelivery} gün kaldı` : daysUntilDelivery <= 7 ? `🟡 ${daysUntilDelivery} gün kaldı` : `🟢 ${daysUntilDelivery} gün kaldı`}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* ÜRÜNLER — ana çalışma alanı */}
      <div>
        <h2 className="mb-3 text-xs font-black uppercase tracking-wider text-slate-400">Ürünler</h2>
        <div className="grid gap-4">
            {items.map((item, idx) => {
              const isExpanded = expandedItems.has(item.id);
              const calc = calculate(item.productType, item.widthCm, item.heightCm, item.qty, item.unitPrice, item.pile);

              return (
                <div key={item.id} className="rounded-2xl border border-slate-200 bg-slate-50/80 shadow-sm dark:border-slate-700 dark:bg-slate-800/50 overflow-hidden">
                  {/* Header - always visible */}
                  <button
                    onClick={() => toggleExpand(item.id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-700/50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-100 text-xs font-black text-primary-700 dark:bg-primary-900/40 dark:text-primary-300">{idx + 1}</span>
                      <div className="min-w-0">
                        <div className="truncate font-bold text-slate-900 dark:text-white">{item.roomName || "Alan adı girilmedi"}</div>
                        <div className="text-xs text-slate-500">{productLabel(item.productType)} • {item.widthCm}x{item.heightCm} cm{item.segmented ? ` (toplam en ${totalWidth(item.segmented.segments)} cm)` : ""} • {item.qty} adet</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-sm font-black text-slate-800 dark:text-slate-200">{formatMoney(calc.total)}</span>
                      {item.supplierCost <= 0 && <AlertCircle className="h-4 w-4 text-orange-500" />}
                      <ChevronRight className={`h-4 w-4 text-slate-400 transition-transform ${isExpanded ? "rotate-90" : ""}`} />
                    </div>
                  </button>

                  {/* Expanded detail */}
                  {isExpanded && (
                    <div className="border-t border-slate-200 px-4 py-4 dark:border-slate-700">
                      {/* Actions bar */}
                      <div className="mb-4 flex justify-end gap-2">
                        <button onClick={() => copyItem(item.id)} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300"><Copy className="h-3 w-3" /> Kopyala</button>
                        <button onClick={() => deleteItem(item.id)} className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-100 dark:bg-red-950/30 dark:text-red-400"><Trash2 className="h-3 w-3" /> Sil</button>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {/* Oda Adı */}
                        <label><span className={labelCls}>Oda / Alan Adı</span>
                          <input value={item.roomName} onChange={e => updateItem(item.id, { roomName: e.target.value })} placeholder="Salon, Yatak Odası..." className={inputCls} />
                        </label>

                        {/* Ürün Tipi */}
                        <label><span className={labelCls}>Ürün Tipi</span>
                          <select value={item.productType} onChange={e => {
                            const pt = e.target.value as ProductType;
                            const defaultPrice = 0;
                            const autoSupplierCost = item.supplierId
                              ? findSupplierCost(item.supplierId, pt, item.modelName, supplierPrices, products)
                              : item.supplierCost;
                            updateItem(item.id, {
                              productType: pt,
                              kumasGrubu: "", mekanizma: "", zincirYonu: "", kasaTipi: "", kasaRengi: "", kornisTipi: "",
                              colorName: "", modelName: "",
                              unitPrice: defaultPrice,
                              supplierCost: autoSupplierCost > 0 ? autoSupplierCost : item.supplierCost,
                            });
                          }} className={inputCls}>
                            {PRODUCT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                        </label>

                        {/* Tedarikçi */}
                        <label><span className={labelCls}>Tedarikçi</span>
                          <select value={item.supplierId} onChange={e => {
                            const sid = e.target.value;
                            const cost = sid
                              ? findSupplierCost(sid, item.productType, item.modelName, supplierPrices, products)
                              : 0;
                              
                            if (sid && cost === 0) {
                                alert(`Seçilen tedarikçinin fiyat listesinde bu ürün (${productLabel(item.productType)}) için bir alış maliyeti bulunamadı. Lütfen alış fiyatını manuel giriniz veya tedarikçi listesini güncelleyiniz.`);
                            }
                            
                            updateItem(item.id, {
                              supplierId: sid,
                              supplierCost: cost > 0 ? cost : item.supplierCost,
                            });
                          }} className={inputCls}>
                            <option value="">— Tedarikçi Seçin —</option>
                            {(() => {
                                const validSuppliers = suppliers.filter(s => findSupplierCost(s.id, item.productType, item.modelName, supplierPrices, products) > 0);
                                const listToRender = validSuppliers.length > 0 ? validSuppliers : suppliers;
                                return listToRender.map(s => <option key={s.id} value={s.id}>{s.name}</option>);
                            })()}
                          </select>
                        </label>

                        {/* Dimensions */}
                        {!isManual(item.productType) && !item.segmented && <label><span className={labelCls}>{item.productType === "dekoratif_ray" ? "En (cm)" : isLinear(item.productType) ? "Uzunluk (cm)" : "En (cm)"}</span>
                          <input type="text" inputMode="decimal" value={item.widthCm > 0 ? item.widthCm : ""} onChange={e => {
                            const val = e.target.value.replace(/,/g, ".");
                            if (val === "") { updateItem(item.id, { widthCm: 0 }); return; }
                            if (/^\d*\.?\d*$/.test(val)) { updateItem(item.id, { widthCm: Number(val) }); }
                          }} onBlur={() => {
                            if (item.widthCm <= 0) updateItem(item.id, { widthCm: 100 });
                          }} className={inputCls} placeholder="örn: 110.5" />
                        </label>}
                        {!isManual(item.productType) && (
                          <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/40">
                            <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
                              <input type="checkbox" checked={!!item.segmented} onChange={e => {
                                if (e.target.checked) {
                                  const first = { id: crypto.randomUUID(), name: "", cm: item.widthCm > 0 ? item.widthCm : 0 };
                                  updateSegments(item.id, { segments: [first], selectedIds: [] });
                                } else {
                                  updateSegments(item.id, null);
                                }
                              }} />
                              Parçalı En (duvarın enini bölümlere ayır)
                            </label>
                            {item.segmented && (() => {
                              const sw = item.segmented;
                              const total = totalWidth(sw.segments);
                              const covered = coveredWidth(sw);
                              const setSeg = (segId: string, patch: Partial<{ name: string; cm: number }>) =>
                                updateSegments(item.id, { ...sw, segments: sw.segments.map(s => s.id === segId ? { ...s, ...patch } : s) });
                              const toggleSel = (segId: string) =>
                                updateSegments(item.id, { ...sw, selectedIds: sw.selectedIds.includes(segId) ? sw.selectedIds.filter(x => x !== segId) : [...sw.selectedIds, segId] });
                              const removeSeg = (segId: string) =>
                                updateSegments(item.id, { segments: sw.segments.filter(s => s.id !== segId), selectedIds: sw.selectedIds.filter(x => x !== segId) });
                              return (
                                <div className="mt-3 space-y-2">
                                  <div className="text-[11px] text-slate-500">Soldan sağa sırayla girin. Ürünün kaplayacağı parçaları işaretleyin (işaret yoksa toplam en kullanılır).</div>
                                  {sw.segments.map((seg, si) => (
                                    <div key={seg.id} className="flex flex-wrap items-center gap-2" data-testid="segment-row">
                                      <span className="w-5 text-xs font-black text-slate-400">{si + 1}</span>
                                      <input aria-label={`Parça ${si + 1} bölüm adı`} value={seg.name} onChange={e => setSeg(seg.id, { name: e.target.value })} placeholder="Bölüm adı (Sol duvar, Pencere...)" className="min-w-[10rem] flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                                      <input aria-label={`Parça ${si + 1} en (cm)`} type="text" inputMode="decimal" value={seg.cm > 0 ? seg.cm : ""} onChange={e => {
                                        const val = e.target.value.replace(/,/g, ".");
                                        if (val === "") { setSeg(seg.id, { cm: 0 }); return; }
                                        if (/^\d*\.?\d*$/.test(val)) setSeg(seg.id, { cm: Number(val) });
                                      }} placeholder="cm" className="w-24 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                                      <label className="flex items-center gap-1 text-xs font-bold text-slate-600 dark:text-slate-300">
                                        <input type="checkbox" checked={sw.selectedIds.includes(seg.id)} onChange={() => toggleSel(seg.id)} /> Ürün burayı kaplasın
                                      </label>
                                      {sw.segments.length > 1 && <button type="button" onClick={() => removeSeg(seg.id)} aria-label={`Parça ${si + 1} sil`} className="rounded-lg bg-red-50 p-2 text-red-600 hover:bg-red-100 dark:bg-red-950/30"><Trash2 className="h-3 w-3" /></button>}
                                    </div>
                                  ))}
                                  {sw.segments.length < MAX_WIDTH_SEGMENTS ? (
                                    <button type="button" onClick={() => updateSegments(item.id, { ...sw, segments: [...sw.segments, { id: crypto.randomUUID(), name: "", cm: 0 }] })} className="inline-flex items-center gap-1 rounded-lg bg-primary-50 px-3 py-1.5 text-xs font-black text-primary-700 hover:bg-primary-100 dark:bg-primary-950/30 dark:text-primary-300"><Plus className="h-3 w-3" /> Parça Ekle ({sw.segments.length}/{MAX_WIDTH_SEGMENTS})</button>
                                  ) : <div className="text-[11px] font-bold text-slate-500">En fazla {MAX_WIDTH_SEGMENTS} parça eklenebilir.</div>}
                                  <div className="rounded-lg bg-slate-100 px-3 py-2 text-sm dark:bg-slate-800" data-testid="segment-totals">
                                    <div>Toplam En: <b>{total} cm</b></div>
                                    <div>Ürün Eni (hesaba giren): <b>{covered} cm</b>{sw.selectedIds.length === 0 ? " (tüm parçalar)" : ""}</div>
                                    <div className="mt-1 text-[11px] text-slate-500">{describeSegments(sw)}</div>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        )}
                        {!isManual(item.productType) && !isLinear(item.productType) && <label><span className={labelCls}>Boy (cm)</span>
                          <input type="number" value={item.heightCm > 0 ? item.heightCm : ""} onChange={e => updateItem(item.id, { heightCm: e.target.value === "" ? 0 : Math.max(0, Number(e.target.value)) })} className={inputCls} />
                        </label>}
                        <label><span className={labelCls}>Adet</span>
                          <input type="number" min={1} value={item.qty > 0 ? item.qty : ""} onChange={e => updateItem(item.id, { qty: e.target.value === "" ? 0 : Math.max(0, Number(e.target.value)) })} onBlur={() => { if (item.qty < 1) updateItem(item.id, { qty: 1 }); }} className={inputCls} />
                        </label>

                        {/* Pricing */}
                        <label><span className={labelCls}>Satış Fiyatı (₺/{pricingUnit(item.productType)})</span>
                          <input type="number" value={item.unitPrice > 0 ? item.unitPrice : ""} onChange={e => updateItem(item.id, { unitPrice: e.target.value === "" ? 0 : Math.max(0, Number(e.target.value)) })} className={inputCls} />
                        </label>
                        <label><span className={labelCls}>Alış Maliyeti (₺/{pricingUnit(item.productType)})</span>
                          <input type="number" value={item.supplierCost > 0 ? item.supplierCost : ""} onChange={e => updateItem(item.id, { supplierCost: e.target.value === "" ? 0 : Math.max(0, Number(e.target.value)) })} className={`${inputCls} ${item.supplierCost <= 0 ? "border-orange-300 bg-orange-50 dark:border-orange-700 dark:bg-orange-950/20" : ""}`} />
                          {item.supplierCost <= 0 && <span className="mt-1 text-[10px] font-bold text-orange-600">⚠️ Alış fiyatı girilmedi</span>}
                        </label>

                        {!isManual(item.productType) && <>
                        {/* Model / Renk */}
                        <label><span className={labelCls}>Model Adı</span>
                          <input value={item.modelName} onChange={e => updateItem(item.id, { modelName: e.target.value })} placeholder="Model adı" className={inputCls} />
                        </label>
                        <label><span className={labelCls}>Renk</span>
                          {["rustik", "dekoratif_ray"].includes(item.productType) ? (
                            <select value={item.colorName} onChange={e => updateItem(item.id, { colorName: e.target.value })} className={inputCls}>
                              <option value="">Seçin</option>
                              {["Beyaz", "Krem", "Meşe", "Ceviz", "Antrasit", "Siyah", "Gri"].map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                          ) : <input value={item.colorName} onChange={e => updateItem(item.id, { colorName: e.target.value })} placeholder="Renk adı" className={inputCls} />}
                        </label>

                        </>}
                        {/* ----- Dynamic Product Fields ----- */}

                        {/* STOR: Kumaş Grubu, Mekanizma, Zincir Yönü, Kasa Tipi */}
                        {item.productType === "stor" && (
                          <>
                            <label><span className={labelCls}>Kumaş Grubu</span><input value={item.kumasGrubu || ""} onChange={e => updateItem(item.id, { kumasGrubu: e.target.value })} className={inputCls} placeholder="1. Grup, 2. Grup..." /></label>
                            <label><span className={labelCls}>Mekanizma</span>
                              <select value={item.mekanizma || ""} onChange={e => updateItem(item.id, { mekanizma: e.target.value })} className={inputCls}>
                                <option value="">Seçin</option>
                                <option value="Yaylı">Yaylı</option>
                                <option value="Zincirli">Zincirli</option>
                                <option value="Redüktörlü">Redüktörlü</option>
                                <option value="Motorlu">Motorlu</option>
                              </select>
                            </label>
                            <label><span className={labelCls}>Zincir Yönü</span>
                              <select value={item.zincirYonu || ""} onChange={e => updateItem(item.id, { zincirYonu: e.target.value })} className={inputCls}>
                                <option value="">Seçin</option>
                                <option value="Sol">Sol</option>
                                <option value="Sağ">Sağ</option>
                              </select>
                            </label>
                            <label><span className={labelCls}>Kasa Tipi</span>
                              <select value={item.kasaTipi || ""} onChange={e => updateItem(item.id, { kasaTipi: e.target.value })} className={inputCls}>
                                <option value="">Seçin</option>
                                <option value="Açık Kasa">Açık Kasa</option>
                                <option value="Kapalı Kasa">Kapalı Kasa</option>
                                <option value="İnce Kasa">İnce Kasa</option>
                              </select>
                            </label>
                          </>
                        )}

                        {/* ZEBRA: Kumaş Grubu, Zincir Yönü, Kasa Rengi */}
                        {item.productType === "zebra" && (
                          <>
                            <label><span className={labelCls}>Kumaş Grubu</span><input value={item.kumasGrubu || ""} onChange={e => updateItem(item.id, { kumasGrubu: e.target.value })} className={inputCls} placeholder="1. Grup, 2. Grup..." /></label>
                            <label><span className={labelCls}>Zincir Yönü</span>
                              <select value={item.zincirYonu || ""} onChange={e => updateItem(item.id, { zincirYonu: e.target.value })} className={inputCls}>
                                <option value="">Seçin</option>
                                <option value="Sol">Sol</option>
                                <option value="Sağ">Sağ</option>
                              </select>
                            </label>
                            <label><span className={labelCls}>Kasa Rengi</span>
                              <select value={item.kasaRengi || ""} onChange={e => updateItem(item.id, { kasaRengi: e.target.value })} className={inputCls}>
                                <option value="">Seçin</option>
                                <option value="Beyaz">Beyaz</option>
                                <option value="Krem">Krem</option>
                                <option value="Gri">Gri</option>
                                <option value="Siyah">Siyah</option>
                                <option value="Kahverengi">Kahverengi</option>
                              </select>
                            </label>
                          </>
                        )}

                        {/* TÜL: Pile Tipi, Kumaş Türü */}
                        {(item.productType === "tul" || item.productType === "kruvaze") && (
                          <>
                            <label><span className={labelCls}>Pile Tipi</span>
                            <select value={item.pile} onChange={e => updateItem(item.id, { pile: e.target.value as "2" | "3" | "S" })} className={inputCls}>
                                <option value="2">1'e 2</option>
                                <option value="3">1'e 3</option>
                                <option value="S">S pile (1'e 3 perde)</option>
                              </select>
                            </label>
                            <label><span className={labelCls}>Kumaş Grubu</span><input value={item.kumasGrubu || ""} onChange={e => updateItem(item.id, { kumasGrubu: e.target.value })} className={inputCls} placeholder="Kumaş türü" /></label>
                          </>
                        )}

                        {/* FON: Pile Tipi, Kumaş Türü */}
                        {item.productType === "fon" && (
                          <>
                            <label><span className={labelCls}>Pile Tipi</span>
                            <select value={item.pile} onChange={e => updateItem(item.id, { pile: e.target.value as "2" | "3" | "S" })} className={inputCls}>
                                <option value="2">1'e 2</option>
                                <option value="3">1'e 3</option>
                                <option value="S">S pile (1'e 3 perde)</option>
                              </select>
                            </label>
                            <label><span className={labelCls}>Kumaş Grubu</span><input value={item.kumasGrubu || ""} onChange={e => updateItem(item.id, { kumasGrubu: e.target.value })} className={inputCls} placeholder="Kumaş türü" /></label>

                          </>
                        )}

                        {item.productType === "jalousie" && <label><span className={labelCls}>Jaluzi Seçeneği</span>
                          <select value={item.mekanizma || ""} onChange={e => updateItem(item.id, { mekanizma: e.target.value })} className={inputCls}>
                            <option value="">Seçin</option>
                            <option value="Redüktörlü Kurdelalı">Redüktörlü Kurdelalı</option>
                            <option value="İpli">İpli</option>
                          </select>
                        </label>}


                        {item.productType === "plicell" && <label><span className={labelCls}>Kasa Rengi</span>
                          <select value={item.kasaRengi || ""} onChange={e => updateItem(item.id, { kasaRengi: e.target.value })} className={inputCls}>
                            <option value="">Seçin</option>
                            {["Krem", "Beyaz", "Kahve", "Bronz", "Antrasit", "Gri"].map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </label>}
                        {item.productType === "kruvaze" && <label><span className={labelCls}>Mekanizma</span>
                          <select value={item.mekanizma || ""} onChange={e => updateItem(item.id, { mekanizma: e.target.value })} className={inputCls}>
                            <option value="">Seçin</option>
                            {["Mekanizmalı", "Mekanizmasız", "Kordon toplamalı"].map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </label>}
                        {item.productType === "katlamali_mekanizma" && <label><span className={labelCls}>Yön</span>
                          <select value={item.zincirYonu || ""} onChange={e => updateItem(item.id, { zincirYonu: e.target.value })} className={inputCls}>
                            <option value="">Seçin</option><option>Sağ</option><option>Sol</option>
                          </select>
                        </label>}
                        {/* Not */}
                        <label className="sm:col-span-2 lg:col-span-3"><span className={labelCls}>Not</span>
                          <textarea value={item.note} onChange={e => updateItem(item.id, { note: e.target.value })} rows={2} className={inputCls} placeholder="Ek notlar..." />
                        </label>
                      </div>

                      {/* Saha Bilgileri - Field Info Section */}
                      {!isManual(item.productType) && <div className="mt-4">
                        <FieldInfoSection
                          itemId={item.id}
                          companyId={company?.id || ""}
                          photos={item.photos}
                          colorName={item.colorName}
                          modelName={item.modelName}
                          fieldNotes={item.fieldNotes || ""}
                          onPhotosChange={(photos) => updateItem(item.id, { photos })}
                          onColorChange={(colorName) => updateItem(item.id, { colorName })}
                          onModelChange={(modelName) => updateItem(item.id, { modelName })}
                          onFieldNotesChange={(fieldNotes) => updateItem(item.id, { fieldNotes })}
                        />
                      </div>}

                      {/* Item line total */}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100 px-4 py-3 dark:bg-slate-700/50">
                        <div className="text-xs text-slate-500">
                          Birim miktarı: {calc.areaM2.toFixed(2)} {pricingUnit(item.productType)}
                          {isLinear(item.productType) ? ` • Yuvarlanan uzunluk: ${calc.roundedWidth} cm` : ""}
                          {calc.fabricWidthCm ? ` • Kumaş eni: ${calc.fabricWidthCm} cm` : ""}
                          {item.productType === "stor" || item.productType === "zebra" || item.productType === "jalousie" || item.productType === "picasso"
                            ? ` • Yuvarlanan: ${calc.roundedWidth}x${calc.roundedHeight} cm` : ""}
                        </div>
                        <div className="flex items-center gap-4 text-sm">
                          <span className="text-slate-500">Satış: <b className="text-slate-800 dark:text-slate-100">{formatMoney(calc.total)}</b></span>
                          {item.supplierCost > 0 && (
                            <span className="text-slate-500">Kâr: <b className={`${calc.total - calc.areaM2 * item.qty * item.supplierCost >= 0 ? "text-emerald-600" : "text-red-600"}`}>{formatMoney(calc.total - calc.areaM2 * item.qty * item.supplierCost)}</b></span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Add item button */}
            <button onClick={addNewItem} className="flex min-h-14 items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary-300 bg-primary-50 font-black text-primary-600 transition-colors hover:bg-primary-100 dark:border-primary-800 dark:bg-primary-950/20 dark:hover:bg-primary-900/40">
              <Plus className="h-5 w-5" /> Satır Ekle
            </button>
        </div>
      </div>

      {/* FINANCIAL SUMMARY */}
      {items.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-green-50 p-6 dark:border-emerald-900/50 dark:from-emerald-950/20 dark:to-green-950/20">
            <h3 className="mb-4 flex items-center gap-2 font-black text-emerald-900 dark:text-emerald-100"><Calculator className="h-5 w-5" /> Finansal Özet</h3>
            <div className="space-y-3">
              <div className="flex justify-between text-sm"><span className="text-emerald-700 dark:text-emerald-400">Toplam Satış</span><span className="font-black text-emerald-900 dark:text-emerald-100">{formatMoney(totalSale)}</span></div>
              <div className="flex justify-between text-sm"><span className="text-emerald-700 dark:text-emerald-400">Toplam Maliyet</span><span className="font-black text-emerald-900 dark:text-emerald-100">{formatMoney(totalCost)}</span></div>
              <div className="flex justify-between border-t border-emerald-200 pt-3 dark:border-emerald-800"><span className="font-bold text-emerald-800 dark:text-emerald-200">Net Kâr</span><span className={`text-lg font-black ${totalProfit >= 0 ? "text-emerald-600" : "text-red-600"}`}>{formatMoney(totalProfit)}</span></div>
              {missingCostAlert && <div className="mt-2 flex items-center gap-2 rounded-lg bg-orange-100 p-2 text-xs font-bold text-orange-700 dark:bg-orange-950/30 dark:text-orange-400"><AlertCircle className="h-4 w-4 shrink-0" /> Bazı ürünlerin alış maliyeti sıfır! Kâr hesabı yanıltıcı olabilir.</div>}
            </div>
          </div>

          {/* Quick summary */}
          <div className="rounded-3xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white p-6 dark:border-slate-800 dark:from-slate-900 dark:to-slate-950">
            <h3 className="mb-4 font-black text-slate-900 dark:text-white">Ölçü Özeti</h3>
            <div className="space-y-2">
              <div className="flex justify-between text-sm"><span className="text-slate-500">Müşteri</span><span className="font-bold text-slate-800 dark:text-slate-200">{customerName || "—"}</span></div>
              <div className="flex justify-between text-sm"><span className="text-slate-500">Toplam Ürün</span><span className="font-bold text-slate-800 dark:text-slate-200">{items.length} kalem</span></div>
              <div className="flex justify-between text-sm"><span className="text-slate-500">Toplam Adet</span><span className="font-bold text-slate-800 dark:text-slate-200">{items.reduce((s, i) => s + i.qty, 0)}</span></div>
              {deliveryDate && (
                <div className="flex justify-between text-sm"><span className="text-slate-500">Termin</span><span className="font-bold text-slate-800 dark:text-slate-200">{new Date(deliveryDate).toLocaleDateString("tr-TR")}</span></div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* STICKY BOTTOM ACTIONS */}
      <div className="fixed bottom-[calc(64px+env(safe-area-inset-bottom))] left-0 right-0 z-50 border-t border-slate-200 bg-white/95 p-3 backdrop-blur-lg dark:border-slate-800 dark:bg-slate-900/95 md:bottom-0 md:pl-64 md:p-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="text-xs text-slate-400">
            {items.length > 0 && <span>{items.length} ürün • <b className="text-slate-700 dark:text-slate-200">{formatMoney(totalSale)}</b></span>}
          </div>
          <button disabled={saving || items.length === 0} onClick={saveMeasurementGroup} className="flex min-h-12 items-center gap-2 rounded-xl bg-primary-600 px-6 font-black text-white shadow-lg shadow-primary-600/30 transition-all hover:bg-primary-700 hover:shadow-xl disabled:opacity-50">
            <Save className="h-5 w-5" /> {saving ? "Kaydediliyor..." : "Kaydet"}
          </button>
        </div>
      </div>

      {/* EMBEDDED QUOTES */}
      <div className="mt-8">
        <Quotes embedded={true} />
      </div>
    </div>
  );
}
