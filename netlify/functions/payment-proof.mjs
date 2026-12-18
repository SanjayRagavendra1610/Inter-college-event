import { google } from "googleapis";
import { connectLambda, getStore } from "@netlify/blobs";
import { checkRateLimit } from "./_shared/admin-auth.mjs";
import { EVENT_REGISTRATION_SHEET_TITLE } from "./_shared/event-registration-schema.mjs";
import { PROOF_STORE, PROOF_TOKEN, proofDigest, proofKey } from "./_shared/event-proof.mjs";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
};
function message(statusCode, body) {
  return { statusCode, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" }, body };
}

export async function handler(event) {
  if (event.httpMethod !== "POST") return message(405, "Open the proof link in the registration sheet.");
  const missing = message(404, "This payment proof is unavailable. Check the link in the registration sheet.");
  const body = event.body || "";
  if (body.length > 160) return missing;
  const token = new URLSearchParams(event.isBase64Encoded ? Buffer.from(body, "base64").toString() : body).get("token");
  if (!token || !PROOF_TOKEN.test(token)) return missing;
  if (!checkRateLimit(event, "payment-proof", 45, 60000).allowed) return message(429, "Please try again in a minute.");

  try {
    const auth = new google.auth.GoogleAuth({
      credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON),
      scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    });
    const sheets = google.sheets({ version: "v4", auth });
    const { data } = await sheets.spreadsheets.values.get({
      spreadsheetId: process.env.GOOGLE_EVENT_SHEET_ID || process.env.GOOGLE_SHEET_ID,
      range: "'" + EVENT_REGISTRATION_SHEET_TITLE + "'!R2:S",
    });
    // Only a reference already paired with this capability in the Sheet can be read.
    const digest = proofDigest(token);
    const match = data.values?.find(row => row[1] === digest);
    const key = proofKey(match?.[0]);
    if (!key) return missing;
    connectLambda(event);
    const file = await getStore(PROOF_STORE).get(key, { type: "arrayBuffer" });
    if (!file?.byteLength) return missing;
    const ext = key.split(".").pop();
    const type = { pdf: "application/pdf", jpg: "image/jpeg", png: "image/png" }[ext];
    return {
      statusCode: 200,
      headers: {
        ...headers,
        "Content-Type": type,
        "Content-Disposition": 'inline; filename="' + key + '"',
      },
      isBase64Encoded: true,
      body: Buffer.from(file).toString("base64"),
    };
  } catch {
    console.error("Payment proof could not be retrieved");
    return message(503, "The proof service is temporarily unavailable. Reopen the sheet link to retry.");
  }
}
