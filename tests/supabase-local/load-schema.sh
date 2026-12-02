#!/bin/bash
# Bos bir YEREL Supabase'e depodaki sema, yetki ve abonelik kurallarini yukler, sonra 041 ve 042'yi uygular.
# Yalnizca 127.0.0.1'e baglanir. Kullanim (depo kokunden):
#   bash tests/supabase-local/load-schema.sh <yerel_db_portu> [PostgreSQL bin klasoru]
set -euo pipefail
PORT="${1:?yerel veritabani portu}"
BIN="${2:-/c/Program Files/PostgreSQL/17/bin}"
export PGPASSWORD=postgres PGCLIENTENCODING=UTF8   # yerel Supabase varsayilani
T=tests/sql

run() {
  if "$BIN/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f "$1" >/dev/null 2>/tmp/psql.err; then
    echo "  ok   $1"
  else
    echo "  HATA $1"; grep -E "ERROR|DETAIL|HINT" /tmp/psql.err | head -8; exit 1
  fi
}
sql() { printf '%s\n' "$1" > /tmp/inline.sql; run /tmp/inline.sql; }

echo "== Uretim yapisinin depodaki kopyasi"
for f in 01_existing_schema 02_writable 03_tenant 04_maxusers 05_invites 06_old_handle_new_user; do run $T/migration_024/$f.sql; done
run $T/migration_025/15_tables_for_025.sql

echo "== Urun / tedarikci tablolari (eksik olanlar yeniden kuruldu)"
run tests/supabase-local/base_gaps.sql
awk '/^alter table public.supplier_product_prices enable/{exit} {print}' supabase_supplier_product_prices.sql > /tmp/spp_table.sql
run /tmp/spp_table.sql
sql "grant all on public.supplier_product_prices to authenticated;"
run supabase_migration_019_products_cost_price.sql
sql "select public.install_tenant_policy('products', false);"
run supabase_restore_suppliers_rls_policies.sql
run supabase_fix_supplier_product_prices_rls.sql

echo "== Siparis tablolari (eksik sutunlar yeniden kuruldu) ve fatura modulu"
run tests/supabase-local/base_orders.sql
run supabase_migration_009_order_installments_schema.sql
run supabase_migration_010_order_installments_rpc.sql
run supabase_invoices_module.sql
sql "grant all on public.order_payment_plans, public.order_installments, public.invoices, public.invoice_items to authenticated;"

echo "== Abonelik ve yetki migration zinciri"
run supabase_migration_024_self_service_signup_trial.sql
run supabase_migration_025_subscription_guard_extra_tables.sql
run $T/migration_026/40_live_state_for_026.sql
run supabase_migration_023_device_rpc_membership_pick.sql
run supabase_migration_026_super_admin_access_management.sql
run supabase_migration_027_verified_invite_completion.sql
run supabase_migration_029a_subscription_rpcs_only.sql
run supabase_migration_029c_support_ticket_write_open.sql
run supabase_migration_033_solo_billing_modules.sql
run supabase_migration_034_solo_plans.sql
run supabase_migration_035_billing_event_keys.sql
run supabase_migration_038_team_members.sql
run supabase_add_suppliers_soft_delete.sql
run supabase_migration_037_order_installation_mode.sql
awk 'BEGIN{p=0} /^create or replace function public.get_current_auth_context/{p=1} p{print} p && /^grant execute on function public.get_current_auth_context/{exit}' supabase_schema_repair_invites_errors.sql > /tmp/auth_ctx.sql
run /tmp/auth_ctx.sql

if [ -z "${SKIP_IMPORT:-}" ]; then   # SKIP_IMPORT=1: canlinin bugunku hali (041/042 yok)
echo "== 041"
run supabase_migration_041_supplier_product_import.sql
run supabase_migration_041_supplier_product_import.sql
echo "== 042"
run supabase_migration_042_product_variants.sql
run supabase_migration_042_product_variants.sql
fi
sql "notify pgrst, 'reload schema';"
echo "TAMAM"
