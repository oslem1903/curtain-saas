-- Migration 041 yerel test semasi: Supabase auth taklidi ve urun/tedarikci tablolari.
-- CANLI veritabaninda CALISTIRILMAZ.
create role anon; create role authenticated; create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;

create table public.companies(id uuid primary key, name text, writable boolean not null default true,
  enabled_modules text[] default array['product_import']); -- aktarim ayari; kapali durum verify.ts'de gercek oturumla sinanir
create table public.profiles(user_id uuid primary key, role text);
create table public.company_members(company_id uuid, user_id uuid, role text, is_active boolean default true);
create table public.suppliers(id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id), name text, deleted_at timestamptz);
create table public.products(id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id),
  created_at timestamptz default now(), name text, category text, pricing_mode text, unit_price numeric, min_price numeric default 0,
  min_area numeric default 0, is_active boolean default true, cost_price numeric(12,2) not null default 0 check (cost_price >= 0));

create function public.is_super_admin() returns boolean language sql stable security definer set search_path=public as
  $$select exists(select 1 from profiles where user_id=auth.uid() and role='super_admin')$$;
create function public.is_company_member(p uuid) returns boolean language sql stable security definer set search_path=public as
  $$select exists(select 1 from company_members where user_id=auth.uid() and company_id=p and is_active)$$;
create function public.is_company_admin(p uuid) returns boolean language sql stable security definer set search_path=public as
  $$select exists(select 1 from company_members where user_id=auth.uid() and company_id=p and is_active and role in ('owner','admin'))$$;
create function public.is_company_accounting(p uuid) returns boolean language sql stable security definer set search_path=public as
  $$select exists(select 1 from company_members where user_id=auth.uid() and company_id=p and is_active and role in ('owner','admin','accountant'))$$;
create function public.is_company_writable(p uuid) returns boolean language sql stable security definer set search_path=public as
  $$select public.is_super_admin() or (public.is_company_admin(p) and coalesce((select writable from companies where id=p),false))$$;
