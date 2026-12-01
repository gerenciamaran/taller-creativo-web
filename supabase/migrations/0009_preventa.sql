-- Preventa de cursos.
--   · courses.presale_percent: porcentaje de descuento de la preventa (0 = el curso no está en preventa).
--     El precio que se cobra sigue siendo price_cop / price_usd (ya con el descuento aplicado) y list_price_* es el precio
--     que tendrá al lanzarse, que se muestra tachado. Mientras sea mayor que 0, el curso se vende como «preventa»:
--     las compradoras quedan inscritas pero el contenido se abre cuando se pone presale_percent en 0 (lanzamiento).
--   · set_course_presale(): lo usa /admin para activar o cerrar la preventa de un curso.
--   · order_status() devuelve también cuáles de los cursos del pedido son de preventa (para la página /gracias).

alter table courses add column if not exists presale_percent numeric(5, 2) not null default 0
  check (presale_percent >= 0 and presale_percent <= 90);

create or replace function set_course_presale(p_slug text, p_percent numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_academy_admin() then
    raise exception 'Solo un administrador puede cambiar la preventa.';
  end if;
  if p_percent is null or p_percent < 0 or p_percent > 90 then
    raise exception 'El descuento de preventa debe estar entre 0 y 90.';
  end if;
  update courses set presale_percent = p_percent, updated_at = now() where slug = p_slug;
  if not found then raise exception 'No existe ese curso.'; end if;
end $$;
revoke all on function set_course_presale(text, numeric) from public, anon;
grant execute on function set_course_presale(text, numeric) to authenticated;

create or replace function order_status(p_ref text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o orders; masked text;
begin
  select * into o from orders where reference = p_ref;
  if not found then return jsonb_build_object('status', 'NOT_FOUND'); end if;
  masked := regexp_replace(o.email, '^(.).*(@.*)$', '\1***\2');
  return jsonb_build_object('status', o.status, 'email', masked,
    'titles', (select coalesce(jsonb_agg(title order by title), '[]'::jsonb) from courses where slug = any(o.slugs)),
    'presale_titles', (select coalesce(jsonb_agg(title order by title), '[]'::jsonb) from courses where slug = any(o.slugs) and presale_percent > 0));
end $$;
revoke all on function order_status(text) from public;
grant execute on function order_status(text) to anon, authenticated, service_role;

-- Mientras un curso está en preventa, nadie accede a su PDF ni a sus videos (has_course() gobierna el bucket «guides»,
-- el bucket «videos» y la tabla lesson_videos). La inscripción queda registrada y el acceso se abre solo al lanzar
-- (presale_percent = 0), sin tener que volver a dar acceso a cada comprador.
create or replace function has_course(p_slug text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from enrollments e join courses c on c.slug = e.course_slug
    where e.email = jwt_email() and e.course_slug = p_slug and c.presale_percent = 0
  );
$$;
