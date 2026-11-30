# Migration 041 / 042: izole yerel Supabase testi

Canlı projeye bağlanmaz. Docker, Supabase CLI ve yerel `psql` gerekir.

1. Depo **dışında** boş bir klasörde `npx supabase init`. `supabase/config.toml` içinde `project_id` ve portları diğer yerel
   projelerle çakışmayacak biçimde değiştirin; realtime, studio, storage, edge_runtime, analytics ve seed kapatılabilir.
   Depo klasöründe çalıştırmayın: `supabase/.temp` üretim projesine bağlıdır.
2. `npx supabase start --workdir <klasör>`
3. Depo kökünden: `bash tests/supabase-local/load-schema.sh <db_portu>`
4. `npx supabase status --workdir <klasör> -o env` çıktısındaki adres ve yerel anahtarlarla:
   `LOCAL_SUPABASE_URL`, `LOCAL_ANON_KEY`, `LOCAL_SERVICE_KEY`, `LOCAL_DB_PORT` tanımlayıp
   `npx tsx tests/supabase-local/verify.ts` (boş ortam ister; tekrar için ortamı sıfırlayın).
5. İsteğe bağlı arayüz kontrolü (buton görünürlüğü, `verify.ts` sonrasında):
   `npx tsx tests/supabase-local/verify-ui.ts`. Playwright tarayıcısı farklı sürümdeyse `CHROMIUM_PATH` verin.
6. `npx supabase stop --no-backup --workdir <klasör>`

## Neyi temsil eder, neyi etmez

- Yetki ve abonelik kuralları depodaki SQL dosyalarından yüklenir (024, 025, 023, 026, 027, 029a, 029c, 033, 034, 035,
  037, 038, 041, 042, 009, 010, fatura modülü ve ürün / tedarikçi politikaları). Temel tablolar `tests/sql/` altındaki "canlıdan derlenmiş kopya" dosyalarıdır.
- `base_gaps.sql`: `products`, `supplier_transactions` ve `employees` tanımı depoda yoktur; kolonlar istemci kodundan çıkarılmıştır.
  Üretimdeki varsayılan, CHECK ve UNIQUE kısıtları sınanmaz.
- `base_orders.sql`: sipariş ekranlarının kullandığı sipariş / kalem / montaj / ödeme sütunları da yeniden kurulmuştur.
- Storage (029b), ödeme kampanyaları (039, 040) ve ürün aktarımıyla ilgisiz tablolar yüklenmez; diğer ekranlar
  bu ortamda 400 / 404 hataları verir.
