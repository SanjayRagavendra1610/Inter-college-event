import { handler } from "../netlify/functions/submit-event-registration.mjs";
import { invokeNetlifyHandler } from "../vercel/netlify-adapter.mjs";

export default async function submitEventRegistration(request) {
  return invokeNetlifyHandler(request, handler);
}
