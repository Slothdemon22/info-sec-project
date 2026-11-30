#!/usr/bin/env node
// Owner: account 4. Serves the built web app and forwards /api to the API, so the browser sees one
// origin (which is what the cookie and CSRF design expect). No dependencies.
import { createServer, request as httpRequest } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".map": "application/json",
};

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  // Mantine writes styles at run time, so styles may be inline; scripts may not.
  // challenges.cloudflare.com is Cloudflare Turnstile (the bot check on sign-in): its script and its frame, nothing else.
  "Content-Security-Policy": "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "transfer-encoding", "upgrade"]);

/** The file inside `root` that a URL path names, or null if it would leave `root`. Never reads outside it. */
export function safePath(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const full = resolve(join(root, normalize(decoded)));
  return full === resolve(root) || full.startsWith(resolve(root) + sep) ? full : null;
}

export function createFrontServer({ distDir, apiHost = "127.0.0.1", apiPort = 3000 }) {
  const root = resolve(distDir);
  return createServer(async (req, res) => {
    const url = req.url ?? "/";
    if (url === "/api" || url.startsWith("/api/") || url.startsWith("/api?")) {
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k)));
      const upstream = httpRequest({ host: apiHost, port: apiPort, method: req.method, path: url, headers }, (up) => {
        res.writeHead(up.statusCode ?? 502, Object.fromEntries(Object.entries(up.headers).filter(([k]) => !HOP.has(k))));
        up.pipe(res);
      });
      upstream.on("error", () => {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { code: "INTERNAL", message: "The API is not reachable." } }));
      });
      req.pipe(upstream);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD", ...HEADERS }).end();
      return;
    }
    const file = safePath(root, url);
    if (!file) {
      res.writeHead(400, HEADERS).end();
      return;
    }
    try {
      const info = await stat(file);
      const target = info.isDirectory() ? join(file, "index.html") : file;
      send(res, req, target, await readFile(target));
    } catch {
      // Not a file: a page of the app. Real missing assets (with an extension) are a 404.
      if (extname(file)) {
        res.writeHead(404, HEADERS).end();
        return;
      }
      try {
        send(res, req, join(root, "index.html"), await readFile(join(root, "index.html")));
      } catch {
        res.writeHead(503, HEADERS).end("The web app has not been built. Run: npm run build");
      }
    }
  });
}

function send(res, req, path, body) {
  const type = TYPES[extname(path)] ?? "application/octet-stream";
  const immutable = /\/assets\//.test(path) ? "public, max-age=31536000, immutable" : "no-cache";
  res.writeHead(200, { "Content-Type": type, "Content-Length": body.length, "Cache-Control": immutable, ...HEADERS });
  res.end(req.method === "HEAD" ? undefined : body);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.WEB_PORT ?? 5173);
  const host = process.env.WEB_HOST ?? "127.0.0.1";
  createFrontServer({ distDir: process.env.WEB_DIST ?? "packages/web/dist", apiPort: Number(process.env.PORT ?? 3000) }).listen(port, host, () => {
    console.log(`PolicyTwin web on http://${host}:${port}`);
  });
}
