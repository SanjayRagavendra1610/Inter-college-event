# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

College students registering for RD Nexus 2027, including individual participants and team leaders who submit rosters for team events.

## Product Purpose

Provide an online registration portal for RD Nexus 2027, the RDCCPS Department of Commerce State Level Intercollegiate Meet on 5 January 2027 at the RDCCPS campus. A student selects one event per form submission, enters participant or team details, submits payment proof, and receives a registration confirmation. To register for a second event, the student submits the form again separately using the same mobile number and email ID (maximum 2 events per student).

## Operating Context

The poster says registration costs ₹200 per participant and closes at 5 PM on 4 January 2027. Lunch is provided. Winners receive certificates and medals, an overall trophy is awarded, and all participants receive participation certificates. Team event leaders submit registrations for their teams.

## Capabilities and Constraints

- Participant profile fields: full name for certificate, year/class, department, WhatsApp number, email, college, and district.
- Only 1 event can be selected per form submission. To register for a 2nd event, the student completes the 1st registration and submits the form again separately using the same mobile number and email ID.
- Each student may register for at most two events in total across submissions (enforced by mobile number, email ID, and participant details) and at most one individual event.
- Event names and participant requirements follow the supplied RD Nexus 2027 Rules and Regulations PDF.
- On-stage: Business Parade (maximum 6), Adzap (maximum 5), Short Film (as per requirements), and Mime (maximum 8).
- Off-stage: Paper Presentation (individual or team of 2), Start-up Idea Presentation (maximum 2), Business Case Studies (maximum 2), The CEO Challenge (individual), Business Quiz (team of 2), Speech and Essay Writing (individual, Tamil or English), Logo Designing, Poster Designing, and Pencil Sketching (individual), Face Painting and Mehendi (1 artist and 1 model), Art from Waste (maximum 3), and Cooking Without Fire (maximum 3).
- Registration contacts submit co-participant details where required. Each participant's name, class/year, and department are recorded for certificates.
- The fee is ₹200 per unique participant across the complete registration, including when a participant selects two events.
- Payment proof is uploaded to a private Google Shared Drive folder and its link recorded with the registration. The event organizer will provide the folder ID/access for deployment configuration.
- Payment uses the official Indian Overseas Bank (IOB) BHIM UPI QR code (`PRINCIPAL RD COLLEGE`, UPI ID `principalrdcollege1468@iob`) supplied by the organizer, stored in `public/assets/rdccps-upi-qr.png` and `public/assets/rdccps-upi-qr-card.png`.
- Existing project stack: static HTML/Tailwind/JavaScript, Netlify Functions, Google Sheets, and Google service-account credentials.
- Existing scholarship registration is a separate flow and must remain intact.

## Brand Commitments

Use the event name RD Nexus 2027 / Nexus Event Programme and identify RD College of Commerce and Professional Studies (RDCCPS) as organizer. Use the supplied Rules and Regulations PDF as the source for event names and participant requirements. Use the event poster for the event identity and visual assets.

## Evidence on Hand

- `C:/Users/sanja/Desktop/NMC College/WhatsApp Image 2026-12-15 at 11.58.13 AM.jpeg`: event poster and factual content.
- `C:/Users/sanja/Downloads/Images/NEXUS event.jpeg`: reference for the four-step portal flow and sample team roster.
- `public/assets/nexus-2027-poster.jpeg`: project copy of the official event poster used by the registration page.

## Product Principles

- Capture participant details exactly as they should appear on certificates.
- Make event limits, team sizes, deadline, and fee visible before payment.
- Let one team leader submit and review the complete team roster.
- Store submitted payment proof with a retrievable registration record.
- Do not invent payment instructions or event rules that are absent from the supplied material.
