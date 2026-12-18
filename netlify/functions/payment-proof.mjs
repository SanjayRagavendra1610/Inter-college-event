import { google } from "googleapis";
import { connectLambda, getStore } from "@netlify/blobs";
import { checkRateLimit } from "./_shared/admin-auth.mjs";
import { registrationTabs, quoteTab } from "./_shared/event-tabs.mjs";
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
    const spreadsheetId = process.env.GOOGLE_EVENT_SHEET_ID || process.env.GOOGLE_SHEET_ID;
    const meta = await sheets.spreadsheets.get({spreadsheetId,fields:"sheets.properties(sheetId,title)"});
    const tabs=registrationTabs(meta.data.sheets.map(s=>s.properties));
    if(!tabs.length)return missing;
    const {data}=await sheets.spreadsheets.values.batchGet({spreadsheetId,ranges:tabs.map(s=>quoteTab(s.title)+"!R2:S")});
    const digest=proofDigest(token);
    const match=(data.valueRanges||[]).flatMap(r=>r.values||[]).find(row=>row[1]===digest);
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
