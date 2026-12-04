-- API de conversiones de Meta: reporta cada compra aprobada (Purchase) desde el servidor.
--
-- Por qué: el píxel del navegador pierde compras (bloqueadores, pestañas cerradas antes de /gracias). Con el mismo
-- event_id (la referencia del pedido) Meta cuenta una sola vez la compra que le llega por los dos caminos.
--
-- Privacidad: SOLO se reporta el pedido de quien aceptó las cookies de Meta en el sitio (meta_consent). Se guarda la
-- IP y el navegador de esa persona únicamente para enviar el evento y se borran apenas Meta lo recibe.
--
-- Flujo: create_order() guarda el consentimiento, fbp/fbc (cookies del píxel), IP y navegador → cuando el pago se aprueba,
-- wompi-confirm llama a la función de borde `meta-capi`, que reserva el pedido con claim_meta_event(), envía el evento
-- a Meta (correo cifrado con SHA-256) y deja el resultado con finish_meta_event(). pg_cron reintenta cada 10 minutos.
--
-- Ajustes (en academy_settings; se cargan una vez desde el SQL Editor de Supabase; NUNCA en el código ni en el chat):
--   meta_pixel_id        ID del píxel / conjunto de datos de Meta
--   meta_capi_token      token de acceso (usuario del sistema con permiso sobre ese conjunto de datos)
--   meta_capi_enabled    'on' para enviar
--   meta_test_event_code (opcional) código de «Probar eventos»; mientras exista, los eventos van como prueba

alter table orders
  add column if not exists meta_consent boolean not null default false,
  add column if not exists meta_fbp text,
  add column if not exists meta_fbc text,
  add column if not exists meta_ip text,
  add column if not exists meta_ua text,
  add column if not exists meta_capi_status text check (meta_capi_status in ('SENDING', 'SENT', 'ERROR')),
  add column if not exists meta_capi_attempts int not null default 0,
  add column if not exists meta_capi_claimed_at timestamptz,
  add column if not exists meta_capi_at timestamptz,
  add column if not exists meta_capi_error text;

create index if not exists orders_meta_pending_idx on orders (paid_at)
  where status = 'APPROVED' and meta_consent and meta_capi_status is distinct from 'SENT';

-- ---------- crear pedido (ahora también guarda el consentimiento y los datos del píxel) ----------
drop function if exists create_order(text, text[], text, text, text);
create or replace function create_order(
  p_email text, p_slugs text[], p_name text default null, p_id_type text default null, p_id_number text default null,
  p_meta_consent boolean default false, p_fbp text default null, p_fbc text default null
)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_idt text := upper(btrim(coalesce(p_id_type, '')));
  v_idn text := upper(regexp_replace(btrim(coalesce(p_id_number, '')), '[\s.\-]', '', 'g'));
  keys text[]; total bigint; ref text; cents bigint; pub text; sec text; sig text;
  v_consent boolean := coalesce(p_meta_consent, false);
  v_fbp text; v_fbc text; v_ip text; v_ua text; hdr json;
begin
  if not checkout_enabled() then raise exception 'Los pagos en línea todavía no están activos. Pídelo por WhatsApp.'; end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254 then raise exception 'Escribe un correo válido.'; end if;
  if invoicing_enabled() then
    if length(v_name) < 3 or length(v_name) > 120 then raise exception 'Escribe tu nombre completo (así sale en la factura).'; end if;
    if v_idt not in ('CC', 'CE', 'NIT', 'PP') then raise exception 'Elige el tipo de documento.'; end if;
    if v_idt in ('CC', 'CE', 'NIT') and v_idn !~ '^[0-9]{5,12}$' then raise exception 'Escribe tu número de documento solo con números (sin puntos ni dígito de verificación).'; end if;
    if v_idt = 'PP' and v_idn !~ '^[A-Z0-9]{5,20}$' then raise exception 'Escribe el número de tu pasaporte.'; end if;
  else
    v_name := nullif(v_name, ''); v_idt := nullif(v_idt, ''); v_idn := nullif(v_idn, '');
  end if;
  if (select count(*) from orders where email = v_email and status = 'PENDING' and created_at > now() - interval '1 hour') >= 8 then
    raise exception 'Hay muchos intentos de pago seguidos con este correo. Espera un rato o pídelo por WhatsApp.';
  end if;
  select array_agg(distinct s order by s) into keys from unnest(coalesce(p_slugs, '{}')) s;
  total := compute_price_cop(keys);
  cents := total * 100;
  ref := 'TC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 14));
  pub := tc_setting('wompi_public_key');
  sec := tc_setting('wompi_integrity_secret');
  sig := encode(digest(ref || cents::text || 'COP' || sec, 'sha256'), 'hex');

  -- Datos para Meta: solo con consentimiento y con formato válido; si no, no se guarda nada.
  if v_consent then
    v_fbp := case when p_fbp ~ '^fb\.[0-9]\.[0-9]{10,14}\.[A-Za-z0-9_.-]{1,200}$' then p_fbp end;
    v_fbc := case when p_fbc ~ '^fb\.[0-9]\.[0-9]{10,14}\.[A-Za-z0-9_.-]{1,300}$' then p_fbc end;
    begin
      hdr := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
      v_ip := nullif(btrim(split_part(coalesce(hdr->>'x-forwarded-for', ''), ',', 1)), '');
      v_ua := left(nullif(hdr->>'user-agent', ''), 400);
    exception when others then v_ip := null; v_ua := null;
    end;
  end if;

  insert into orders(reference, email, slugs, amount_cents, currency, env, buyer_name, buyer_id_type, buyer_id_number,
                     meta_consent, meta_fbp, meta_fbc, meta_ip, meta_ua)
  values (ref, v_email, keys, cents, 'COP', case when pub like 'pub\_prod\_%' then 'production' else 'sandbox' end,
          nullif(v_name, ''), nullif(v_idt, ''), nullif(v_idn, ''), v_consent, v_fbp, v_fbc, v_ip, v_ua);
  return jsonb_build_object('reference', ref, 'amount_in_cents', cents, 'currency', 'COP', 'public_key', pub, 'signature', sig);
end $$;
revoke all on function create_order(text, text[], text, text, text, boolean, text, text) from public;
grant execute on function create_order(text, text[], text, text, text, boolean, text, text) to anon, authenticated, service_role;

-- ---------- control del envío (SOLO la función de borde con service_role) ----------
-- Reserva el pedido para enviarlo: un solo envío a la vez por pedido. Un «SENDING» de más de 15 minutos se reintenta
-- (Meta descarta el duplicado porque el event_id es la referencia del pedido).
create or replace function claim_meta_event(p_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  update orders
     set meta_capi_status = 'SENDING', meta_capi_attempts = meta_capi_attempts + 1, meta_capi_claimed_at = now()
   where reference = p_ref and status = 'APPROVED' and env = 'production' and meta_consent
     and (meta_capi_status is null
          or (meta_capi_status = 'ERROR' and meta_capi_attempts < 5)
          or (meta_capi_status = 'SENDING' and meta_capi_claimed_at < now() - interval '15 minutes'))
  returning * into o;
  if not found then return null; end if;
  return jsonb_build_object('reference', o.reference, 'email', o.email, 'slugs', o.slugs, 'amount_cents', o.amount_cents,
    'currency', o.currency, 'paid_at', o.paid_at, 'fbp', o.meta_fbp, 'fbc', o.meta_fbc, 'ip', o.meta_ip, 'ua', o.meta_ua,
    'attempts', o.meta_capi_attempts);
end $$;
revoke all on function claim_meta_event(text) from public, anon, authenticated;
grant execute on function claim_meta_event(text) to service_role;

-- Deja el resultado. Si Meta lo recibió (o se agotaron los 5 intentos), se borran la IP y el navegador del pedido.
create or replace function finish_meta_event(p_ref text, p_status text, p_error text)
returns void language sql security definer set search_path = public as $$
  update orders
     set meta_capi_status = p_status,
         meta_capi_error = left(p_error, 500),
         meta_capi_at = case when p_status = 'SENT' then now() else meta_capi_at end,
         meta_ip = case when p_status = 'SENT' or meta_capi_attempts >= 5 then null else meta_ip end,
         meta_ua = case when p_status = 'SENT' or meta_capi_attempts >= 5 then null else meta_ua end
   where reference = p_ref and p_status in ('SENT', 'ERROR');
$$;
revoke all on function finish_meta_event(text, text, text) from public, anon, authenticated;
grant execute on function finish_meta_event(text, text, text) to service_role;

-- Pedidos con consentimiento que faltan por enviar (los más antiguos primero).
create or replace function meta_events_pending(p_limit int default 10)
returns table (reference text)
language sql stable security definer set search_path = public as $$
  select reference from orders
   where status = 'APPROVED' and env = 'production' and meta_consent
     and (meta_capi_status is null
          or (meta_capi_status = 'ERROR' and meta_capi_attempts < 5)
          or (meta_capi_status = 'SENDING' and meta_capi_claimed_at < now() - interval '15 minutes'))
   order by paid_at limit greatest(p_limit, 1);
$$;
revoke all on function meta_events_pending(int) from public, anon, authenticated;
grant execute on function meta_events_pending(int) to service_role;

-- ---------- chequeo cada 10 minutos: envía lo que falte (solo si está activo y hay algo pendiente) ----------
select cron.schedule('tc-meta-capi', '*/10 * * * *', $job$
  select net.http_post(url := 'https://kpseadjekdezqwjjflfg.supabase.co/functions/v1/meta-capi', body := '{}'::jsonb)
  where coalesce(public.tc_setting('meta_capi_enabled') = 'on', false) and exists (
    select 1 from public.orders where status = 'APPROVED' and env = 'production' and meta_consent
      and (meta_capi_status is null or (meta_capi_status = 'ERROR' and meta_capi_attempts < 5)
           or (meta_capi_status = 'SENDING' and meta_capi_claimed_at < now() - interval '15 minutes')))
$job$);
