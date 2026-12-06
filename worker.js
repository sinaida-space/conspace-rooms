// Cloudflare Worker: Markdown for agents + clean root/tech HTML serving.
// A request that asks for text/markdown gets the page's Markdown twin instead
// of the HTML; browsers keep getting HTML with the _headers security policy.

const TWINS = {
  '/': '/index.md',
  '/index.html': '/index.md',
  '/tech': '/tech.md',
  '/tech.html': '/tech.md',
};

const HTML_TARGETS = {
  '/': '/index.html',
  '/tech': '/tech.html',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const accept = request.headers.get('accept') || '';

    if (accept.includes('text/markdown')) {
      const twin = TWINS[url.pathname];
      if (twin) {
        const res = await env.ASSETS.fetch(new Request(new URL(twin, url.origin), request));
        if (res.ok) {
          const body = await res.text();
          const headers = new Headers(res.headers);
          headers.set('content-type', 'text/markdown; charset=utf-8');
          headers.set('vary', 'Accept');
          headers.set('x-markdown-tokens', String(Math.round(body.split(/\s+/).length * 1.35)));
          headers.set('link', '<https://sinaida.eu/>; rel="author", <https://uvaliss.ru/>; rel="author"');
          return new Response(body, { status: res.status, headers });
        }
      }
    }

    const htmlTarget = HTML_TARGETS[url.pathname];
    if (htmlTarget) {
      return env.ASSETS.fetch(new Request(new URL(htmlTarget, url.origin), request));
    }

    return env.ASSETS.fetch(request);
  },
};

// Je suis le spectre d'une rose que tu portais hier au bal.
