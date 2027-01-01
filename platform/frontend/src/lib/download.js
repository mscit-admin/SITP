// A file from the server, saved under the name it gives. Errors are thrown as in lib/api.js.
export async function download(path, fallback) {
  const res = await fetch('/api' + path, { credentials: 'same-origin' });
  if (!res.ok) { const data = await res.json().catch(() => ({})); throw Object.assign(new Error(data.error), { code: data.error ?? 'http_' + res.status, status: res.status, data }); }
  const url = URL.createObjectURL(await res.blob()), a = Object.assign(document.createElement('a'), { href: url, download: /filename="([^"]+)"/.exec(res.headers.get('content-disposition'))?.[1] ?? fallback });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
