-- YEREL TEST ICIN YENIDEN KURULAN SIPARIS SUTUNLARI. URETIM SEMASI DEGILDIR.
-- Depodaki test kopyasinda orders / order_items yalnizca birkac sutunludur; geri kalani siparis olusturma
-- ve siparis detayi ekranlarinin okudugu / yazdigi alanlardan cikarildi. 024 ve 033'ten ONCE yuklenir.
alter table public.customers
  add column if not exists phone text, add column if not exists address text, add column if not exists email text,
  add column if not exists created_at timestamptz not null default now();

alter table public.orders
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz, add column if not exists note text, add column if not exists status text,
  add column if not exists total_amount numeric default 0, add column if not exists deposit_amount numeric default 0,
  add column if not exists paid_amount numeric default 0, add column if not exists remaining_amount numeric default 0,
  add column if not exists fabric_cost numeric default 0, add column if not exists mechanism_cost numeric default 0,
  add column if not exists installation_cost numeric default 0, add column if not exists profit numeric default 0,
  add column if not exists supplier_total_cost numeric default 0, add column if not exists gross_profit numeric default 0,
  add column if not exists assigned_to uuid, add column if not exists assigned_staff_id uuid,
  add column if not exists assigned_user_id uuid, add column if not exists created_by uuid, add column if not exists appointment_id uuid,
  add column if not exists payment_due_date date, add column if not exists due_at timestamptz, add column if not exists due_remind_days integer,
  add column if not exists due_done boolean default false, add column if not exists due_done_at timestamptz,
  add constraint orders_customer_fk foreign key (customer_id) references public.customers(id);

alter table public.order_items
  add column if not exists company_id uuid references public.companies(id),
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists product_type text, add column if not exists width_cm numeric, add column if not exists height_cm numeric,
  add column if not exists unit_price numeric, add column if not exists line_total numeric, add column if not exists area_m2 numeric,
  add column if not exists room text, add column if not exists note text, add column if not exists fabric_width_cm numeric,
  add column if not exists sewing_allowance_cm numeric, add column if not exists calculation_note text,
  add column if not exists supplier_id uuid references public.suppliers(id), add column if not exists supplier_unit_cost numeric,
  add column if not exists supplier_total_cost numeric, add column if not exists profit numeric,
  add column if not exists product_options jsonb, add column if not exists supplier_transaction_id uuid;

alter table public.order_items add constraint order_items_order_fk foreign key (order_id) references public.orders(id) on delete cascade;

create table public.installation_jobs (
  id uuid primary key default gen_random_uuid(), company_id uuid references public.companies(id), order_id uuid references public.orders(id),
  status text, assigned_staff_id uuid, is_internal_installation boolean default false, created_at timestamptz not null default now(),
  customer_name text, completed_at timestamptz, updated_at timestamptz default now()
);
create table public.payments (
  id uuid primary key default gen_random_uuid(), company_id uuid references public.companies(id), order_id uuid references public.orders(id),
  payment_date timestamptz default now(), amount numeric, method text, note text, reverses_payment_id uuid
);
select public.install_tenant_policy('order_items', false);
select public.install_tenant_policy('installation_jobs', false);
select public.install_tenant_policy('payments', false);
grant all on public.customers, public.orders, public.order_items, public.installation_jobs, public.payments to authenticated;
