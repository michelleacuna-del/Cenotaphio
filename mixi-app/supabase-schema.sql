create table if not exists public.user_backups (
  user_id uuid primary key references auth.users (id) on delete cascade,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now()
);

create table if not exists public.altar_messages (
  id uuid primary key default gen_random_uuid(),
  altar_owner_id uuid not null references auth.users (id) on delete cascade,
  altar_id text not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  message text not null check (char_length(btrim(message)) between 1 and 2000),
  created_at timestamptz not null default now()
);

-- Firma opcional de quien escribe. Sin firma, la página muestra «Anónimo».
alter table public.altar_messages
  add column if not exists author_name text
  check (author_name is null or char_length(author_name) between 1 and 60);

create index if not exists altar_messages_altar_created_at_idx
  on public.altar_messages (altar_owner_id, altar_id, created_at);

alter table public.altar_messages enable row level security;
revoke all on table public.altar_messages from anon, authenticated;

alter table public.user_backups enable row level security;

revoke all on table public.user_backups from anon, authenticated;
grant select, insert, update on table public.user_backups to authenticated;

drop policy if exists "Users can read their own backup" on public.user_backups;
create policy "Users can read their own backup"
  on public.user_backups for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own backup" on public.user_backups;
create policy "Users can create their own backup"
  on public.user_backups for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own backup" on public.user_backups;
create policy "Users can update their own backup"
  on public.user_backups for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop function if exists public.get_public_memories();
drop function if exists public.get_public_altars();

create function public.get_public_altars()
returns table (
  id text,
  owner_id uuid,
  nombre text,
  x numeric,
  y numeric
)
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select
    profile ->> 'id',
    backup.user_id,
    profile ->> 'nombre',
    (profile -> 'puntoCielo' ->> 'x')::numeric,
    (profile -> 'puntoCielo' ->> 'y')::numeric
  from public.user_backups as backup
  cross join lateral jsonb_array_elements(
    case
      when jsonb_typeof(backup.payload -> 'perfiles') = 'array'
        then backup.payload -> 'perfiles'
      else '[]'::jsonb
    end
  ) as profiles(profile)
  where profile -> 'privado' is distinct from 'true'::jsonb
    and jsonb_typeof(profile) = 'object'
    and jsonb_typeof(profile -> 'id') = 'string'
    and jsonb_typeof(profile -> 'nombre') = 'string'
    and jsonb_typeof(profile -> 'puntoCielo') = 'object'
    and jsonb_typeof(profile -> 'puntoCielo' -> 'x') = 'number'
    and jsonb_typeof(profile -> 'puntoCielo' -> 'y') = 'number'
    and case
      when jsonb_typeof(profile -> 'puntoCielo' -> 'x') = 'number'
        then (profile -> 'puntoCielo' ->> 'x')::numeric between 0 and 100
      else false
    end
    and case
      when jsonb_typeof(profile -> 'puntoCielo' -> 'y') = 'number'
        then (profile -> 'puntoCielo' ->> 'y')::numeric between 0 and 100
      else false
    end;
$$;

revoke all on function public.get_public_altars() from public, anon, authenticated;
grant execute on function public.get_public_altars() to anon, authenticated;

create or replace function public.is_public_altar(p_owner_id uuid, p_altar_id text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (
    select 1
    from public.user_backups as backup
    cross join lateral jsonb_array_elements(
      case
        when jsonb_typeof(backup.payload -> 'perfiles') = 'array'
          then backup.payload -> 'perfiles'
        else '[]'::jsonb
      end
    ) as profiles(profile)
    where backup.user_id = p_owner_id
      and profile ->> 'id' = p_altar_id
      and profile -> 'privado' is distinct from 'true'::jsonb
      and jsonb_typeof(profile) = 'object'
      and jsonb_typeof(profile -> 'id') = 'string'
      and jsonb_typeof(profile -> 'puntoCielo') = 'object'
      and jsonb_typeof(profile -> 'puntoCielo' -> 'x') = 'number'
      and jsonb_typeof(profile -> 'puntoCielo' -> 'y') = 'number'
      and case
        when jsonb_typeof(profile -> 'puntoCielo' -> 'x') = 'number'
          then (profile -> 'puntoCielo' ->> 'x')::numeric between 0 and 100
        else false
      end
      and case
        when jsonb_typeof(profile -> 'puntoCielo' -> 'y') = 'number'
          then (profile -> 'puntoCielo' ->> 'y')::numeric between 0 and 100
        else false
      end
  );
$$;

revoke all on function public.is_public_altar(uuid, text) from public, anon, authenticated;

-- Ficha de un altar ubicado en el cielo, para verla en Explorar con o sin cuenta.
-- Solo entrega los campos listados aquí: las conexiones y el resto del respaldo no salen
-- de esta función.
create or replace function public.get_public_altar(p_owner_id uuid, p_altar_id text)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'id', profile ->> 'id',
    'nombre', coalesce(profile ->> 'nombre', ''),
    'relacion', coalesce(profile ->> 'relacion', ''),
    'nacimiento', coalesce(profile ->> 'nacimiento', ''),
    'partida', coalesce(profile ->> 'partida', ''),
    'frase', coalesce(profile ->> 'frase', ''),
    'bio', coalesce(profile ->> 'bio', ''),
    'proceso_perdida', coalesce(profile ->> 'proceso_perdida', ''),
    'hue', case when jsonb_typeof(profile -> 'hue') = 'number' then profile -> 'hue' else '30'::jsonb end,
    'foto', coalesce(profile ->> 'foto', ''),
    'objetos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', objeto ->> 'id',
        'nombre', coalesce(objeto ->> 'nombre', ''),
        'fecha', coalesce(objeto ->> 'fecha', ''),
        'historia', case
          when textos.descripcion is null then coalesce(textos.historia, '')
          when textos.historia is null or textos.historia = textos.descripcion then textos.descripcion
          else textos.descripcion || E'\n\n' || textos.historia
        end,
        'foto', coalesce(objeto ->> 'foto', ''),
        'video', case
          when jsonb_typeof(objeto -> 'video' -> 'path') = 'string'
            then jsonb_build_object('path', objeto -> 'video' ->> 'path', 'type', objeto -> 'video' ->> 'type')
        end
      ) order by objetos.orden)
      from jsonb_array_elements(
        case
          when jsonb_typeof(profile -> 'objetos') = 'array'
            then profile -> 'objetos'
          else '[]'::jsonb
        end
      ) with ordinality as objetos(objeto, orden)
      cross join lateral (
        select
          coalesce(
            nullif(btrim(objeto ->> 'descripcion'), ''),
            nullif(btrim(objeto ->> 'description'), '')
          ) as descripcion,
          nullif(btrim(objeto ->> 'historia'), '') as historia
      ) as textos
      where jsonb_typeof(objeto) = 'object'
        and jsonb_typeof(objeto -> 'id') = 'string'
    ), '[]'::jsonb)
  )
  from public.user_backups as backup
  cross join lateral jsonb_array_elements(
    case
      when jsonb_typeof(backup.payload -> 'perfiles') = 'array'
        then backup.payload -> 'perfiles'
      else '[]'::jsonb
    end
  ) as profiles(profile)
  where backup.user_id = p_owner_id
    and jsonb_typeof(profile) = 'object'
    and profile ->> 'id' = p_altar_id
    and public.is_public_altar(p_owner_id, p_altar_id)
  limit 1;
$$;

revoke all on function public.get_public_altar(uuid, text) from public, anon, authenticated;
grant execute on function public.get_public_altar(uuid, text) to anon, authenticated;

-- Los videos se guardan en «cuenta/altar/recuerdo/archivo». Esta función dice si un archivo
-- pertenece a un altar ubicado en el cielo, para que cualquier visitante pueda verlo.
create or replace function public.is_public_altar_video(p_name text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select case
    when split_part(p_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.is_public_altar(split_part(p_name, '/', 1)::uuid, split_part(p_name, '/', 2))
    else false
  end;
$$;

revoke all on function public.is_public_altar_video(text) from public, anon, authenticated;
grant execute on function public.is_public_altar_video(text) to anon, authenticated;

-- Se borra antes de crearla porque la columna «autor» cambia lo que devuelve.
drop function if exists public.get_public_altar_messages(uuid, text);

create or replace function public.get_public_altar_messages(p_owner_id uuid, p_altar_id text)
returns table (
  id uuid,
  texto text,
  autor text,
  fecha timestamptz,
  can_delete boolean
)
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select
    message.id,
    message.message,
    message.author_name,
    message.created_at,
    coalesce(message.author_id = auth.uid() or p_owner_id = auth.uid(), false)
  from public.altar_messages as message
  where message.altar_owner_id = p_owner_id
    and message.altar_id = p_altar_id
    and public.is_public_altar(p_owner_id, p_altar_id)
  order by message.created_at;
$$;

revoke all on function public.get_public_altar_messages(uuid, text) from public, anon, authenticated;
grant execute on function public.get_public_altar_messages(uuid, text) to anon, authenticated;

-- La versión anterior, sin firma, se borra para que no queden dos funciones con el mismo nombre.
drop function if exists public.add_public_altar_message(uuid, text, text);

create or replace function public.add_public_altar_message(
  p_owner_id uuid,
  p_altar_id text,
  p_text text,
  p_author_name text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_author_name text := nullif(btrim(coalesce(p_author_name, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión para dejar un mensaje.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_text, ''))) not between 1 and 2000 then
    raise exception 'El mensaje debe tener entre 1 y 2000 caracteres.' using errcode = '22023';
  end if;
  if char_length(v_author_name) > 60 then
    raise exception 'El nombre debe tener como máximo 60 caracteres.' using errcode = '22023';
  end if;
  if not public.is_public_altar(p_owner_id, p_altar_id) then
    raise exception 'El altar no está disponible para recibir mensajes.' using errcode = '42501';
  end if;

  insert into public.altar_messages (altar_owner_id, altar_id, author_id, author_name, message)
  values (p_owner_id, p_altar_id, auth.uid(), v_author_name, btrim(p_text));
end;
$$;

revoke all on function public.add_public_altar_message(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.add_public_altar_message(uuid, text, text, text) to authenticated;

create or replace function public.delete_public_altar_message(
  p_owner_id uuid,
  p_altar_id text,
  p_message_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión para eliminar un mensaje.' using errcode = '42501';
  end if;

  delete from public.altar_messages as message
  where message.id = p_message_id
    and message.altar_owner_id = p_owner_id
    and message.altar_id = p_altar_id
    and (message.author_id = auth.uid() or p_owner_id = auth.uid());

  if not found then
    raise exception 'No tienes permiso para eliminar este mensaje.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.delete_public_altar_message(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.delete_public_altar_message(uuid, text, uuid) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'memory-videos',
  'memory-videos',
  false,
  52428800,
  array['video/mp4', 'video/webm', 'video/quicktime']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can read their own memory videos" on storage.objects;
create policy "Users can read their own memory videos"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'memory-videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Anyone can read videos of public altars" on storage.objects;
create policy "Anyone can read videos of public altars"
  on storage.objects for select
  to anon, authenticated
  using (
    bucket_id = 'memory-videos'
    and public.is_public_altar_video(name)
  );

drop policy if exists "Users can upload their own memory videos" on storage.objects;
create policy "Users can upload their own memory videos"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'memory-videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can update their own memory videos" on storage.objects;
create policy "Users can update their own memory videos"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'memory-videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'memory-videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can delete their own memory videos" on storage.objects;
create policy "Users can delete their own memory videos"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'memory-videos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
