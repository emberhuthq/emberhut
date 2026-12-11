// /oauth/callback: where the account's provider sends a desktop sign-in back (ADR 0007, section 5). The desktop app
// can't be reached at an https address, so this page passes the answer on, unchanged, to opensecond://oauth/callback,
// which the app claims; the app checks its state and exchanges the code with the verifier only it holds (PKCE). The
// page makes no requests, and takes the answer out of the address bar once it has the link.
const q = new URLSearchParams(location.search);
const ok = q.has("state") && (q.has("code") || q.has("error"));
if (ok) {
  const target = "opensecond://oauth/callback?" + q.toString();
  history.replaceState(null, "", location.pathname);
  for (const a of document.querySelectorAll("[data-oauth-open]")) a.href = target;
  for (const el of document.querySelectorAll("[data-oauth-ok]")) el.hidden = false;
  location.replace(target);
} else {
  const none = document.querySelector("[data-oauth-none]");
  if (none) none.hidden = false;
}
