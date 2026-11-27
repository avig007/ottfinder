// Public, non-secret settings the browser needs (Google sign-in client ID).
export default function handler(req, res) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.end(JSON.stringify({
    googleClientId: (process.env.GOOGLE_CLIENT_ID || "").trim(),
    syncReady: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
  }));
}
