-- =====================================================================
-- Migration 042: marka, kartela ve renk / varyant bilgisi (Excel aktarimi)
--
-- * supplier_product_prices: brand, collection_name, base_name, color_name, variant_code (metin, opsiyonel).
-- * import_supplier_products yenilenir. Her varyant ayri urun karti + fiyat satiridir; gorunen ad
--   perdepro_variant_name ile uretilir. Mevcut (firma, tedarikci, urun adi) tekilligi DEGISMEZ,
--   bu yuzden eski istemcilerin fiyat kaydi (onConflict) calismaya devam eder.
-- * Kartela tablolari (catalog_series / catalog_variants) kullanilmaz: Solo paketinde kapalidir ve
--   tedarikci / alis fiyatiyla bagli degildir.
-- Kurallar istemcideki src/utils/productVariant.ts ile aynidir. Mevcut kayitlarin uzerine yazilmaz.
-- On kosul: 041. Tekrar calistirilabilir. Geri alma: supabase_migration_042_rollback.sql
-- =====================================================================
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.import_supplier_products(uuid,jsonb)') IS NULL
     OR to_regprocedure('public.perdepro_import_key(text)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'supplier_product_prices' AND column_name = 'product_code') THEN
    RAISE EXCEPTION 'Migration 042 on kosulu saglanmiyor: once 041 uygulanmali.';
  END IF;
END $$;

ALTER TABLE public.supplier_product_prices
  ADD COLUMN IF NOT EXISTS brand text,
  ADD COLUMN IF NOT EXISTS collection_name text,
  ADD COLUMN IF NOT EXISTS base_name text,
  ADD COLUMN IF NOT EXISTS color_name text,
  ADD COLUMN IF NOT EXISTS variant_code text;

CREATE OR REPLACE FUNCTION public.perdepro_variant_name(p_name text, p_color text, p_variant_code text, p_collection text, p_brand text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $fn$
  SELECT concat_ws(' · ', nullif(p_name, ''), nullif(p_color, ''), 'Kod ' || nullif(p_variant_code, ''),
                   'Kartela: ' || nullif(p_collection, ''), 'Marka: ' || nullif(p_brand, ''))
$fn$;

-- Karsilastirma islevleri saf ifadelerdir; satir ici yerlestirilebilsinler diye SET search_path yoktur
-- (govdelerdeki islev adlari sema ile yazilidir).
-- Iki degerin de dolu ve farkli olmasi.
CREATE OR REPLACE FUNCTION public.perdepro_differs(a text, b text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $fn$
  SELECT a <> '' AND b <> '' AND a <> b
$fn$;

-- a, b: {"b":marka,"k":kartela,"n":ad,"c":renk,"v":varyant kodu} (karsilastirma anahtarlari)
CREATE OR REPLACE FUNCTION public.perdepro_compare_variants(a jsonb, b jsonb)
RETURNS text LANGUAGE sql IMMUTABLE AS $fn$
  SELECT CASE
    WHEN public.perdepro_differs(a->>'b', b->>'b') OR public.perdepro_differs(a->>'k', b->>'k') THEN 'distinct'
    WHEN a->>'b' = b->>'b' AND a->>'k' = b->>'k' AND a->>'c' = b->>'c' AND a->>'v' = b->>'v' THEN 'same'
    WHEN CASE WHEN a->>'v' <> '' AND b->>'v' <> '' THEN a->>'v' <> b->>'v'
              ELSE public.perdepro_differs(a->>'c', b->>'c') END THEN 'distinct'
    ELSE 'ambiguous'
  END
$fn$;

CREATE OR REPLACE FUNCTION public.perdepro_compare_codes(a jsonb, b jsonb)
RETURNS text LANGUAGE sql IMMUTABLE AS $fn$
  SELECT CASE
    WHEN public.perdepro_differs(a->>'b', b->>'b') OR public.perdepro_differs(a->>'k', b->>'k') THEN 'distinct'
    WHEN a->>'c' = '' AND a->>'v' = '' AND b->>'c' = '' AND b->>'v' = '' THEN 'same'
    WHEN (a->>'c' <> '' OR a->>'v' <> '') AND (b->>'c' <> '' OR b->>'v' <> '')
         AND a->>'b' = b->>'b' AND a->>'k' = b->>'k' AND a->>'n' = b->>'n' THEN 'distinct'
    ELSE 'ambiguous'
  END
$fn$;

CREATE OR REPLACE FUNCTION public.import_supplier_products(p_company_id uuid, p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $fn$
DECLARE
  r jsonb;
  v_results jsonb := '[]'::jsonb;
  v_suppliers jsonb;
  v_names jsonb;   -- tedarikci|gorunen ad
  v_known jsonb;   -- firmadaki tum gorunen adlar
  v_bases jsonb;   -- tedarikci|urun adi -> [kimlik]
  v_codes jsonb;   -- tedarikci|urun kodu -> [kimlik]
  -- Bu istekte gecen anahtarlar: yalnizca bunlarla ilgili kayitlar yuklenir (haritalar kucuk kalir).
  v_want_display text[];
  v_want_name text[];
  v_want_base text[];
  v_want_code text[];
  v_same boolean;
  v_unclear boolean;
  v_row integer;
  v_supplier uuid;
  v_name text;
  v_brand text;
  v_collection text;
  v_color text;
  v_variant text;
  v_code text;
  v_category text;
  v_mode text;
  v_cost numeric;
  v_sale numeric;
  v_active boolean;
  v_id jsonb;
  v_display text;
  v_display_key text;
  v_name_key text;
  v_base_key text;
  v_code_key text;
  v_product_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Oturum gerekli.' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR NOT (
       public.is_super_admin()
       OR (public.is_company_accounting(p_company_id) AND public.is_company_writable(p_company_id))
     ) THEN
    RAISE EXCEPTION 'Bu firmaya ürün ekleme yetkiniz yok ya da firma salt-okunur durumda.' USING ERRCODE = '42501';
  END IF;
  -- Firma bazli ozellik ayari (varsayilan KAPALI). Rol / abonelik kontrolunun yerine gecmez; super admin de muaf degildir.
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id AND 'product_import' = ANY(c.enabled_modules)) THEN
    RAISE EXCEPTION 'Excel ürün aktarımı bu firmada kapalı.' USING ERRCODE = '42501';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 500 THEN
    RAISE EXCEPTION 'Geçersiz istek: tek seferde en fazla 500 satır.' USING ERRCODE = '22023';
  END IF;

  -- Islem bitene kadar ayni firmanin diger aktarimlari bekler; sonrasinda guncel kayitlari gorur.
  PERFORM pg_advisory_xact_lock(hashtextextended('supplier_product_import:' || p_company_id::text, 0));

  SELECT coalesce(jsonb_object_agg(s.id::text, true), '{}'::jsonb) INTO v_suppliers
  FROM public.suppliers s
  WHERE s.company_id = p_company_id AND s.deleted_at IS NULL;

  WITH incoming AS (
    SELECT lower(coalesce(e->>'supplier_id', '')) AS sid,
           public.perdepro_import_key(public.perdepro_variant_name(
             btrim(coalesce(e->>'name', '')), btrim(coalesce(e->>'color', '')), btrim(coalesce(e->>'variant_code', '')),
             btrim(coalesce(e->>'collection', '')), btrim(coalesce(e->>'brand', '')))) AS display,
           public.perdepro_import_key(e->>'name') AS base,
           public.perdepro_import_key(e->>'code') AS code
    FROM jsonb_array_elements(p_rows) e
  )
  SELECT coalesce(array_agg(DISTINCT display), '{}'), coalesce(array_agg(DISTINCT sid || '|' || display), '{}'),
         coalesce(array_agg(DISTINCT sid || '|' || base), '{}'),
         coalesce(array_agg(DISTINCT sid || '|' || code) FILTER (WHERE code <> ''), '{}')
  INTO v_want_display, v_want_name, v_want_base, v_want_code
  FROM incoming;

  WITH prices AS MATERIALIZED (
    SELECT x.supplier_id::text AS sid, x.product_id,
           public.perdepro_import_key(x.product_name) AS display,
           public.perdepro_import_key(x.product_code) AS code,
           jsonb_build_object(
             'b', public.perdepro_import_key(x.brand), 'k', public.perdepro_import_key(x.collection_name),
             'n', public.perdepro_import_key(coalesce(nullif(x.base_name, ''), x.product_name)),
             'c', public.perdepro_import_key(x.color_name), 'v', public.perdepro_import_key(x.variant_code)) AS id
    FROM public.supplier_product_prices x
    WHERE x.company_id = p_company_id
  ),
  cards AS MATERIALIZED (
    SELECT p.id, public.perdepro_import_key(p.name) AS display FROM public.products p WHERE p.company_id = p_company_id
  ),
  names AS (
    SELECT sid || '|' || display AS k FROM prices
    UNION
    SELECT prices.sid || '|' || cards.display FROM prices JOIN cards ON cards.id = prices.product_id
  )
  SELECT
    coalesce((SELECT jsonb_object_agg(k, true) FROM names WHERE k = ANY (v_want_name)), '{}'::jsonb),
    coalesce((SELECT jsonb_object_agg(display, true) FROM (
      SELECT display FROM cards UNION SELECT display FROM prices) known
      WHERE display <> '' AND display = ANY (v_want_display)), '{}'::jsonb),
    coalesce((SELECT jsonb_object_agg(k, list) FROM (
      SELECT sid || '|' || (id->>'n') AS k, jsonb_agg(id) AS list FROM prices
      WHERE sid || '|' || (id->>'n') = ANY (v_want_base) GROUP BY 1) by_base), '{}'::jsonb),
    coalesce((SELECT jsonb_object_agg(k, list) FROM (
      SELECT sid || '|' || code AS k, jsonb_agg(id) AS list FROM prices
      WHERE code <> '' AND sid || '|' || code = ANY (v_want_code) GROUP BY 1) by_code), '{}'::jsonb)
  INTO v_names, v_known, v_bases, v_codes;

  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    v_row := NULL;
    BEGIN
      v_row := (r->>'row')::integer;
      v_supplier := (r->>'supplier_id')::uuid;
      v_name := btrim(coalesce(r->>'name', ''));
      v_brand := nullif(btrim(coalesce(r->>'brand', '')), '');
      v_collection := nullif(btrim(coalesce(r->>'collection', '')), '');
      v_color := nullif(btrim(coalesce(r->>'color', '')), '');
      v_variant := nullif(btrim(coalesce(r->>'variant_code', '')), '');
      v_code := nullif(btrim(coalesce(r->>'code', '')), '');
      v_category := r->>'category';
      v_mode := r->>'pricing_mode';
      -- Bos fiyat, tekli urun formundaki gibi 0 kaydedilir.
      v_cost := round(coalesce((r->>'cost_price')::numeric, 0), 2);
      v_sale := round(coalesce((r->>'unit_price')::numeric, 0), 2);
      v_active := coalesce((r->>'is_active')::boolean, true);

      IF v_supplier IS NULL OR NOT (v_suppliers ? v_supplier::text) THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'error', 'reason', 'Tedarikçi bu firmada bulunamadı veya pasif.');
        CONTINUE;
      END IF;
      IF v_name = '' OR length(v_name) > 200
         OR greatest(length(coalesce(v_brand, '')), length(coalesce(v_collection, '')), length(coalesce(v_color, '')),
                     length(coalesce(v_variant, '')), length(coalesce(v_code, ''))) > 100
         OR v_category IS NULL OR v_category NOT IN ('stor','zebra','tul','fon','jalousie','picasso','plicell','rustik',
                                                     'dekoratif_ray','kruvaze','katlamali_mekanizma','ip_perde','aksesuar','diger')
         OR v_mode IS NULL OR v_mode NOT IN ('m2','mtul','adet')
         OR NOT (v_cost >= 0 AND v_cost <= 9999999999.99)
         OR NOT (v_sale >= 0 AND v_sale <= 9999999999.99) THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'error', 'reason', 'Satır verisi geçersiz (ad, varyant, kategori, birim veya fiyat).');
        CONTINUE;
      END IF;

      v_id := jsonb_build_object(
        'b', public.perdepro_import_key(v_brand), 'k', public.perdepro_import_key(v_collection),
        'n', public.perdepro_import_key(v_name), 'c', public.perdepro_import_key(v_color), 'v', public.perdepro_import_key(v_variant));
      v_display := public.perdepro_variant_name(v_name, v_color, v_variant, v_collection, v_brand);
      v_display_key := public.perdepro_import_key(v_display);
      v_name_key := v_supplier::text || '|' || v_display_key;
      v_base_key := v_supplier::text || '|' || (v_id->>'n');
      v_code_key := CASE WHEN v_code IS NULL THEN NULL ELSE v_supplier::text || '|' || public.perdepro_import_key(v_code) END;

      -- Ayni addaki kayitlarla iliski tek geciste hesaplanir.
      SELECT coalesce(bool_or(rel = 'same'), false), coalesce(bool_or(rel = 'ambiguous'), false)
      INTO v_same, v_unclear
      FROM (SELECT public.perdepro_compare_variants(e.value, v_id) AS rel
            FROM jsonb_array_elements(coalesce(v_bases->v_base_key, '[]'::jsonb)) e) m;
      IF v_same OR v_names ? v_name_key THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'duplicate', 'reason', 'Bu ürün / varyant bu tedarikçide zaten kayıtlı.');
        CONTINUE;
      END IF;
      IF v_code_key IS NOT NULL THEN
        SELECT coalesce(bool_or(rel = 'same'), false), v_unclear OR coalesce(bool_or(rel = 'ambiguous'), false)
        INTO v_same, v_unclear
        FROM (SELECT public.perdepro_compare_codes(e.value, v_id) AS rel
              FROM jsonb_array_elements(coalesce(v_codes->v_code_key, '[]'::jsonb)) e) m;
        IF v_same THEN
          v_results := v_results || jsonb_build_object('row', v_row, 'status', 'duplicate', 'reason', 'Bu ürün kodu bu tedarikçide zaten kayıtlı.');
          CONTINUE;
        END IF;
      END IF;
      IF v_unclear OR v_known ? v_display_key THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'review', 'reason', 'Mevcut bir ürünle ilişkisi belirsiz; bağlanmadı, inceleyin.');
        CONTINUE;
      END IF;

      INSERT INTO public.products (company_id, name, category, pricing_mode, unit_price, cost_price, min_area, is_active)
      VALUES (p_company_id, v_display, v_category, v_mode, v_sale, v_cost, 2, v_active)
      RETURNING id INTO v_product_id;

      INSERT INTO public.supplier_product_prices
        (company_id, supplier_id, product_id, product_name, product_category, product_code,
         brand, collection_name, base_name, color_name, variant_code, unit_cost, currency)
      VALUES
        (p_company_id, v_supplier, v_product_id, v_display, v_category, v_code,
         v_brand, v_collection, v_name, v_color, v_variant, v_cost, 'TRY');

      v_known := v_known || jsonb_build_object(v_display_key, true);
      v_names := v_names || jsonb_build_object(v_name_key, true);
      v_bases := jsonb_set(v_bases, ARRAY[v_base_key], coalesce(v_bases->v_base_key, '[]'::jsonb) || v_id);
      IF v_code_key IS NOT NULL THEN
        v_codes := jsonb_set(v_codes, ARRAY[v_code_key], coalesce(v_codes->v_code_key, '[]'::jsonb) || v_id);
      END IF;
      v_results := v_results || jsonb_build_object('row', v_row, 'status', 'inserted');
    EXCEPTION
      WHEN unique_violation THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'duplicate', 'reason', 'Bu ürün zaten kayıtlı.');
      WHEN OTHERS THEN
        -- Satirin tum yazmalari geri alinir; diger satirlar devam eder.
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'error', 'reason', 'Kaydedilemedi: ' || SQLERRM);
    END;
  END LOOP;

  RETURN v_results;
END
$fn$;

REVOKE ALL ON FUNCTION public.import_supplier_products(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_supplier_products(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.perdepro_variant_name(text, text, text, text, text),
  public.perdepro_differs(text, text), public.perdepro_compare_variants(jsonb, jsonb),
  public.perdepro_compare_codes(jsonb, jsonb) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
