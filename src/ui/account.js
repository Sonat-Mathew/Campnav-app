// Sign-in / create-account dialog shared by the studio, the viewer and the admin page.
import * as cloud from "../cloud.js";

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function signInDialog({ title = "Sign in" } = {}) {
  return new Promise(resolve => {
    const d = document.createElement("dialog");
    d.className = "acct";
    let mode = "in";
    const draw = (msg = "") => {
      d.innerHTML = `<form method="dialog">
        <h2>${mode === "in" ? esc(title) : "Create account"}</h2>
        ${mode === "up" ? '<label class="f">Your name</label><input name="name" autocomplete="name" required>' : ""}
        <label class="f">Email</label><input name="email" type="email" autocomplete="email" required>
        <label class="f">Password</label><input name="pw" type="password" minlength="6" autocomplete="${mode === "in" ? "current-password" : "new-password"}" required>
        <p class="err" style="color:var(--red)">${esc(msg)}</p>
        <div class="row"><button type="submit" class="primary">${mode === "in" ? "Sign in" : "Create account"}</button><button type="button" class="alt">${mode === "in" ? "Create an account" : "I have an account"}</button><button type="button" class="cancel">Cancel</button></div>
      </form>`;
      d.querySelector(".alt").onclick = () => { mode = mode === "in" ? "up" : "in"; draw(); };
      d.querySelector(".cancel").onclick = () => { d.close(); d.remove(); resolve(null); };
      d.querySelector("form").onsubmit = async e => {
        e.preventDefault();
        const f = new FormData(e.target);
        const btn = d.querySelector("[type=submit]"); btn.disabled = true;
        try {
          if (mode === "up") {
            const r = await cloud.signUp(f.get("email"), f.get("pw"), f.get("name"));
            if (!r.session) { draw("Account created. Check your email to confirm it, then sign in."); mode = "in"; return; }
          } else await cloud.signIn(f.get("email"), f.get("pw"));
          d.close(); d.remove(); resolve(await cloud.me());
        } catch (err) { btn.disabled = false; d.querySelector(".err").textContent = err.message; }
      };
    };
    draw();
    document.body.appendChild(d);
    d.showModal();
  });
}

export function requestAdminDialog() {
  return new Promise(resolve => {
    const d = document.createElement("dialog");
    d.innerHTML = `<form method="dialog"><h2>Request admin access</h2>
      <p class="muted">Admins can create and publish campus maps. The Campnav super-admin checks each request.</p>
      <label class="f">Which campus, and your role there</label><textarea name="note" rows="3" required style="width:100%"></textarea>
      <div class="row"><button type="submit" class="primary">Send request</button><button type="button" class="cancel">Cancel</button></div></form>`;
    d.querySelector(".cancel").onclick = () => { d.close(); d.remove(); resolve(false); };
    d.querySelector("form").onsubmit = async e => {
      e.preventDefault();
      try { await cloud.requestAdmin(new FormData(e.target).get("note")); d.close(); d.remove(); resolve(true); }
      catch (err) { alert(err.message); }
    };
    document.body.appendChild(d); d.showModal();
  });
}
