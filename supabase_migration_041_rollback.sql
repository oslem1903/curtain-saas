-- Migration 041 geri alma. Aktarilmis urun ve fiyat satirlari SILINMEZ.
BEGIN;
DROP FUNCTION IF EXISTS public.import_supplier_products(uuid, jsonb);
DROP FUNCTION IF EXISTS public.perdepro_import_key(text);
-- product_code sutunu veri kaybi olmasin diye birakilir. Gerekirse ayrica:
-- ALTER TABLE public.supplier_product_prices DROP COLUMN product_code;
COMMIT;
NOTIFY pgrst, 'reload schema';
