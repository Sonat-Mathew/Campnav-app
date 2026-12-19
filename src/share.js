// Live location sharing over Supabase Realtime broadcast (nothing is stored).
// Modes: "off", "chosen" (people I picked, topic share:<me>), "campus" (everyone signed in on this campus, topic campus:<id>).
import { sb } from "./cloud.js";

const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
export const findPerson = email => sb.rpc("find_person", { p_email: email }).then(ok);
export const myShares = () => sb.rpc("my_shares").then(ok);
export const addShare = viewer => sb.from("shares").insert({ viewer }).then(ok);
export const removeShare = (owner, viewer) => sb.from("shares").delete().eq("owner", owner).eq("viewer", viewer).then(ok);

export class Sharing {
  constructor({ campusId, me, name, onChange }) {
    Object.assign(this, { campusId, me, name, onChange });
    this.people = new Map(); this.chans = []; this.out = []; this.in = [];
    this.mode = localStorage.getItem("share.mode") || "off";
  }
  async start() {
    await sb.realtime.setAuth();
    const rows = await myShares();
    this.out = rows.filter(r => r.owner === this.me); this.in = rows.filter(r => r.viewer === this.me);
    const recv = ({ payload: p }) => { if (p.u !== this.me) { this.people.set(p.u, { ...p, t: Date.now() }); this.onChange(); } };
    const join = topic => { const ch = sb.channel(topic, { config: { private: true, broadcast: { self: false } } }).on("broadcast", { event: "pos" }, recv).on("broadcast", { event: "gone" }, ({ payload }) => { this.people.delete(payload.u); this.onChange(); }); ch.subscribe(); this.chans.push(ch); return ch; };
    this.campusCh = join("campus:" + this.campusId);
    this.ownCh = join("share:" + this.me);
    for (const r of this.in) join("share:" + r.owner);
  }
  async stop() { await this.send(null); for (const ch of this.chans) sb.removeChannel(ch); this.chans = []; this.people.clear(); }
  async restart() { await this.stop(); await this.start(); this.onChange(); }
  setMode(m) { if (this.mode !== m) this.send(null); this.mode = m; localStorage.setItem("share.mode", m); }
  // pos = { floor, x, y } or null to say "gone".
  send(pos) {
    const ch = this.mode === "campus" ? this.campusCh : this.mode === "chosen" ? this.ownCh : null;
    if (!ch) return;
    const payload = pos ? { u: this.me, n: this.name, f: pos.floor, x: Math.round(pos.x), y: Math.round(pos.y) } : { u: this.me };
    return ch.send({ type: "broadcast", event: pos ? "pos" : "gone", payload }).catch(() => {});
  }
  visible(maxAge = 30000) { const now = Date.now(); return [...this.people.values()].filter(p => now - p.t <= maxAge); }
}
