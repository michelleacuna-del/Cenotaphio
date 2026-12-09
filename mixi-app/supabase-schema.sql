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

create or replace function public.get_public_altar_messages(p_owner_id uuid, p_altar_id text)
returns table (
  id uuid,
  texto text,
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

create or replace function public.add_public_altar_message(
  p_owner_id uuid,
  p_altar_id text,
  p_text text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión para dejar un mensaje.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_text, ''))) not between 1 and 2000 then
    raise exception 'El mensaje debe tener entre 1 y 2000 caracteres.' using errcode = '22023';
  end if;
  if not public.is_public_altar(p_owner_id, p_altar_id) then
    raise exception 'El altar no está disponible para recibir mensajes.' using errcode = '42501';
  end if;

  insert into public.altar_messages (altar_owner_id, altar_id, author_id, message)
  values (p_owner_id, p_altar_id, auth.uid(), btrim(p_text));
end;
$$;

revoke all on function public.add_public_altar_message(uuid, text, text) from public, anon, authenticated;
grant execute on function public.add_public_altar_message(uuid, text, text) to authenticated;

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
