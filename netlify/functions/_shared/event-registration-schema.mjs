import { makeProofLink } from "./event-proof.mjs";

export const EVENT_REGISTRATION_SHEET_TITLE = "Nexus Event Registrations";
const previousHeaders = [
  "Timestamp", "Registration ID", "Participant Full Name", "Year / Class", "Department",
  "WhatsApp Mobile", "Email", "College", "District", "Selected Events (JSON)",
  "Team Rosters (JSON)", "Participants Charged", "Amount Due (INR)",
  "Payment Proof Drive URL", "Payment Verification Status",
];

export const EVENT_REGISTRATION_HEADERS = [
  "Registered (IST)", ...previousHeaders.slice(1, 9), "Event", "Team members",
  "Participants", "Amount due", "Payment proof", "Payment status",
  "Event data", "Roster data", "Proof reference", "Proof access hash", "Payment Date", "UPI Transaction ID / UTR Number",
];

const widths = [179, 190, 220, 130, 154, 153, 222, 228, 132, 212, 490, 125, 124, 142, 172];

const headerMatches = (actual, expected) => expected.every((v, i) => actual[i] === v);
const color = (red, green, blue) => ({ red: red / 255, green: green / 255, blue: blue / 255 });
const cellFields = "userEnteredValue,userEnteredFormat";

function cell(value, column, { header = false, url } = {}) {
  const numeric = typeof value === "number";
  const format = {
    backgroundColor: header ? color(220, 236, 254) : color(255, 255, 255),
    verticalAlignment: "MIDDLE",
    horizontalAlignment: header || url ? "CENTER" : numeric ? "RIGHT" : "LEFT",
    wrapStrategy: "WRAP",
    textFormat: {
      fontFamily: "Arial", fontSize: 10, bold: header,
      foregroundColor: url ? color(15, 85, 174) : header ? color(22, 58, 97) : color(30, 44, 62),
      ...(url ? { link: { uri: url }, underline: true } : {}),
    },
  };
  if (numeric) {
    format.numberFormat = column === 0 ? { type: "DATE_TIME", pattern: "dd mmm yyyy hh:mm:ss" }
      : { type: "NUMBER", pattern: column === 12 ? '"₹"#,##0' : '0' };
  }
  // User-supplied text must remain literal, including names starting with "=" and phone numbers starting with zero.
  return {
    userEnteredValue: numeric ? { numberValue: value } : { stringValue: String(value ?? "") },
    userEnteredFormat: format,
  };
}

function teamText(events, rosters) {
  const lines = [];
  for (const event of events) {
    const people = rosters[event.id];
    if (!people?.length) {
      lines.push("Individual");
      continue;
    }
    if (events.length > 1) lines.push(event.label);
    people.forEach((person, i) => {
      const details = [person.yearClass, person.department].filter(Boolean).join(", ");
      const role = person.role ? " (" + person.role + ")" : "";
      lines.push((i + 1) + ". " + person.fullName + role + (details ? " - " + details : ""));
    });
  }
  return lines.join("\n");
}

// Keep the original event, roster and storage reference in P:R for quota checks and file lookup.
export function registrationCells(row, siteUrl, payment = {}) {
  const events = JSON.parse(row[9]);
  const rosters = JSON.parse(row[10]);
  if (!events?.length || !events.every(event => event.label && event.id) || !rosters) {
    throw Error("Unexpected event or roster data.");
  }
  const proof = makeProofLink(row[13], row[1], siteUrl);
  const eventText = events.map(e => e.label + (e.language ? " (" + e.language + ")" : "")).join("\n");
  // A Sheets date serial represents local wall time. The form and Sheet use IST (UTC+05:30).
  const stamp = (Date.parse(row[0]) + 330 * 60000) / 86400000 + 25569;
  const participants = Number(row[11]), amount = Number(row[12]);
  if (![stamp, participants, amount].every(Number.isFinite) || !row[11] || !row[12]) {
    throw Error("Unexpected registration date or fee.");
  }
  const values = [
    stamp, ...row.slice(1, 9), eventText, teamText(events, rosters), participants, amount, proof.label,
    row[14], row[9], row[10], row[13], proof.digest, payment.paymentDate || "", payment.paymentUtr || "",
  ];
  if (values.length !== EVENT_REGISTRATION_HEADERS.length) throw Error("Wrong registration schema.");
  return values.map((value, i) => cell(value, i, { url: i === 13 ? proof.url : undefined }));
}

export function layoutRequests(sheet, count) {
  const { sheetId, gridProperties } = sheet;
  const requests = [];
  const columns = EVENT_REGISTRATION_HEADERS.length;
  if (gridProperties.columnCount < columns) {
    requests.push({ appendDimension: { sheetId, dimension: "COLUMNS", length: columns - gridProperties.columnCount } });
  }
  const dimension = (dimension, startIndex, endIndex, properties) => ({
    updateDimensionProperties: {
      range: { sheetId, dimension, startIndex, endIndex }, properties, fields: Object.keys(properties).join(","),
    },
  });
  requests.push(
    { updateCells: {
      start: { sheetId, rowIndex: 0, columnIndex: 0 }, fields: cellFields,
      rows: [{ values: EVENT_REGISTRATION_HEADERS.map((v, i) => cell(v, i, { header: true })) }],
    } },
    { updateSheetProperties: {
      properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount",
    } },
    dimension("ROWS", 0, 1, { pixelSize: 36 }),
    ...widths.map((pixelSize, i) => dimension("COLUMNS", i, i + 1, { pixelSize })),
    dimension("COLUMNS", 15, 19, { hiddenByUser: true }),
    dimension("COLUMNS",19,20,{pixelSize:150}),
    dimension("COLUMNS",20,21,{pixelSize:240}),
  );
  if (count) {
    requests.push({ autoResizeDimensions: { dimensions: {
      sheetId, dimension: "ROWS", startIndex: 1, endIndex: count + 1,
    } } });
  }
  return requests;
}

async function initialiseSheet(sheets, spreadsheetId, sheet, siteUrl) {
  const { sheetId, gridProperties, title } = sheet;
  const last = String.fromCharCode(64 + Math.min(gridProperties.columnCount, EVENT_REGISTRATION_HEADERS.length));
  const read = await sheets.spreadsheets.values.get({
    spreadsheetId, range: "'" + title + "'!A1:" + last, valueRenderOption: "FORMULA",
  });
  const [headers = [], ...data] = read.data.values || [];
  if (headerMatches(headers, EVENT_REGISTRATION_HEADERS)) return;
  if ((headers.length && !headerMatches(headers, previousHeaders)) || headers.length > previousHeaders.length ||
      (!headers.length && data.length)) throw Error("Unrecognized event worksheet.");
  const layout = layoutRequests(sheet, data.length);
  const requests = [];
  for (const [index, row] of data.entries()) {
    if (!row.length) continue;
    if (row.length !== previousHeaders.length || !row[1] ||
        [0, 9, 10, 11, 12, 13].some(i => String(row[i]).startsWith("="))) {
      throw Error("Review the existing registration in row " + (index + 2));
    }
    const cells = registrationCells(row, siteUrl);
    // Retain original user values, contact details and the organizer's payment decision in place.
    for (const [from, to, fields] of [[0, 1, cellFields], [1, 9, "userEnteredFormat"],
      [9, 14, cellFields], [14, 15, "userEnteredFormat"], [15, 19, cellFields]]) {
      requests.push({ updateCells: {
        start: { sheetId, rowIndex: index + 1, columnIndex: from },
        rows: [{ values: cells.slice(from, to) }], fields,
      } });
    }
  }
  const resize = data.length ? layout.pop() : null;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId, requestBody: { requests: [...layout, ...requests, ...(resize ? [resize] : [])] },
  });
}

export async function ensureEventRegistrationSheet(sheets, spreadsheetId, worksheetProperties = [], siteUrl = process.env.URL, title = EVENT_REGISTRATION_SHEET_TITLE) {
  let worksheet = worksheetProperties.find(s => s.title === title);
  if (!worksheetProperties.length) {
    const result = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties(sheetId,title,gridProperties)" });
    worksheet = result.data.sheets?.find(s => s.properties.title === title)?.properties;
  }
  if (!worksheet) {
    const created = await sheets.spreadsheets.batchUpdate({
      spreadsheetId, requestBody: { requests: [{ addSheet: { properties: {
        title, gridProperties: { rowCount: 1000, columnCount: EVENT_REGISTRATION_HEADERS.length, frozenRowCount: 1 },
      } } }] },
    });
    worksheet = created.data.replies?.[0]?.addSheet?.properties;
  }
  if (worksheet?.sheetId == null) throw Error("Could not open the Nexus Event Registrations worksheet.");
  const last = worksheet.gridProperties.columnCount < 19 ? "O" : worksheet.gridProperties.columnCount < 21 ? "S" : "U";
  const header = await sheets.spreadsheets.values.get({ spreadsheetId, range: "'" + title + "'!A1:" + last + "1" });
  if (!headerMatches(header.data.values?.[0] || [], EVENT_REGISTRATION_HEADERS)) {
    const old = header.data.values?.[0] || [];
    if (old.length === 19 && headerMatches(old, EVENT_REGISTRATION_HEADERS.slice(0,19))) {
      await sheets.spreadsheets.batchUpdate({spreadsheetId, requestBody:{requests:layoutRequests(worksheet,0)}});
    } else await initialiseSheet(sheets, spreadsheetId, worksheet, siteUrl);
  }
  return worksheet;
}

export async function appendRegistration(sheets, spreadsheetId, sheetId, row, payment) {
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests: [{ appendCells: {
      sheetId, rows: [{ values: registrationCells(row, process.env.URL, payment) }], fields: cellFields,
    } }] },
  });
}
