import { createHash, randomBytes } from "node:crypto";

export const PROOF_STORE = "nexus-payment-proofs";
export const BLOB_PREFIX = "Netlify Blobs: " + PROOF_STORE + "/";
export const PROOF_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const blobKey = /^Nexus-2027-[a-zA-Z0-9_-]{12,150}\.(?:jpg|png|pdf)$/;

export function proofDigest(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function proofKey(reference) {
  if (!reference?.startsWith(BLOB_PREFIX)) return null;
  const key = reference.slice(BLOB_PREFIX.length);
  return blobKey.test(key) ? key : null;
}

export function makeProofLink(reference, recordId, siteUrl) {
  if (/^https:\/\/drive\.google\.com\/file\/d\/[a-zA-Z0-9_-]+(?:\/|$)/.test(reference)) {
    return { label: "Open proof", url: reference, digest: "" };
  }
  const key = proofKey(reference);
  if (!key) return { label: "Proof unavailable", digest: "" };
  if (!key.startsWith("Nexus-2027-" + recordId + ".")) throw Error("Proof belongs to a different registration.");
  const site = new URL(siteUrl);
  if (site.protocol !== "https:" && site.hostname !== "localhost") throw Error("Invalid proof site.");
  const token = randomBytes(32).toString("base64url");
  return {
    label: key.endsWith(".pdf") ? "Open PDF" : "Open image",
    url: site.origin + "/payment-proof.html#" + token,
    digest: proofDigest(token),
  };
}
