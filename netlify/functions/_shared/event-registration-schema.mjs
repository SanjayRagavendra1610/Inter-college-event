export const EVENT_REGISTRATION_SHEET_TITLE = "Nexus Event Registrations";

export const EVENT_REGISTRATION_HEADERS = [
  "Timestamp",
  "Registration ID",
  "Participant Full Name",
  "Year / Class",
  "Department",
  "WhatsApp Mobile",
  "Email",
  "College",
  "District",
  "Selected Events (JSON)",
  "Team Rosters (JSON)",
  "Participants Charged",
  "Amount Due (INR)",
  "Payment Proof Drive URL",
  "Payment Verification Status",
];

function quoteSheetTitle(title) {
  return `'${String(title).replace(/'/g, "''")}'`;
}

export async function ensureEventRegistrationSheet(sheets, spreadsheetId, worksheetProperties = []) {
  let worksheets = Array.isArray(worksheetProperties) ? worksheetProperties : [];
  if (!worksheets.length) {
    const result = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: "sheets.properties(sheetId,title,gridProperties)",
    });
    worksheets = (result.data.sheets || []).map((sheet) => sheet.properties).filter(Boolean);
  }

  let worksheet = worksheets.find((sheet) => sheet.title === EVENT_REGISTRATION_SHEET_TITLE);
  if (!worksheet) {
    const created = await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{
          addSheet: {
            properties: {
              title: EVENT_REGISTRATION_SHEET_TITLE,
              gridProperties: {
                rowCount: 1000,
                columnCount: EVENT_REGISTRATION_HEADERS.length,
                frozenRowCount: 1,
              },
            },
          },
        }],
      },
    });
    worksheet = created.data.replies?.[0]?.addSheet?.properties;
    if (worksheet?.sheetId == null) {
      const refreshed = await sheets.spreadsheets.get({
        spreadsheetId,
        fields: "sheets.properties(sheetId,title,gridProperties)",
      });
      worksheet = (refreshed.data.sheets || []).map((sheet) => sheet.properties)
        .find((sheet) => sheet?.title === EVENT_REGISTRATION_SHEET_TITLE);
    }
  }
  // Google Sheets can assign ID 0 to the first tab.
  if (worksheet?.sheetId == null) throw new Error("Could not create the Nexus Event Registrations worksheet.");

  const sheetName = quoteSheetTitle(EVENT_REGISTRATION_SHEET_TITLE);
  const lastColumn = String.fromCharCode(64 + EVENT_REGISTRATION_HEADERS.length);
  const headerResult = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!A1:${lastColumn}1`,
  });
  const currentHeaders = headerResult.data.values?.[0] || [];
  if (!currentHeaders.length) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${sheetName}!A1:${lastColumn}1`,
      valueInputOption: "RAW",
      requestBody: { values: [EVENT_REGISTRATION_HEADERS] },
    });
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            repeatCell: {
              range: { sheetId: worksheet.sheetId, startRowIndex: 0, endRowIndex: 1 },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.30, green: 0.04, blue: 0.11 },
                  textFormat: { foregroundColor: { red: 0.98, green: 0.87, blue: 0.52 }, bold: true },
                },
              },
              fields: "userEnteredFormat(backgroundColor,textFormat)",
            },
          },
          {
            updateSheetProperties: {
              properties: { sheetId: worksheet.sheetId, gridProperties: { frozenRowCount: 1 } },
              fields: "gridProperties.frozenRowCount",
            },
          },
        ],
      },
    });
  } else if (EVENT_REGISTRATION_HEADERS.some((header, index) => currentHeaders[index] !== header)) {
    throw new Error(`The "${EVENT_REGISTRATION_SHEET_TITLE}" worksheet has unexpected headers.`);
  }

  return worksheet;
}
