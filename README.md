# Nexus Event Programme — Netlify + Google Sheets

The RD Nexus 2027 registration form is in `public/event-registration.html` and is available at `/` and `/apply`. Netlify Functions validate submissions, store payment proofs in Netlify Blobs or a configured Shared Drive, and write registrations to the `Nexus Event Registrations` worksheet. The existing School Students worksheet is left intact.

The separate Future Professionals Scholarship application form is available at `/scholarship` and `/scholarship/apply`. It records the fields and declaration from the trust's application form in a separate private spreadsheet configured via `GOOGLE_SCHOLARSHIP_SHEET_ID` (inside its `Scholarship Applications` worksheet). The worksheet and its headers are created automatically on the first valid application; scholarship entries are not mixed with Nexus Event Registrations.

Default spreadsheets:
- Event registrations: configured in Netlify through `GOOGLE_EVENT_SHEET_ID` (falls back to `GOOGLE_SHEET_ID`).
- Scholarship applications: configured in Netlify through `GOOGLE_SCHOLARSHIP_SHEET_ID`.

## Event registration flow

Participants select up to two events, including at most one individual event. Team event leaders enter their roster. The poster lists a ₹200 fee per participant. Organizers verify payment using the proof link in column N.

Each event has its own worksheet. New registrations are saved only in the selected event's tab. Participation limits and proof lookup check all event tabs and the legacy worksheet. Columns J and K show readable event and team details. Hidden columns P through S retain event and team data, the proof reference and access hash. Columns T and U contain the required Payment Date and UPI Transaction ID / UTR Number. Earlier registrations can have blank payment details. Sort whole rows together, including hidden columns.

Each Netlify proof link grants access to one file. Anyone with the full link can view it. Keep the Sheet and links private. To revoke one link, clear the access hash in column S for that row. The viewer sends the random token from the link fragment in a POST body. Shared Drive links use existing Drive permissions. An upload failure stops submission so the participant can retry with the same receipt.

The form captures each participant's full name, year/class, department, WhatsApp number, email, college, and district.

## Google Sheets and Netlify setup

1. In Google Cloud Console, enable the Google Sheets API and Google Drive API, and create a service account with a JSON key.
2. Share the event registration spreadsheet and Scholarship spreadsheet with the service account's `client_email` as **Editor**. Keep both spreadsheets private.
3. Create a private folder inside a Google Shared Drive for payment proofs. Add the service account to that Shared Drive with permission to add files. Keep uploaded proofs private. Google service accounts cannot own files in My Drive, so a Shared Drive is required for this upload flow.
4. In the Netlify site's environment variables, set:
   - `GOOGLE_EVENT_SHEET_ID` = the ID of the private event-registration spreadsheet (falls back to `GOOGLE_SHEET_ID`); the `Nexus Event Registrations` worksheet is created automatically
   - `GOOGLE_DRIVE_FOLDER_ID` = *(optional)* the ID of a private Google Shared Drive payment-proof folder; if omitted on Netlify, payment proofs are stored privately in Netlify Blobs (`nexus-payment-proofs`) automatically
   - `GOOGLE_SCHOLARSHIP_SHEET_ID` = the ID of the private Scholarship Applications spreadsheet
   - `GOOGLE_SERVICE_ACCOUNT_JSON` = the full service-account JSON as a single-line JSON value
   - `ALLOWED_ORIGIN` = the production origin of the Netlify site
   - `ADMIN_ACCESS_KEY` = a strong organizer-only key for Admin Responses
   - `ADMIN_SESSION_SECRET` = *(optional)* separate secret for signing admin session tokens
5. Ensure the variables are available to Netlify Functions, then redeploy the site.

Never place the service-account JSON or admin key in HTML, JavaScript, Git, or chat.

## Student worksheet and older columns

On the first submission or admin refresh, the Functions create the School Students worksheet and its headers if missing. New registrations are stored there, separate from historical consultancy rows.

The migration removes only these exact obsolete columns from the previous first worksheet:
- 8. Contact Number for Brochure Printing
- 10. Attendee Names (one per line)
- 11. Attendee Food Options (same order)

Other legacy columns and historical rows are preserved.

The student worksheet columns are: Timestamp, Student Name, School Name, District, Class / Grade, Parent / Guardian Name, Parent / Guardian Phone, Parent / Guardian Email, Course / Area of Interest, Message, Civil Service Exam Preparation, and Record ID.

The scholarship worksheet columns capture the applicant's contact details, residential address and district, Class 10 and Class 12 years/boards/marks, preferred course, current Class 12 school, declaration acceptance, and record ID.

## Run locally and deploy

npm install
npm run dev

Netlify CLI usually serves the site at http://localhost:8888. For local runs, set ALLOWED_ORIGIN=http://localhost:8888 in an uncommitted local .env file.

After linking the existing Netlify site:

npx netlify login
npx netlify link
npx netlify deploy --build --prod

The repository can also deploy through the Git repository connected to the Netlify site. The publish directory is `public` so backend functions, configs, and database files are never served publicly.

## Admin responses

- admin-auth validates the organizer access key on the server and returns a short-lived session token.
- admin-leads reads and deletes entries in School Students; the admin page refreshes from Sheets every 15 seconds.
- Share the sheet with the service account as Editor. Do not make the sheet public.
- Do not reuse a public phone number or other public value as the admin key.
- The form only reports success after the Sheets API confirms the write.
