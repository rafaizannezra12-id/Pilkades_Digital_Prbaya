insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'pilkades-media',
  'pilkades-media',
  false,
  15728640,
  array[
    'image/jpeg','image/png','image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
