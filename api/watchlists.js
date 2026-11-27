import { createHash } from "node:crypto";
import { get, put } from "@vercel/blob";

// GET  /api/watchlists  -> the signed-in user's saved watchlists (or null if none yet)
// PUT  /api/watchlists  -> save them. Body: { data: { lists: [...], updated } }
// The user is identified by their Google sign-in token, checked with Google on every call.
// Lists are stored privately in Vercel Blob, one file per user, named by a hash of their Google ID.

const MAX_BYTES = 300_000;

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BYTES) throw new Error("too_large"); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function googleUser(req) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!clientId || !token) return null;
  const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(token));
  if (!r.ok) return null;
  const p = await r.json();
  const issOk = p.iss === "accounts.google.com" || p.iss === "https://accounts.google.com";
  if (!issOk || p.aud !== clientId || Number(p.exp) * 1000 < Date.now()) return null;
  return { sub: p.sub, email: p.email };
}

// Keep only the fields the app uses, so nothing unexpected is stored.
function clean(d) {
  if (!d || !Array.isArray(d.lists)) return null;
  const lists = d.lists.slice(0, 50).map((l) => ({
    id: String(l.id || "").slice(0, 60),
    name: String(l.name || "Watchlist").slice(0, 40),
    created: Number(l.created) || Date.now(),
    items: (Array.isArray(l.items) ? l.items : []).slice(0, 1000).filter((it) => /^(movie|tv):\d+$/.test(String(it?.key || ""))),
  })).filter((l) => l.id);
  if (!lists.length) return null;
  return { lists, updated: Number(d.updated) || Date.now() };
}

const pathFor = (sub) => "watchlists/" + createHash("sha256").update("ottfinder:" + sub).digest("hex") + ".json";

export default async function handler(req, res) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return send(res, 503, { error: "Sync storage is not set up yet." });
  let user;
  try { user = await googleUser(req); } catch { user = null; }
  if (!user) return send(res, 401, { error: "Please sign in with Google again." });
  const path = pathFor(user.sub);

  try {
    if (req.method === "GET") {
      const r = await get(path, { access: "private", useCache: false });
      if (!r || r.statusCode !== 200) return send(res, 200, { data: null });
      const text = await new Response(r.stream).text();
      return send(res, 200, { data: JSON.parse(text) });
    }
    if (req.method === "PUT") {
      let body;
      try { body = await readBody(req); } catch { return send(res, 413, { error: "Watchlists are too large to sync." }); }
      const data = clean(body.data);
      if (!data) return send(res, 400, { error: "Nothing to save." });
      const json = JSON.stringify(data);
      if (json.length > MAX_BYTES) return send(res, 413, { error: "Watchlists are too large to sync." });
      await put(path, json, { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true });
      return send(res, 200, { ok: true, updated: data.updated });
    }
    return send(res, 405, { error: "Use GET or PUT" });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: "Could not sync your watchlists right now." });
  }
}
