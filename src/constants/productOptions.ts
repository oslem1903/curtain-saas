// Urun formu ve Excel aktarimi ayni kategori / fiyatlama listesini kullanir.
export const PRODUCT_CATEGORIES = [
    { value: "stor", label: "Stor" },
    { value: "zebra", label: "Zebra" },
    { value: "tul", label: "Tül" },
    { value: "fon", label: "Fon" },
    { value: "jalousie", label: "Jaluzi" },
    { value: "picasso", label: "Picasso" },
    { value: "plicell", label: "Plise / Plicell" },
    { value: "rustik", label: "Rustik" },
    { value: "dekoratif_ray", label: "Dekoratif Ray" },
    { value: "kruvaze", label: "Kruvaze Perde" },
    { value: "katlamali_mekanizma", label: "Katlamalı Mekanizma" },
    { value: "ip_perde", label: "İp Perde" },
    { value: "aksesuar", label: "Aksesuar" },
    { value: "diger", label: "Diğer" },
] as const;

export const PRICING_MODES = [
    { value: "m2", label: "Metrekare (m²)", short: "m²" },
    { value: "mtul", label: "Metretül (mtül)", short: "Metretül" },
    { value: "adet", label: "Adet", short: "Adet" },
] as const;

/** Tekli urun formunun varsayilan minimum alani (m²). */
export const DEFAULT_MIN_AREA = 2;
