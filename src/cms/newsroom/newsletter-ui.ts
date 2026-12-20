/**
 * Hides the "Email to subscribers" box when this install cannot email
 * (Loops not configured), so nobody ticks a box that does nothing.
 */
const ROUTE = "/_emdash/api/plugins/newsroom/features";

const NEWSLETTER_FIELD =
  '[data-co-editing-field="newsletter"], div#field-newsletter, div:has(> #field-newsletter)';

async function canEmail(): Promise<boolean> {
  try {
    const response = await fetch(ROUTE, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-EmDash-Request": "1" },
      body: "{}",
    });
    // Keep the box when the answer is unknown, rather than hide a working one.
    if (!response.ok) return true;
    const json = await response.json();
    return (json?.data ?? json)?.newsletter !== false;
  } catch {
    return true;
  }
}

async function start() {
  if (!/\/_emdash\/admin/.test(window.location.pathname)) return;
  if (await canEmail()) return;
  const style = document.createElement("style");
  style.textContent = `${NEWSLETTER_FIELD} { display: none !important; }`;
  document.head.appendChild(style);
}

if (typeof document !== "undefined") void start();

export {};
