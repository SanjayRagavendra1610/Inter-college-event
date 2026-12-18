import { Readable } from "node:stream";
import { google } from "googleapis";
import { connectLambda, getStore } from "@netlify/blobs";
import { ensureEventRegistrationSheet, appendRegistration } from "./_shared/event-registration-schema.mjs";
import { EVENT_TABS, readRegistrationRows } from "./_shared/event-tabs.mjs";
import { BLOB_PREFIX, PROOF_STORE } from "./_shared/event-proof.mjs";
import {
  checkRateLimit,
  getRequestOrigin,
  isAllowedOrigin,
  optionsResponse,
  parseJsonBody,
  response,
  validPhone,
} from "./_shared/admin-auth.mjs";

const SUBMIT_LIMIT = 12;
const SUBMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_PROOF_BYTES = 3 * 1024 * 1024;
const FEE_PER_PARTICIPANT = 200;
const REGISTRATION_CLOSES_AT = new Date("2027-01-04T17:00:00+05:30");

const INDIVIDUAL_EVENTS = new Set([
  "paper-presentation", "startup-idea", "business-case-studies", "ceo-challenge",
  "speech", "essay-writing", "logo-designing", "poster-designing", "pencil-sketching",
  "face-painting", "mehendi", "art-from-waste", "cooking-without-fire",
]);

const TEAM_EVENT_LIMITS = new Map([
  ["business-parade", 6],
  ["adzap", 5],
  ["short-film", null],
  ["mime", 8],
  ["paper-presentation", 2],
  ["startup-idea", 2],
  ["business-case-studies", 2],
  ["business-quiz", 2],
  ["face-painting", 2],
  ["mehendi", 2],
  ["art-from-waste", 3],
  ["cooking-without-fire", 3],
]);

const TEAM_EVENT_MINIMUMS = new Map([
  ["business-parade", 1],
  ["adzap", 1],
  ["short-film", 1],
  ["mime", 1],
  ["paper-presentation", 1],
  ["startup-idea", 1],
  ["business-case-studies", 1],
  ["business-quiz", 2],
  ["face-painting", 2],
  ["mehendi", 2],
  ["art-from-waste", 1],
  ["cooking-without-fire", 1],
]);

const EVENT_LABELS = new Map([
  ["business-parade", "Business Parade"], ["adzap", "Adzap"], ["short-film", "Short Film"],
  ["mime", "Mime"], ["paper-presentation", "Paper Presentation"],
  ["startup-idea", "Start-up Idea Presentation"], ["business-case-studies", "Business Case Studies"],
  ["ceo-challenge", "The CEO Challenge"], ["business-quiz", "Business Quiz"],
  ["speech", "Speech"], ["essay-writing", "Essay Writing"], ["logo-designing", "Logo Designing"],
  ["poster-designing", "Poster Designing"], ["pencil-sketching", "Pencil Sketching"],
  ["face-painting", "Face Painting"], ["mehendi", "Mehendi"], ["art-from-waste", "Art from Waste"],
  ["cooking-without-fire", "Cooking Without Fire"],
]);

const LANGUAGE_EVENTS = new Set(["speech", "essay-writing"]);

function normalizeText(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

function normalizeEmail(value) {
  return normalizeText(value).toLowerCase();
}

function attendeeKey(person) {
  return [person.fullName, person.yearClass, person.department, person.college]
    .map((part) => normalizeText(part).toLocaleLowerCase("en-IN"))
    .join("|");
}

function validateProof(proof) {
  if (!proof || typeof proof !== "object" || typeof proof.dataUrl !== "string") {
    return { ok: false, error: "Upload your payment proof to continue." };
  }
  const match = proof.dataUrl.match(/^data:(image\/jpeg|image\/png|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) return { ok: false, error: "Payment proof must be a JPG, PNG, or PDF file." };
  const [, mimeType, encoded] = match;
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > MAX_PROOF_BYTES) {
    return { ok: false, error: "Payment proof must be smaller than 3 MB." };
  }
  const hasValidSignature = mimeType === "image/jpeg"
    ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : mimeType === "image/png"
      ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  if (!hasValidSignature) return { ok: false, error: "The uploaded file does not match its file type." };
  return { ok: true, mimeType, bytes };
}

function safeProofExtension(mimeType) {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/png") return "png";
  return "pdf";
}

function recordEventUsage(counts, key, eventId) {
  if (!key) return;
  const entry = counts.get(key) || { total: 0, individual: 0, events: new Set() };
  entry.total += 1;
  if (INDIVIDUAL_EVENTS.has(eventId)) entry.individual += 1;
  entry.events.add(eventId);
  counts.set(key, entry);
}

function addParticipation(counts, person, eventId) {
  const key = attendeeKey(person);
  if (!key.replace(/\|/g, "")) return;
  recordEventUsage(counts, key, eventId);
}

function parseStoredJson(value, fallback) {
  try {
    const parsed = JSON.parse(String(value || ""));
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function getExistingParticipationCounts(registrations) {
  const byAttendee = new Map();
  const byPhone = new Map();
  const byEmail = new Map();
  for (const entry of registrations) {
    const row = entry.slice(2);
    const profile = {
      fullName: normalizeText(row[0]),
      yearClass: normalizeText(row[1]),
      department: normalizeText(row[2]),
      college: normalizeText(row[5]),
    };
    const phoneKey = normalizePhone(row[3]);
    const emailKey = normalizeEmail(row[4]);
    // P/Q hold the original JSON. Also handle an older in-flight append using J/K.
    const events = parseStoredJson(row[13] || row[7], []);
    const rosters = parseStoredJson(row[14] || row[8], {});
    if (!Array.isArray(events)) continue;
    for (const event of events) {
      if (!EVENT_LABELS.has(event?.id)) continue;
      if (phoneKey) recordEventUsage(byPhone, phoneKey, event.id);
      if (emailKey) recordEventUsage(byEmail, emailKey, event.id);
      if (profile.fullName && profile.yearClass && profile.department && profile.college) {
        const people = TEAM_EVENT_LIMITS.has(event.id) && Array.isArray(rosters[event.id])
          ? rosters[event.id]
          : [profile];
        for (const person of people) {
          addParticipation(byAttendee, { ...person, college: profile.college }, event.id);
        }
      }
    }
  }
  return { byAttendee, byPhone, byEmail };
}

function sheetsClient(credentials) {
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

function driveClient(credentials) {
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/drive"],
  });
  return google.drive({ version: "v3", auth });
}

export async function handler(event) {
  const origin = getRequestOrigin(event);
  if (event.httpMethod === "OPTIONS") return optionsResponse(event, "POST", "Content-Type");
  if (event.httpMethod !== "POST") return response(405, { success: false, error: "Method not allowed." }, origin);
  if (!isAllowedOrigin(event)) return response(403, { success: false, error: "Origin not allowed." });
  if (Date.now() >= REGISTRATION_CLOSES_AT.getTime()) {
    return response(410, { success: false, error: "Online registration closed at 5:00 PM on 4 January 2027. Contact an organising secretary for help." }, origin);
  }

  const rate = checkRateLimit(event, "submit-event-registration", SUBMIT_LIMIT, SUBMIT_WINDOW_MS);
  if (!rate.allowed) {
    return response(429, { success: false, error: "Too many attempts. Wait a few minutes and try again." }, origin,
      { "Retry-After": String(rate.retryAfterSeconds) });
  }

  const spreadsheetId = String(process.env.GOOGLE_EVENT_SHEET_ID || process.env.GOOGLE_SHEET_ID || "").trim();
  const folderId = String(process.env.GOOGLE_DRIVE_FOLDER_ID || "").trim();
  const credentialsRaw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!spreadsheetId || !credentialsRaw) {
    return response(503, {
      success: false,
      code: "REGISTRATION_STORAGE_NOT_CONFIGURED",
      error: "Registration is temporarily unavailable. The organizer must configure GOOGLE_EVENT_SHEET_ID (or GOOGLE_SHEET_ID) and GOOGLE_SERVICE_ACCOUNT_JSON.",
    }, origin);
  }

  const parsed = parseJsonBody(event, Math.ceil(MAX_PROOF_BYTES * 4 / 3) + 512 * 1024);
  if (!parsed.ok) return response(parsed.status, { success: false, error: parsed.error }, origin);
  const payload = parsed.data;

  if (String(payload.companyWebsite || "").trim()) {
    return response(400, { success: false, error: "Invalid submission." }, origin);
  }
  if (!/^[a-zA-Z0-9_-]{12,150}$/.test(String(payload.id || ""))) {
    return response(400, { success: false, error: "Missing or invalid registration ID." }, origin);
  }

  const profile = payload.profile && typeof payload.profile === "object" && !Array.isArray(payload.profile)
    ? payload.profile
    : {};
  const profileFields = ["fullName", "yearClass", "department", "whatsApp", "email", "college", "district"];
  const fieldLimits = { fullName: 160, yearClass: 100, department: 100, whatsApp: 30, email: 320, college: 200, district: 120 };
  for (const field of profileFields) {
    if (typeof profile[field] !== "string" || !profile[field].trim()) {
      return response(400, { success: false, error: `Enter a valid ${field} value.` }, origin);
    }
    if (profile[field].trim().length > fieldLimits[field]) {
      return response(400, { success: false, error: `The ${field} value is too long.` }, origin);
    }
  }
  if (!validPhone(profile.whatsApp)) {
    return response(400, { success: false, error: "Enter a valid WhatsApp number." }, origin);
  }
  const normalizedEmail = profile.email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return response(400, { success: false, error: "Enter a valid email address." }, origin);
  }

  if (!Array.isArray(payload.selectedEvents) || payload.selectedEvents.length !== 1) {
    return response(400, {
      success: false,
      error: "Select one event per registration. To register for a second event, submit this form first and register again using the same mobile number and email ID.",
    }, origin);
  }
  const selectedEvents = [];
  const selectedIds = new Set();
  for (const item of payload.selectedEvents) {
    if (!item || typeof item !== "object" || !EVENT_LABELS.has(item.id) || selectedIds.has(item.id)) {
      return response(400, { success: false, error: "One or more selected events are invalid." }, origin);
    }
    if (LANGUAGE_EVENTS.has(item.id) && !["Tamil", "English"].includes(item.language)) {
      return response(400, { success: false, error: `Choose a language for ${EVENT_LABELS.get(item.id)}.` }, origin);
    }
    selectedIds.add(item.id);
    selectedEvents.push({ id: item.id, label: EVENT_LABELS.get(item.id), ...(LANGUAGE_EVENTS.has(item.id) ? { language: item.language } : {}) });
  }
  const selectedIndividuals = selectedEvents.filter((item) => INDIVIDUAL_EVENTS.has(item.id));
  if (selectedIndividuals.length > 1) {
    return response(400, { success: false, error: "Each participant may select at most one individual event." }, origin);
  }

  const submittedRosters = payload.teamRosters && typeof payload.teamRosters === "object" && !Array.isArray(payload.teamRosters)
    ? payload.teamRosters
    : {};
  const selectedTeamIds = selectedEvents.filter((item) => TEAM_EVENT_LIMITS.has(item.id)).map((item) => item.id);
  if (Object.keys(submittedRosters).some((id) => !selectedTeamIds.includes(id))) {
    return response(400, { success: false, error: "A team roster was submitted for an unselected event." }, origin);
  }

  const leader = {
    fullName: normalizeText(profile.fullName),
    yearClass: normalizeText(profile.yearClass),
    department: normalizeText(profile.department),
    whatsApp: normalizeText(profile.whatsApp),
    email: normalizedEmail,
    college: normalizeText(profile.college),
    district: normalizeText(profile.district),
    role: "Team Leader",
  };
  const teamRosters = {};
  const allParticipants = new Map([[attendeeKey(leader), leader]]);
  for (const eventId of selectedTeamIds) {
    const extras = submittedRosters[eventId];
    const maxMembers = TEAM_EVENT_LIMITS.get(eventId);
    const minMembers = TEAM_EVENT_MINIMUMS.get(eventId);
    const participantCount = Array.isArray(extras) ? extras.length + 1 : 0;
    if (!Array.isArray(extras) || participantCount < minMembers || (maxMembers !== null && participantCount > maxMembers)) {
      const requirement = maxMembers === null
        ? `at least ${minMembers} participant${minMembers === 1 ? "" : "s"}`
        : minMembers === maxMembers
          ? `exactly ${maxMembers} participants`
          : `between ${minMembers} and ${maxMembers} participants`;
      return response(400, {
        success: false,
        error: `${EVENT_LABELS.get(eventId)} requires ${requirement}, including the registration contact.`,
      }, origin);
    }
    const leaderRole = ["face-painting", "mehendi"].includes(eventId)
      ? "Artist"
      : ["paper-presentation", "startup-idea"].includes(eventId)
        ? "Presenter"
        : ["business-case-studies", "art-from-waste", "cooking-without-fire"].includes(eventId)
          ? "Participant"
          : "Team Leader";
    const eventLeader = { ...leader, role: leaderRole };
    const roster = [eventLeader];
    const rosterKeys = new Set([attendeeKey(eventLeader)]);
    for (const extra of extras) {
      if (!extra || typeof extra !== "object" || Array.isArray(extra)) {
        return response(400, { success: false, error: "A team member is incomplete." }, origin);
      }
      const member = {
        fullName: normalizeText(extra.fullName),
        yearClass: normalizeText(extra.yearClass),
        department: normalizeText(extra.department),
        college: leader.college,
        role: ["face-painting", "mehendi"].includes(eventId) ? "Model" : "Team Member",
      };
      if (!member.fullName || member.fullName.length > 160 || !member.yearClass || member.yearClass.length > 100
        || !member.department || member.department.length > 100) {
        return response(400, { success: false, error: "Enter each team member's name, year/class, and department." }, origin);
      }
      const key = attendeeKey(member);
      if (rosterKeys.has(key)) {
        return response(400, { success: false, error: "A team cannot contain the same participant more than once." }, origin);
      }
      rosterKeys.add(key);
      roster.push(member);
      allParticipants.set(key, member);
    }
    teamRosters[eventId] = roster;
  }
  if (Object.keys(submittedRosters).length !== selectedTeamIds.length) {
    return response(400, { success: false, error: "Complete each selected team event's roster." }, origin);
  }

  const paymentDate = typeof payload.paymentDate === "string" ? payload.paymentDate.trim() : "";
  const paymentUtr = typeof payload.paymentUtr === "string" ? payload.paymentUtr.trim() : "";
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0,10);
  const parsedDate = new Date(paymentDate + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0,10)!==paymentDate || paymentDate>today) {
    return response(400,{success:false,error:"Enter a valid payment date, today or earlier."},origin);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9 /_-]{2,99}$/.test(paymentUtr)) {
    return response(400,{success:false,error:"Enter the UPI Transaction ID / UTR Number shown on your receipt."},origin);
  }
  const proofResult = validateProof(payload.paymentProof);
  if (!proofResult.ok) return response(400, { success: false, error: proofResult.error }, origin);
  if (payload.declaration !== true) {
    return response(400, { success: false, error: "Confirm the registration declaration before submitting." }, origin);
  }
  const amountDue = allParticipants.size * FEE_PER_PARTICIPANT;

  let credentials;
  try {
    credentials = JSON.parse(credentialsRaw);
    if (!credentials || typeof credentials !== "object" || !credentials.client_email || !credentials.private_key) throw new Error("Invalid service account.");
  } catch {
    return response(503, { success: false, error: "Organizer storage settings are invalid. Please contact the event team." }, origin);
  }

  let uploadedProofId = "";
  let uploadedBlobKey = "";
  try {
    const sheets = sheetsClient(credentials);
    const spreadsheet = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: "sheets.properties(sheetId,title,gridProperties)",
    });
    const worksheetProperties = (spreadsheet.data.sheets || []).map((sheet) => sheet.properties).filter(Boolean);
    const worksheet = await ensureEventRegistrationSheet(sheets, spreadsheetId, worksheetProperties, process.env.URL, EVENT_TABS.get(selectedEvents[0].id));
    const sheetTitle = worksheet.title.replace(/'/g, "''");

    const registrations = await readRegistrationRows(sheets, spreadsheetId, [...worksheetProperties.filter(s=>s.sheetId!==worksheet.sheetId),worksheet]);
    const recordId = String(payload.id);
    if (registrations.some(row => row[1] === recordId)) {
      return response(200, {success:true,duplicate:true,registrationId:recordId},origin);
    }
    const existing = getExistingParticipationCounts(registrations);
    const chosenEvent = selectedEvents[0];
    const chosenIsIndividual = INDIVIDUAL_EVENTS.has(chosenEvent.id);
    const leaderPhoneKey = normalizePhone(leader.whatsApp);
    const leaderEmailKey = normalizeEmail(leader.email);

    const checkQuota = (previous, subjectLabel) => {
      if (previous.events.has(chosenEvent.id)) {
        return `${subjectLabel} is already registered for ${chosenEvent.label}. Choose a different event for your 2nd registration.`;
      }
      if (previous.total + 1 > 2) {
        return `Maximum 2 events per student reached. ${subjectLabel} already has 2 registered events.`;
      }
      if (chosenIsIndividual && previous.individual + 1 > 1) {
        return `Each student may register for at most one individual event. ${subjectLabel} already has an individual event registered — choose a team event for your 2nd registration.`;
      }
      return "";
    };

    const prevPhone = existing.byPhone.get(leaderPhoneKey) || { total: 0, individual: 0, events: new Set() };
    const prevEmail = existing.byEmail.get(leaderEmailKey) || { total: 0, individual: 0, events: new Set() };
    const phoneError = checkQuota(prevPhone, "This mobile number");
    if (phoneError) {
      return response(409, { success: false, code: "EVENT_QUOTA_EXCEEDED", error: phoneError }, origin);
    }
    const emailError = checkQuota(prevEmail, "This email ID");
    if (emailError) {
      return response(409, { success: false, code: "EVENT_QUOTA_EXCEEDED", error: emailError }, origin);
    }

    const participants = TEAM_EVENT_LIMITS.has(chosenEvent.id) ? teamRosters[chosenEvent.id] : [leader];
    for (const participant of participants) {
      const key = attendeeKey(participant);
      const previous = existing.byAttendee.get(key) || { total: 0, individual: 0, events: new Set() };
      const participantError = checkQuota(previous, participant.fullName || "A participant");
      if (participantError) {
        return response(409, { success: false, code: "EVENT_QUOTA_EXCEEDED", error: participantError }, origin);
      }
    }

    const prevLeaderAttendee = existing.byAttendee.get(attendeeKey(leader)) || { total: 0, individual: 0, events: new Set() };
    const eventsRegisteredCount = Math.max(prevPhone.total, prevEmail.total, prevLeaderAttendee.total) + 1;

    const extension = safeProofExtension(proofResult.mimeType);
    const proofFileName = `Nexus-2027-${recordId}.${extension}`;
    let proofUrl = "";

    if (folderId) {
      try {
        const drive = driveClient(credentials);
        const upload = await drive.files.create({
          supportsAllDrives: true,
          requestBody: {
            name: proofFileName,
            parents: [folderId],
            mimeType: proofResult.mimeType,
            description: `Nexus Event Programme payment proof for registration ${recordId}`,
          },
          media: { mimeType: proofResult.mimeType, body: Readable.from([proofResult.bytes]) },
          fields: "id,webViewLink",
        });
        uploadedProofId = String(upload.data.id || "");
        if (uploadedProofId) {
          proofUrl = String(upload.data.webViewLink || `https://drive.google.com/file/d/${uploadedProofId}/view`);
        }
      } catch (driveError) {
        console.error("drive proof upload failed, falling back to Netlify Blobs", {
          status: driveError?.response?.status || 500,
        });
      }
    }

    if (!proofUrl) {
      try {
        connectLambda(event);
        const store = getStore(PROOF_STORE);
        await store.set(proofFileName, new Blob([proofResult.bytes], { type: proofResult.mimeType }), {
          metadata: {
            registrationId: recordId,
            mimeType: proofResult.mimeType,
            originalFileName: normalizeText(payload.paymentProof?.fileName || proofFileName).slice(0, 200),
          },
        });
        uploadedBlobKey = proofFileName;
        proofUrl = BLOB_PREFIX + proofFileName;
      } catch {
        console.error("netlify blobs proof upload unavailable");
        return response(503, {
          success: false,
          error: "We could not save your payment proof. Retry with the same receipt. No new payment is needed.",
        }, origin);
      }
    }

    const values = [
      new Date().toISOString(),
      recordId,
      leader.fullName,
      leader.yearClass,
      leader.department,
      leader.whatsApp,
      leader.email,
      leader.college,
      leader.district,
      JSON.stringify(selectedEvents),
      JSON.stringify(teamRosters),
      String(allParticipants.size),
      String(amountDue),
      proofUrl,
      "Pending verification",
    ];
    await appendRegistration(sheets, spreadsheetId, worksheet.sheetId, values, {paymentDate,paymentUtr});
    return response(200, {
      success: true,
      registrationId: recordId,
      amountDue,
      participantsCharged: allParticipants.size,
      eventsRegisteredCount,
      maxEventsPerStudent: 2,
    }, origin);
  } catch (error) {
    if (uploadedBlobKey) {
      try {
        connectLambda(event);
        const store = getStore(PROOF_STORE);
        await store.delete(uploadedBlobKey);
      } catch {
        console.error("event registration blob cleanup failed", { proofUploaded: true });
      }
    }
    if (uploadedProofId) {
      try {
        const credentialsParsed = credentials;
        const drive = driveClient(credentialsParsed);
        await drive.files.delete({ fileId: uploadedProofId, supportsAllDrives: true });
      } catch {
        console.error("event registration cleanup failed", { proofUploaded: true });
      }
    }
    console.error("submit-event-registration failed", { status: error?.response?.status || 500 });
    const status = error?.response?.status;
    const message = error?.response?.data?.error?.message;
    if (status === 403 || message?.toLowerCase().includes("permission")) {
      return response(503, {
        success: false,
        error: "Registration storage is not ready. The organizer must share the spreadsheet and payment-proof folder with the service account.",
      }, origin);
    }
    return response(500, { success: false, error: "Registration could not be saved. Please try again or contact the event team." }, origin);
  }
}
