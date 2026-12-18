import assert from "node:assert/strict";
import { test } from "node:test";
import { registrationCells, ensureEventRegistrationSheet, EVENT_REGISTRATION_HEADERS, EVENT_REGISTRATION_SHEET_TITLE } from "../netlify/functions/_shared/event-registration-schema.mjs";
import { BLOB_PREFIX, proofDigest, proofKey, PROOF_TOKEN } from "../netlify/functions/_shared/event-proof.mjs";

const site = "https://nexus.example";
const id = "test_record_012345";
const row = ["2026-12-18T05:28:00.000Z", id, "=Test", "II", "CS", "0012345678", "test@example.invalid", "Demo", "District",
  JSON.stringify([{id: "mehendi", label: "Mehendi"}]),
  JSON.stringify({ mehendi: [{fullName: "=Test", role: "Artist", yearClass: "II", department: "CS"}, {fullName: "B", role: "Model"}] }),
  "2", "400", BLOB_PREFIX + "Nexus-2027-" + id + ".jpg", "Pending verification",
];
const read = cell => cell.userEnteredValue.stringValue ?? cell.userEnteredValue.numberValue;

test("formats event, roster, phone, fee and IST time without losing quota data", () => {
  const cells = registrationCells(row, site);
  const v = cells.map(read);
  assert.equal(v.length, EVENT_REGISTRATION_HEADERS.length);
  assert.equal(v[9], "Mehendi");
  assert.match(v[10], /Artist.*II, CS\n2\. B \(Model\)/);
  assert.equal(v[2], "=Test");
  assert.equal(v[5], "0012345678");
  assert.deepEqual(v.slice(11, 15), [2, 400, "Open image", "Pending verification"]);
  assert.deepEqual(v.slice(15, 18), [row[9], row[10], row[13]]);
  assert.equal(Math.round((v[0] - Math.floor(v[0])) * 1440), 10 * 60 + 58);
  assert.equal(cells[2].userEnteredFormat.textFormat.bold, false);
  assert.equal(cells[2].userEnteredFormat.backgroundColor.green, 1);
});

test("each link has an independent token and can only target a proof in this registration", () => {
  const cells = registrationCells(row, site);
  const url = new URL(cells[13].userEnteredFormat.textFormat.link.uri);
  assert.equal(url.origin, site);
  assert.equal(url.search, "");
  assert.match(url.hash.slice(1), PROOF_TOKEN);
  assert.equal(proofDigest(url.hash.slice(1)), read(cells[18]));
  assert.notEqual(read(cells[18]), read(registrationCells(row, site)[18]));
  assert.equal(proofKey(BLOB_PREFIX + "../bad.jpg"), null);
  assert.throws(() => registrationCells(row.with(1, "test_different_id"), site));
});

test("individual language, PDF, shared Drive and missing files", () => {
  const solo = row.with(9, '[{"id":"speech","label":"Speech","language":"Tamil"}]').with(10, "{}");
  const cells = registrationCells(solo.with(13, row[13].replace(".jpg", ".pdf")), site);
  assert.equal(read(cells[9]), "Speech (Tamil)");
  assert.equal(read(cells[10]), "Individual");
  assert.equal(read(cells[13]), "Open PDF");
  const drive = "https://drive.google.com/file/d/abc_def/view";
  assert.equal(registrationCells(row.with(13, drive), site)[13].userEnteredFormat.textFormat.link.uri, drive);
  assert.equal(registrationCells(row.with(13, "Uploaded (unavailable)"), site)[13].userEnteredFormat.textFormat.link, undefined);
});

test("old header upgrade is atomic, preserves status, accepts tab ID zero and is idempotent", async () => {
  const tab = { title: EVENT_REGISTRATION_SHEET_TITLE, sheetId: 0, gridProperties: {columnCount: 26} };
  const legacy = ["Timestamp", ...EVENT_REGISTRATION_HEADERS.slice(1,9), "Selected Events (JSON)", "Team Rosters (JSON)",
    "Participants Charged", "Amount Due (INR)", "Payment Proof Drive URL", "Payment Verification Status"];
  let snapshot = [legacy, row];
  const writes = [];
  const service = { spreadsheets: { values: { get: async () => ({ data: { values: snapshot } }) },
    batchUpdate: async ({requestBody}) => writes.push(requestBody.requests) } };
  await ensureEventRegistrationSheet(service, "demo", [tab], site);
  assert.equal(writes.length, 1);
  const updates = writes[0].map(r => r.updateCells).filter(Boolean);
  assert.deepEqual(updates[0].rows[0].values.map(read), EVENT_REGISTRATION_HEADERS);
  assert.equal(updates.find(r => r.start.columnIndex === 14).fields, "userEnteredFormat");
  assert.ok(writes[0].some(r => r.updateDimensionProperties?.properties.hiddenByUser));
  snapshot = [EVENT_REGISTRATION_HEADERS];
  await ensureEventRegistrationSheet(service, "demo", [tab], site);
  snapshot = [legacy, [...row, "custom value"]];
  await assert.rejects(ensureEventRegistrationSheet(service, "demo", [tab], site));
  assert.equal(writes.length, 1);
});
