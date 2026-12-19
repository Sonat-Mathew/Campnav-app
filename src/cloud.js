// Supabase access: accounts, campuses, drafts, publishing, bookmarks, super-admin tools.
import { createClient } from "../vendor/supabase.js";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const BUCKET = "maps";
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

export const imageUrl = path => `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`;

// ---- accounts ----
export async function me() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const { data } = await sb.from("profiles").select("id, display_name, role, admin_status").eq("id", session.user.id).maybeSingle();
  return { user: session.user, profile: data };
}
export const onAuth = fn => sb.auth.onAuthStateChange(() => fn());
export const signIn = (email, password) => sb.auth.signInWithPassword({ email, password }).then(ok);
export const signUp = (email, password, name) => sb.auth.signUp({ email, password, options: { data: { name } } }).then(ok);
export const signOut = () => sb.auth.signOut();
export const requestAdmin = note => sb.rpc("request_admin", { note }).then(ok);

// ---- campuses ----
const LIST = "id, slug, name, place, published_version, published_at, hidden, owner";
export async function searchCampuses(q) {
  let r = sb.from("campuses").select(LIST).not("published_version", "is", null).eq("hidden", false).order("name").limit(50);
  if (q) r = r.or(`name.ilike.%${q.replace(/[%,()]/g, " ")}%,place.ilike.%${q.replace(/[%,()]/g, " ")}%`);
  return ok(await r);
}
export async function campusBySlug(slug) { return ok(await sb.from("campuses").select(LIST).eq("slug", slug).maybeSingle()); }
export async function campusesByIds(ids) { return ids.length ? ok(await sb.from("campuses").select(LIST).in("id", ids)) : []; }
export async function myCampuses(uid) { return ok(await sb.from("campuses").select(LIST).eq("owner", uid).order("name")); }
export async function createCampus({ slug, name, place }) { return ok(await sb.from("campuses").insert({ slug, name, place }).select(LIST).single()); }
export async function updateCampus(id, fields) { return ok(await sb.from("campuses").update(fields).eq("id", id).select(LIST).single()); }

export async function loadPublished(c) {
  const row = ok(await sb.from("map_versions").select("map, version").eq("campus_id", c.id).eq("version", c.published_version).maybeSingle());
  if (!row) throw new Error("This map isn't published.");
  const m = row.map;
  m.version = row.version;
  for (const f of m.floors) f.url = f.image ? imageUrl(f.image) : "";
  return m;
}

// ---- studio ----
export async function saveDraft(campusId, map) {
  ok(await sb.from("campus_drafts").upsert({ campus_id: campusId, map, updated_at: new Date().toISOString() }));
}
export async function loadDraft(campusId) {
  const row = ok(await sb.from("campus_drafts").select("map, updated_at").eq("campus_id", campusId).maybeSingle());
  return row?.map || null;
}
// Floor images never change once uploaded (a re-imported floor gets a new id), so an existing file is fine.
export async function uploadImage(campusId, floorId, blob) {
  const path = `${campusId}/${floorId}.${blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : "png"}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || "image/png", cacheControl: "31536000", upsert: false });
  if (error && !/exist|duplicate/i.test(error.message)) throw new Error(error.message);
  return path;
}
// Deletes a campus and its floor images. Its draft, versions and bookmarks go with it.
export async function deleteCampus(id) {
  const files = ok(await sb.storage.from(BUCKET).list(id, { limit: 1000 }));
  if (files.length) ok(await sb.storage.from(BUCKET).remove(files.map(f => `${id}/${f.name}`)));
  if (!ok(await sb.from("campuses").delete().eq("id", id).select("id")).length) throw new Error("Couldn't delete this campus.");
}
export const publish = (campus, map, note) => sb.rpc("publish", { campus, map, note }).then(ok);

// ---- bookmarks (signed in: on the server; otherwise on this device) ----
const LOCAL = "bookmarks";
const localB = () => JSON.parse(localStorage.getItem(LOCAL) || "[]");
export async function bookmarks(uid) {
  if (!uid) return localB();
  return ok(await sb.from("bookmarks").select("campus_id")).map(r => r.campus_id);
}
export async function setBookmark(uid, campusId, on) {
  if (!uid) { const s = new Set(localB()); on ? s.add(campusId) : s.delete(campusId); localStorage.setItem(LOCAL, JSON.stringify([...s])); return; }
  if (on) { const { error } = await sb.from("bookmarks").insert({ campus_id: campusId }); if (error && !/duplicate/i.test(error.message)) throw new Error(error.message); }
  else ok(await sb.from("bookmarks").delete().eq("campus_id", campusId));
}
// Move this device's bookmarks to the account after signing in.
export async function mergeLocalBookmarks(uid) {
  const l = localB(); if (!uid || !l.length) return;
  for (const id of l) await setBookmark(uid, id, true).catch(() => {});
  localStorage.removeItem(LOCAL);
}

// ---- super-admin ----
export const adminRequests = () => sb.rpc("admin_requests").then(ok);
export const decideAdmin = (uid, approve) => sb.rpc("decide_admin", { uid, approve }).then(ok);
export async function allCampuses() { return ok(await sb.from("campuses").select(LIST).order("created_at", { ascending: false })); }
