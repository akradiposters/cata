import { supabase } from './config.js';

export const configured = Boolean(supabase.url && supabase.publishableKey);

export async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  const encoded = body && !(body instanceof FormData) && !(body instanceof Blob);
  const response = await fetch(supabase.url.replace(/\/$/, '') + path, {
    method, headers: {
      apikey: supabase.publishableKey,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(encoded ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    ...(body ? { body: encoded ? JSON.stringify(body) : body } : {}),
    signal: AbortSignal.timeout(body instanceof FormData ? 90000 : 15000)
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message ?? data?.error ?? 'unavailable');
  return data;
}

export const rpc = (name, body, token) => api('/rest/v1/rpc/' + name, { method: 'POST', body, token });
export const action = (name, body, token) => api('/functions/v1/storefront?action=' + name, { method: 'POST', body, token });
