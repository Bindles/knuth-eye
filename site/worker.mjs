export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/blog') {
      url.pathname = '/blog/';
      return Response.redirect(url.toString(), 308);
    }

    const response = await env.ASSETS.fetch(request);
    if (response.status !== 404) return harden(response);

    const notFound = await env.ASSETS.fetch(new URL('/404.html', request.url));
    if (notFound.status === 404) return harden(response);

    const headers = new Headers(notFound.headers);
    headers.set('content-type', 'text/html; charset=utf-8');
    return harden(new Response(notFound.body, { status: 404, headers }));
  },
};

function harden(response) {
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'SAMEORIGIN');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  headers.set(
    'content-security-policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'self'",
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
