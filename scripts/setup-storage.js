import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const baseUrl = () => {
  const value = process.env.SUPABASE_URL;
  if (!value) throw new Error('SUPABASE_URL is required for image storage.');
  return value.replace(/\/+$/, '');
};
const bucketName = () => process.env.SUPABASE_STORAGE_BUCKET || 'e-dorji-media';
const secretKey = () => {
  const value = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!value) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for image storage.');
  return value;
};
const serviceRoleJwt = () => {
  const value = process.env.SUPABASE_SERVICE_ROLE_JWT;
  if (!value || value.split('.').length !== 3) {
    throw new Error('Set SUPABASE_SERVICE_ROLE_JWT to the legacy service-role JWT for Storage authorization.');
  }
  return value;
};
const checkStorage = async () => {
  const response = await fetch(`${baseUrl()}/storage/v1/bucket/${encodeURIComponent(bucketName())}`, {
    headers: { apikey: secretKey(), authorization: `Bearer ${serviceRoleJwt()}` },
  });
  if (!response.ok) throw new Error(`Supabase Storage bucket '${bucketName()}' is unavailable (${response.status}).`);
};

if (process.argv.includes('--check')) {
  await checkStorage();
  console.log(`Supabase Storage bucket '${bucketName()}' is reachable.`);
  process.exit(0);
}

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.SUPABASE_SERVICE_ROLE_JWT) {
  throw new Error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_SERVICE_ROLE_JWT in the local environment before creating the private bucket.');
}

const url = process.env.SUPABASE_URL.replace(/\/+$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const name = process.env.SUPABASE_STORAGE_BUCKET || 'e-dorji-media';
const response = await fetch(`${url}/storage/v1/bucket`, {
  method: 'POST',
  headers: { apikey: key, authorization: `Bearer ${serviceRoleJwt()}`, 'content-type': 'application/json' },
  body: JSON.stringify({ name, public: false, file_size_limit: 3145728, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'] }),
});
if (!response.ok && response.status !== 409) {
  const responseBody = await response.text();
  let safeResponseBody = responseBody;
  const sensitiveEnvName = /(?:SECRET|PASSWORD|TOKEN|SERVICE_ROLE|PRIVATE_KEY|CREDENTIAL|API_KEY|DATABASE_URL|CONNECTION_STRING)/i;
  for (const [envName, value] of Object.entries(process.env)) {
    if (!value || !sensitiveEnvName.test(envName)) continue;
    safeResponseBody = safeResponseBody.split(value).join('[REDACTED]');
    if (/(?:DATABASE_URL|CONNECTION_STRING)/i.test(envName)) {
      try {
        const parsed = new URL(value);
        if (parsed.password) safeResponseBody = safeResponseBody.split(decodeURIComponent(parsed.password)).join('[REDACTED]');
      } catch {}
    }
  }
  safeResponseBody = safeResponseBody
    .replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)?\b/g, '[REDACTED JWT]')
    .replace(/("[^"\\]*(?:secret|password|token|api[_-]?key|service[_-]?role|credential)[^"\\]*"\s*:\s*)"(?:\\.|[^"\\])*"/gi, '$1"[REDACTED]"');
  throw new Error(`Supabase bucket creation failed (${response.status}). Response body: ${safeResponseBody || '(empty response body)'}`);
}
await checkStorage();
console.log(`Private Supabase Storage bucket '${name}' is ready.`);
