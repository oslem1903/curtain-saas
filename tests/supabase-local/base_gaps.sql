-- YEREL TEST ICIN YENIDEN KURULAN TABLOLAR. URETIM SEMASI DEGILDIR.
-- Depoda products, supplier_transactions ve employees icin CREATE TABLE yok; suppliers icin yalnizca uc kolonlu
-- test kopyasi var. Kolonlar istemci kodunun okudugu / yazdigi alanlardan cikarildi.
-- Uretimdeki varsayilanlar, CHECK ve UNIQUE kisitlari bu dosyada BILINMEZ.
create table public.products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  created_at timestamptz not null default now(),
  name text, category text, pricing_mode text,
  unit_price numeric default 0, min_price numeric default 0, min_area numeric default 0,
  waste_rate numeric default 0, rounding_rule numeric default 0,
  currency text default 'TL', description text, is_active boolean default true
);

alter table public.suppliers
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists address text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

create table public.supplier_transactions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  supplier_id uuid references public.suppliers(id),
  transaction_type text, amount numeric, description text, payment_method text,
  reference_no text, order_id uuid, order_item_id uuid,
  transaction_date timestamptz default now(), created_at timestamptz not null default now()
);

-- Siparis ekrani urun listesini yuklerken personel tablosunu da okur.
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid, full_name text, target_role text, is_active boolean default true
);
alter table public.employees enable row level security;
create policy employees_member_select on public.employees for select to authenticated using (public.is_company_member(company_id));

grant all on public.employees, public.products, public.suppliers, public.supplier_transactions to authenticated;
