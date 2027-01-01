// Errors are thrown with the server's code (shown as err_<code>) and its extra fields in `data`.
let onSignedOut = () => {};
export const setSignedOutHandler = fn => { onSignedOut = fn; };

async function request(method, url, body, signal) {
  let res;
  try {
    res = await fetch('/api' + url, { method, signal, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'X-Requested-With': 'pmp', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
  } catch {
    throw Object.assign(new Error('network'), { code: 'network', status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/')) onSignedOut();
    throw Object.assign(new Error(data.error), { code: data.error ?? 'http_' + res.status, status: res.status, data });
  }
  return data;
}
export const api = {
  get: (url, signal) => request('GET', url, undefined, signal),
  post: (url, body = {}) => request('POST', url, body),
  put: (url, body) => request('PUT', url, body),
  patch: (url, body) => request('PATCH', url, body),
  del: url => request('DELETE', url),
};
export const qs = o => '?' + new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false).map(([k, v]) => [k, v === true ? '1' : v]));
