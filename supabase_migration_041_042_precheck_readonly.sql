-- Migration 041 / 042 on kontrolu: SALT OKUNUR. Yalnizca sistem kataloglarini okur; musteri verisi okumaz,
-- hicbir sey degistirmez. SQL Editor'da tek parca calistirin; tum bulgular tek tabloda doner.
-- durum: ENGEL = aktarim calismaz / migration uygulanamaz; INCELE = elle bakilmali; OK / BILGI.
WITH t(tbl) AS (VALUES ('supplier_product_prices'), ('products'), ('suppliers')),
-- 041 + 042 islevinin INSERT ettigi sutunlar (042'nin ekledikleri dahil)
written(tbl, col) AS (
  SELECT 'products', unnest(ARRAY['company_id','name','category','pricing_mode','unit_price','cost_price','min_area','is_active'])
  UNION ALL
  SELECT 'supplier_product_prices', unnest(ARRAY['company_id','supplier_id','product_id','product_name','product_category','product_code',
         'brand','collection_name','base_name','color_name','variant_code','unit_cost','currency'])
),
cols AS (
  SELECT c.relname AS tbl, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS typ, a.attnotnull AS notnull,
         pg_get_expr(d.adbin, d.adrelid) AS def, a.attidentity <> '' AS identity, a.attgenerated <> '' AS generated
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN t ON t.tbl = c.relname
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attnum > 0 AND NOT a.attisdropped
),
cons AS (
  SELECT c.relname AS tbl, k.conname, k.contype, pg_get_constraintdef(k.oid) AS def
  FROM pg_constraint k
  JOIN pg_class c ON c.oid = k.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN t ON t.tbl = c.relname
),
idx AS (
  SELECT c.relname AS tbl, i.relname AS name, pg_get_indexdef(x.indexrelid) AS def
  FROM pg_index x
  JOIN pg_class c ON c.oid = x.indrelid
  JOIN pg_class i ON i.oid = x.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN t ON t.tbl = c.relname
  WHERE x.indisunique
),
findings AS (
  -- 1) Eski sutunlar: aktarim bunlari yazmaz
  SELECT 1 AS sira, 'eski sutun' AS bolum, 'supplier_product_prices.' || w.col AS nesne,
         coalesce(format('tip=%s zorunlu=%s varsayilan=%s', c.typ, c.notnull, coalesce(c.def, 'yok')), 'sutun yok') AS ayrinti,
         CASE WHEN c.col IS NULL THEN 'OK'
              WHEN c.notnull AND c.def IS NULL AND NOT c.identity AND NOT c.generated THEN 'ENGEL'
              ELSE 'OK' END AS durum
  FROM (VALUES ('product_type'), ('unit_price')) w(col)
  LEFT JOIN cols c ON c.tbl = 'supplier_product_prices' AND c.col = w.col
  UNION ALL
  -- 2) Zorunlu, varsayilansiz ve aktarimin yazmadigi diger sutunlar
  SELECT 2, 'zorunlu sutun', c.tbl || '.' || c.col, format('tip=%s varsayilan=yok; aktarim yazmiyor', c.typ), 'ENGEL'
  FROM cols c
  WHERE c.tbl IN ('products', 'supplier_product_prices') AND c.notnull AND c.def IS NULL AND NOT c.identity AND NOT c.generated
    AND c.col NOT IN ('product_type', 'unit_price')
    AND NOT EXISTS (SELECT 1 FROM written w WHERE w.tbl = c.tbl AND w.col = c.col)
  UNION ALL
  -- 3) Aktarimin yazdigi sutunlar
  SELECT 3, 'yazilan sutun', w.tbl || '.' || w.col,
         coalesce(format('tip=%s zorunlu=%s varsayilan=%s', c.typ, c.notnull, coalesce(c.def, 'yok')), 'sutun yok'),
         CASE WHEN c.col IS NOT NULL THEN
                CASE WHEN w.col IN ('product_code','brand','collection_name','base_name','color_name','variant_code') AND c.typ <> 'text' THEN 'INCELE' ELSE 'OK' END
              WHEN w.col IN ('product_code','brand','collection_name','base_name','color_name','variant_code') THEN 'BILGI: migration ekleyecek'
              ELSE 'ENGEL' END
  FROM written w LEFT JOIN cols c ON c.tbl = w.tbl AND c.col = w.col
  UNION ALL
  SELECT 3, 'okunan sutun', 'suppliers.' || w.col, coalesce('tip=' || c.typ, 'sutun yok'), CASE WHEN c.col IS NULL THEN 'ENGEL' ELSE 'OK' END
  FROM (VALUES ('id'), ('company_id'), ('name'), ('deleted_at')) w(col)
  LEFT JOIN cols c ON c.tbl = 'suppliers' AND c.col = w.col
  UNION ALL
  -- 4) Kisitlar
  SELECT 4, 'kisit', tbl || ' ' || conname, def,
         CASE WHEN contype = 'c' THEN 'INCELE'
              WHEN contype = 'u' AND NOT (tbl = 'supplier_product_prices' AND def ~* '^UNIQUE \(company_id, supplier_id, product_(name|id)\)$') THEN 'INCELE'
              ELSE 'BILGI' END
  FROM cons
  UNION ALL
  SELECT 5, 'tekil indeks', tbl || ' ' || name, def,
         CASE WHEN EXISTS (SELECT 1 FROM cons k WHERE k.conname = idx.name) THEN 'BILGI' ELSE 'INCELE' END
  FROM idx
  UNION ALL
  -- 6) Uygulamanin beklendigi tekillik (siparis ekranindaki onConflict bunu kullanir)
  SELECT 6, 'beklenen tekillik', 'supplier_product_prices (company_id, supplier_id, product_name)',
         coalesce((SELECT string_agg(name, ', ') FROM idx WHERE tbl = 'supplier_product_prices' AND def ~* '\(company_id, supplier_id, product_name\)'), 'yok'),
         CASE WHEN EXISTS (SELECT 1 FROM idx WHERE tbl = 'supplier_product_prices' AND def ~* '\(company_id, supplier_id, product_name\)') THEN 'OK' ELSE 'INCELE' END
  UNION ALL
  -- 7) Tetikleyiciler ve satir duzeyi guvenlik
  SELECT 7, 'tetikleyici', c.relname || ' ' || g.tgname, p.proname, 'BILGI'
  FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN t ON t.tbl = c.relname JOIN pg_proc p ON p.oid = g.tgfoid
  WHERE NOT g.tgisinternal
  UNION ALL
  SELECT 8, 'rls', c.relname, format('acik=%s zorlanmis=%s politika=%s', c.relrowsecurity, c.relforcerowsecurity,
           (SELECT count(*) FROM pg_policy y WHERE y.polrelid = c.oid)),
         CASE WHEN c.relrowsecurity AND EXISTS (SELECT 1 FROM pg_policy y WHERE y.polrelid = c.oid) THEN 'OK' ELSE 'INCELE' END
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public' JOIN t ON t.tbl = c.relname
  UNION ALL
  SELECT 9, 'politika', tablename || ' ' || policyname, format('%s %s USING %s CHECK %s', permissive, cmd, coalesce(qual, '-'), coalesce(with_check, '-')), 'BILGI'
  FROM pg_policies WHERE schemaname = 'public' AND tablename IN (SELECT tbl FROM t)
  UNION ALL
  -- 10) Yetki islevleri (041 on kosulu)
  SELECT 10, 'islev', f.sig, coalesce(left(regexp_replace(p.prosrc, '\s+', ' ', 'g'), 600), 'yok'),
         CASE WHEN p.oid IS NULL THEN 'ENGEL' ELSE 'OK' END
  FROM (VALUES ('public.is_super_admin()'), ('public.is_company_accounting(uuid)'), ('public.is_company_writable(uuid)')) f(sig)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(f.sig)
  UNION ALL
  SELECT 11, 'yeni islev', f.sig, CASE WHEN to_regprocedure(f.sig) IS NULL THEN 'henuz yok' ELSE 'zaten var' END,
         CASE WHEN to_regprocedure(f.sig) IS NULL THEN 'BILGI' ELSE 'INCELE' END
  FROM (VALUES ('public.import_supplier_products(uuid,jsonb)'), ('public.perdepro_import_key(text)'),
               ('public.perdepro_variant_name(text,text,text,text,text)')) f(sig)
  UNION ALL
  SELECT 12, 'sunucu', 'surum / kodlama / statement_timeout',
         format('%s | %s | authenticated: %s', current_setting('server_version'), current_setting('server_encoding'),
                coalesce((SELECT array_to_string(rolconfig, ',') FROM pg_roles WHERE rolname = 'authenticated'), '-')),
         CASE WHEN current_setting('server_version_num')::int >= 130000 AND current_setting('server_encoding') = 'UTF8' THEN 'OK' ELSE 'ENGEL' END
)
SELECT bolum, nesne, ayrinti, durum
FROM findings
ORDER BY CASE WHEN durum = 'ENGEL' THEN 0 WHEN durum = 'INCELE' THEN 1 ELSE 2 END, sira, nesne;
