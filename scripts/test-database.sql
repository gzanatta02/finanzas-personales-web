begin;
insert into auth.users (id,email,email_confirmed_at) values
  ('10000000-0000-4000-8000-000000000001','uno@example.test',now()),
  ('10000000-0000-4000-8000-000000000002','dos@example.test',now()),
  ('10000000-0000-4000-8000-000000000003','admin@example.test',now());
insert into finance_private.administrators values ('10000000-0000-4000-8000-000000000003');

do $$
declare
  actor_a uuid := '10000000-0000-4000-8000-000000000001';
  actor_b uuid := '10000000-0000-4000-8000-000000000002';
  actor_admin uuid := '10000000-0000-4000-8000-000000000003';
  personal_a uuid;
  shared uuid;
  invitation uuid;
  snapshot jsonb := '{"accounts":[],"plans":[],"posted":{},"goals":[]}';
  portal jsonb;
  revision integer;
begin
  if has_function_privilege('anon','public.finance_portal()','EXECUTE') or
     has_schema_privilege('authenticated','finance_private','USAGE') then
    raise exception 'Se expuso una función privada o la base cruda';
  end if;
  perform set_config('request.jwt.claim.sub',actor_a::text,true);
  portal := public.finance_portal();
  personal_a := (portal->'spaces'->0->>'id')::uuid;
  if jsonb_array_length(portal->'spaces') <> 1 then raise exception 'Espacio personal no inicializado'; end if;
  shared := public.finance_create_space('Casa');
  perform public.finance_invite(shared,'DOS@example.test');
  perform public.finance_invite(shared,'dos@example.test');
  revision := public.finance_save(personal_a,0,snapshot);
  if revision <> 1 then raise exception 'No se actualizó la revisión'; end if;
  begin
    perform public.finance_save(personal_a,0,snapshot);
    raise exception 'Una edición desactualizada reemplazó datos';
  exception when serialization_failure then null;
  end;

  perform set_config('request.jwt.claim.sub',actor_b::text,true);
  portal := public.finance_portal();
  if jsonb_array_length(portal->'spaces') <> 1 or jsonb_array_length(portal->'invites') <> 1 then
    raise exception 'El invitado recibió un espacio antes de aceptar o invitaciones duplicadas';
  end if;
  invitation := (portal->'invites'->0->>'id')::uuid;
  if public.finance_answer_invite(invitation,true) is distinct from shared then
    raise exception 'No se aceptó la invitación';
  end if;
  portal := public.finance_portal();
  if jsonb_array_length(portal->'spaces') <> 2 or portal->'spaces' @>
      jsonb_build_array(jsonb_build_object('id',personal_a)) then
    raise exception 'El integrante no recibió el espacio compartido o vio el personal ajeno';
  end if;
  begin
    perform public.finance_save(personal_a,1,snapshot);
    raise exception 'Un integrante pudo editar el espacio personal ajeno';
  exception when insufficient_privilege then null;
  end;
  perform public.finance_save(shared,0,snapshot);
  begin
    perform public.finance_admin_users(0);
    raise exception 'Un integrante pudo listar usuarios';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',actor_admin::text,true);
  if jsonb_array_length(public.finance_admin_users(0)) <> 3 then raise exception 'Panel incompleto'; end if;
  if jsonb_array_length(public.finance_portal()->'spaces') <> 1 then
    raise exception 'El administrador vio espacios ajenos';
  end if;
  perform public.finance_admin_suspend(actor_b,true);
  perform set_config('request.jwt.claim.sub',actor_b::text,true);
  begin
    perform public.finance_save(shared,1,snapshot);
    raise exception 'Una sesión suspendida conservó permiso de escritura';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',actor_admin::text,true);
  perform public.finance_admin_suspend(actor_b,false);
  perform set_config('request.jwt.claim.sub',actor_a::text,true);
  perform public.finance_revoke(shared,actor_b,false);
  perform set_config('request.jwt.claim.sub',actor_b::text,true);
  if jsonb_array_length(public.finance_portal()->'spaces') <> 1 then
    raise exception 'El integrante removido conservó acceso';
  end if;
end;
$$;
rollback;
