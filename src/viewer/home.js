// Campus directory: search published campuses, bookmarks, account.
import * as cloud from "../cloud.js";
import { signInDialog } from "../ui/account.js";
import { UPDATED } from "../config.js";

export const updatedText = () => new Date(UPDATED).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function showHome(box) {
  box.hidden = false;
  box.innerHTML = `<div class="home">
    <div class="row"><h1>Campnav</h1><span class="grow"></span><button id="acct">Sign in</button></div>
    <input id="cq" type="search" placeholder="Search for a campus or town" autocomplete="off">
    <h2 id="bmH" hidden>Bookmarked</h2><div id="bm"></div>
    <h2>Campuses</h2><div id="list"><p class="muted">Loading…</p></div>
    <p class="muted small">Run a campus? <a href="studio.html">Make its map in Campnav Studio</a>.</p>
    <p class="muted small">App updated ${updatedText()} IST</p>
    ${/Android/.test(navigator.userAgent) && !window.CampnavNative ? '<p class="muted small"><a href="https://github.com/Sonat-Mathew/Campnav-app/releases/latest/download/Campnav.apk">Get the Android app</a>: better step counting and WiFi positioning.</p>' : ""}</div>`;
  let me = null;
  const acct = box.querySelector("#acct");
  const refreshMe = async () => {
    me = await cloud.me().catch(() => null);
    acct.textContent = me ? `${me.profile?.display_name || me.user.email} · Sign out` : "Sign in";
    if (me) await cloud.mergeLocalBookmarks(me.user.id).catch(() => {});
    await drawBookmarks();
  };
  acct.onclick = async () => { if (me) await cloud.signOut(); else await signInDialog({ title: "Sign in to keep your bookmarks" }); refreshMe(); };
  const item = (c, marked) => `<div class="campus" data-slug="${esc(c.slug)}"><div><b>${esc(c.name)}</b><small>${esc(c.place || "")}</small></div><button class="star" data-id="${c.id}" aria-label="Bookmark">${marked ? "★" : "☆"}</button></div>`;
  let marks = new Set();
  const wire = el => {
    for (const d of el.querySelectorAll(".campus")) d.onclick = e => { if (e.target.closest(".star")) return; location.href = `?c=${encodeURIComponent(d.dataset.slug)}`; };
    for (const b of el.querySelectorAll(".star")) b.onclick = async () => { const on = !marks.has(b.dataset.id); try { await cloud.setBookmark(me?.user.id, b.dataset.id, on); } catch (err) { return alert(err.message); } await drawBookmarks(); search(); };
  };
  async function drawBookmarks() {
    const ids = await cloud.bookmarks(me?.user.id).catch(() => []);
    marks = new Set(ids);
    const list = await cloud.campusesByIds(ids).catch(() => []);
    box.querySelector("#bmH").hidden = !list.length;
    const el = box.querySelector("#bm"); el.innerHTML = list.map(c => item(c, true)).join(""); wire(el);
  }
  let t;
  async function search() {
    const q = box.querySelector("#cq").value.trim();
    const el = box.querySelector("#list");
    try {
      const list = await cloud.searchCampuses(q);
      el.innerHTML = list.length ? list.map(c => item(c, marks.has(c.id))).join("") : `<p class="muted">${q ? "No campus matches that." : "No campuses published yet."}</p>`;
      wire(el);
    } catch (err) { el.innerHTML = `<p class="muted">${navigator.onLine ? "Couldn't reach the campus list: " + esc(err.message) : "You're offline. Bookmarked maps you've opened before still work."}</p>`; }
  }
  box.querySelector("#cq").oninput = () => { clearTimeout(t); t = setTimeout(search, 250); };
  await refreshMe();
  search();
}

export async function bookmarkButton(btn, campusId) {
  const me = await cloud.me().catch(() => null);
  const draw = async () => { const ids = await cloud.bookmarks(me?.user.id).catch(() => []); btn.textContent = ids.includes(campusId) ? "★" : "☆"; return ids.includes(campusId); };
  let on = await draw();
  btn.onclick = async () => { try { await cloud.setBookmark(me?.user.id, campusId, !on); } catch (err) { return alert(err.message); } on = await draw(); };
}
