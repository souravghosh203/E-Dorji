const baseUrl = () => {
  const value = process.env.SUPABASE_URL;
  if (!value) throw new Error('SUPABASE_URL is required for image storage.');
  return value.replace(/\/+$/, '');
};
const secret = () => {
  const value = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!value) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for image storage.');
  return value;
};
const bucket = () => process.env.SUPABASE_STORAGE_BUCKET || 'e-dorji-media';
const headers = (extra = {}) => ({ apikey: secret(), authorization: `Bearer ${secret()}`, ...extra });
const safePath = path => path.split('/').map(encodeURIComponent).join('/');

export async function uploadImage(path, contentType, bytes) {
  const response = await fetch(`${baseUrl()}/storage/v1/object/${encodeURIComponent(bucket())}/${safePath(path)}`, {
    method: 'POST', headers: headers({ 'content-type': contentType, 'x-upsert': 'true' }), body: bytes,
  });
  if (!response.ok) throw new Error(`Supabase image upload failed (${response.status}).`);
  return path;
}

export async function readImage(path) {
  const response = await fetch(`${baseUrl()}/storage/v1/object/${encodeURIComponent(bucket())}/${safePath(path)}`, { headers: headers() });
  if (!response.ok) {
    if (response.status === 404) return null;
    throw new Error(`Supabase image read failed (${response.status}).`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function deleteImage(path) {
  if (!path) return;
  const response = await fetch(`${baseUrl()}/storage/v1/object/${encodeURIComponent(bucket())}`, {
    method: 'DELETE', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify({ prefixes: [path] }),
  });
  if (!response.ok && response.status !== 404) throw new Error(`Supabase image deletion failed (${response.status}).`);
}

export async function checkStorage() {
  const response = await fetch(`${baseUrl()}/storage/v1/bucket/${encodeURIComponent(bucket())}`, { headers: headers() });
  if (!response.ok) throw new Error(`Supabase Storage bucket '${bucket()}' is unavailable (${response.status}).`);
}
