-- =====================================================================
-- Migration 041: Excel'den toplu tedarikci urunu aktarimi
--
-- * supplier_product_prices.product_code (metin, opsiyonel) eklenir.
-- * import_supplier_products(company, rows) RPC'si eklenir.
--
-- SECURITY INVOKER: mevcut RLS politikalari ve tetikleyiciler aynen uygulanir.
-- Ek olarak yetki / lisans / tedarikci-firma kapsami acikca dogrulanir.
-- Firma basina advisory kilit: cift tiklama ve eszamanli yuklemeler siraya girer;
-- mevcut kayitlarin UZERINE YAZILMAZ (yalnizca INSERT).
-- Ayni adli urun baska bir kayitta varsa yalnizca ada dayanarak BAGLANMAZ ('review').
-- Eklemeli ve tekrar calistirilabilir. Geri alma: supabase_migration_041_rollback.sql
-- =====================================================================
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.supplier_product_prices') IS NULL
     OR to_regprocedure('public.is_super_admin()') IS NULL
     OR to_regprocedure('public.is_company_accounting(uuid)') IS NULL
     OR to_regprocedure('public.is_company_writable(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Migration 041 on kosulu saglanmiyor (tablo veya yetki fonksiyonlari eksik).';
  END IF;
END $$;

ALTER TABLE public.supplier_product_prices ADD COLUMN IF NOT EXISTS product_code text;

-- Istemcideki importKey() ile ayni karsilastirma anahtari (Turkce buyuk/kucuk harf, bosluk).
CREATE OR REPLACE FUNCTION public.perdepro_import_key(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $fn$
  SELECT lower(translate(
    btrim(regexp_replace(translate(normalize(coalesce(p_value, ''), NFC), chr(160), ' '), '\s+', ' ', 'g')),
    'IİÇĞÖŞÜÂÎÛ', 'ıiçğöşüâîû'))
$fn$;

CREATE OR REPLACE FUNCTION public.import_supplier_products(p_company_id uuid, p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $fn$
DECLARE
  r jsonb;
  v_results jsonb := '[]'::jsonb;
  v_suppliers jsonb;
  v_names jsonb;
  v_codes jsonb;
  v_known jsonb;
  v_row integer;
  v_supplier uuid;
  v_name text;
  v_code text;
  v_category text;
  v_mode text;
  v_cost numeric;
  v_sale numeric;
  v_active boolean;
  v_name_key text;
  v_code_key text;
  v_card_key text;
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

  -- Tedarikci + ad: fiyat satirinin adi ve bagli urun kartinin adi.
  SELECT coalesce(jsonb_object_agg(k, true), '{}'::jsonb) INTO v_names
  FROM (
    SELECT x.supplier_id::text || '|' || public.perdepro_import_key(x.product_name) AS k
    FROM public.supplier_product_prices x WHERE x.company_id = p_company_id
    UNION
    SELECT x.supplier_id::text || '|' || public.perdepro_import_key(p.name)
    FROM public.supplier_product_prices x
    JOIN public.products p ON p.id = x.product_id AND p.company_id = x.company_id
    WHERE x.company_id = p_company_id
  ) names
  WHERE k IS NOT NULL;

  -- Firmada herhangi bir urun kartinda ya da fiyat satirinda kullanilan adlar.
  SELECT coalesce(jsonb_object_agg(k, true), '{}'::jsonb) INTO v_known
  FROM (
    SELECT public.perdepro_import_key(p.name) AS k FROM public.products p WHERE p.company_id = p_company_id
    UNION
    SELECT public.perdepro_import_key(x.product_name) FROM public.supplier_product_prices x WHERE x.company_id = p_company_id
  ) known
  WHERE k <> '';

  SELECT coalesce(jsonb_object_agg(x.supplier_id::text || '|' || public.perdepro_import_key(x.product_code), true), '{}'::jsonb)
  INTO v_codes
  FROM public.supplier_product_prices x
  WHERE x.company_id = p_company_id AND public.perdepro_import_key(x.product_code) <> '';

  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    v_row := NULL;
    BEGIN
      v_row := (r->>'row')::integer;
      v_supplier := (r->>'supplier_id')::uuid;
      v_name := btrim(coalesce(r->>'name', ''));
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
      IF v_name = '' OR length(v_name) > 200 OR length(coalesce(v_code, '')) > 100
         OR v_category IS NULL OR v_category NOT IN ('stor','zebra','tul','fon','jalousie','picasso','plicell','rustik',
                                                     'dekoratif_ray','kruvaze','katlamali_mekanizma','ip_perde','aksesuar','diger')
         OR v_mode IS NULL OR v_mode NOT IN ('m2','mtul','adet')
         OR NOT (v_cost >= 0 AND v_cost <= 9999999999.99)
         OR NOT (v_sale >= 0 AND v_sale <= 9999999999.99) THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'error', 'reason', 'Satır verisi geçersiz (ad, kategori, birim veya fiyat).');
        CONTINUE;
      END IF;

      v_card_key := public.perdepro_import_key(v_name);
      v_name_key := v_supplier::text || '|' || v_card_key;
      v_code_key := CASE WHEN v_code IS NULL THEN NULL ELSE v_supplier::text || '|' || public.perdepro_import_key(v_code) END;

      IF v_names ? v_name_key THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'duplicate', 'reason', 'Bu ürün bu tedarikçide zaten kayıtlı.');
        CONTINUE;
      END IF;
      IF v_code_key IS NOT NULL AND v_codes ? v_code_key THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'duplicate', 'reason', 'Bu ürün kodu bu tedarikçide zaten kayıtlı.');
        CONTINUE;
      END IF;
      IF v_known ? v_card_key THEN
        v_results := v_results || jsonb_build_object('row', v_row, 'status', 'review', 'reason', 'Aynı adlı ürün zaten kayıtlı. Yalnızca ada bakılarak bağlanmadı; inceleyin.');
        CONTINUE;
      END IF;

      INSERT INTO public.products (company_id, name, category, pricing_mode, unit_price, cost_price, min_area, is_active)
      VALUES (p_company_id, v_name, v_category, v_mode, v_sale, v_cost, 2, v_active)
      RETURNING id INTO v_product_id;

      INSERT INTO public.supplier_product_prices
        (company_id, supplier_id, product_id, product_name, product_category, product_code, unit_cost, currency)
      VALUES
        (p_company_id, v_supplier, v_product_id, v_name, v_category, v_code, v_cost, 'TRY');

      v_known := v_known || jsonb_build_object(v_card_key, true);
      v_names := v_names || jsonb_build_object(v_name_key, true);
      IF v_code_key IS NOT NULL THEN
        v_codes := v_codes || jsonb_build_object(v_code_key, true);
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
GRANT EXECUTE ON FUNCTION public.perdepro_import_key(text) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Dogrulama (salt okunur):
-- SELECT to_regprocedure('public.import_supplier_products(uuid,jsonb)');
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema='public' AND table_name='supplier_product_prices' AND column_name='product_code';
