export const EVENT_TABS = new Map([
  ["business-parade", "Business Parade"], ["adzap", "Adzap"], ["short-film", "Short Film"],
  ["mime", "Mime"], ["paper-presentation", "Paper Presentation"],
  ["startup-idea", "Start-up Idea Presentation"], ["business-case-studies", "Business Case Studies"],
  ["ceo-challenge", "The CEO Challenge"], ["business-quiz", "Business Quiz"],
  ["speech", "Speech"], ["essay-writing", "Essay Writing"], ["logo-designing", "Logo Designing"],
  ["poster-designing", "Poster Designing"], ["pencil-sketching", "Pencil Sketching"],
  ["face-painting", "Face Painting"], ["mehendi", "Mehendi"], ["art-from-waste", "Art from Waste"],
  ["cooking-without-fire", "Cooking Without Fire"],
]);
export const LEGACY_TAB = "Nexus Event Registrations";
export const quoteTab = title => "'" + title.replace(/'/g, "''") + "'";
export function registrationTabs(properties) { return properties.filter(s => s.title === LEGACY_TAB || [...EVENT_TABS.values()].includes(s.title)); }
export async function readRegistrationRows(sheets, spreadsheetId, properties) {
 const tabs=registrationTabs(properties);
 if(!tabs.length)return [];
 const {data}=await sheets.spreadsheets.values.batchGet({spreadsheetId,ranges:tabs.map(s=>quoteTab(s.title)+"!A2:U"),valueRenderOption:"UNFORMATTED_VALUE"});
 const seen=new Set();
 return (data.valueRanges||[]).flatMap(r=>r.values||[]).filter(r=>{if(!r[1]||seen.has(r[1]))return false;seen.add(r[1]);return true;});
}
