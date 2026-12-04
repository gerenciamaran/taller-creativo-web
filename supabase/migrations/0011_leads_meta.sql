-- Clientes potenciales que llegan de los anuncios de formulario de Meta (Lead Ads de Facebook / Instagram).
--
-- Flujo: alguien llena el formulario del anuncio → Meta avisa a la función de borde `meta-leads` (webhook firmado) →
-- la función pide a Meta los datos del formulario y los guarda aquí (una fila por formulario, sin duplicados) →
-- el administrador los ve en el panel de Supabase / en /admin y los marca como contactados.
--
-- Privacidad: estos datos los entregó la persona a Meta al llenar el formulario del anuncio; el formulario debe enlazar
-- la política de privacidad (https://tallercreativo.com.co/privacidad). Nadie los lee desde el navegador salvo un
-- administrador de la academia (is_academy_admin()). La función de borde escribe con service_role.
--
-- Ajustes (en academy_settings; se cargan a mano desde el SQL Editor de Supabase; NUNCA en el código ni en el chat):
--   meta_app_secret            «Clave secreta de la app» de Meta for Developers (valida la firma de cada aviso)
--   meta_webhook_verify_token  texto que tú inventas; el mismo que pones al crear el webhook en Meta
--   meta_page_token            token de la Página de Facebook con el permiso leads_retrieval (lee el detalle del lead)
--   meta_page_id               (opcional) ID de la página; por defecto 1497819463405880 (Taller Creativo)

create table if not exists meta_leads (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  meta_lead_id text not null unique,
  nombre text,
  email text,
  telefono text,
  ciudad text,
  respuestas jsonb not null default '{}'::jsonb,   -- el resto de preguntas del formulario
  meta_form_id text,
  meta_ad_id text,
  meta_campaign_id text,
  meta_created_time timestamptz,
  contactado boolean not null default false,
  notas text
);
alter table meta_leads enable row level security;
revoke all on meta_leads from anon, authenticated;
grant all on meta_leads to service_role;
grant select, update (contactado, notas) on meta_leads to authenticated;
create policy meta_leads_admin_read on meta_leads for select to authenticated using (is_academy_admin());
create policy meta_leads_admin_update on meta_leads for update to authenticated using (is_academy_admin()) with check (is_academy_admin());

create index if not exists meta_leads_created_idx on meta_leads (created_at desc);
