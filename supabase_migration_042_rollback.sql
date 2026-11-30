-- Migration 042 geri alma: 042 islevleri kaldirilir. Sutunlar ve aktarilmis veriler SILINMEZ.
-- Ardindan supabase_migration_041_supplier_product_import.sql yeniden calistirilirsa 041 islevi geri gelir.
-- DIKKAT: 041 istemcisi / islevi marka, kartela ve varyant bilgisini bilmez.
BEGIN;
DROP FUNCTION IF EXISTS public.import_supplier_products(uuid, jsonb);
DROP FUNCTION IF EXISTS public.perdepro_compare_variants(jsonb, jsonb);
DROP FUNCTION IF EXISTS public.perdepro_compare_codes(jsonb, jsonb);
DROP FUNCTION IF EXISTS public.perdepro_differs(text, text);
DROP FUNCTION IF EXISTS public.perdepro_variant_name(text, text, text, text, text);
COMMIT;
NOTIFY pgrst, 'reload schema';
