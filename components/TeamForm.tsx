"use client";
import { useActionState, useState } from "react";
import { addTeamMember, resetTeamPassword, type TeamState } from "@/lib/actions";

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // 32 characters, no l, o, 0 or 1
function generate(): string {
  const chars = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => ALPHABET[b % 32]).join("");
  return chars.match(/.{4}/g)!.join("-");
}

/** Adds a team member or, given `member`, sets a new password for them. Ends on the details to hand over. */
export default function TeamForm({ member }: { member?: { id: string; name: string; login_id: string } }) {
  const [state, action, pending] = useActionState<TeamState, FormData>(member ? resetTeamPassword : addTeamMember, {});
  const [name, setName] = useState("");
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [copied, setCopied] = useState(false);

  if (state.savedLogin) {
    const details = `Sign in: ${window.location.origin}/login\nID: ${state.savedLogin}\nPassword: ${password}`;
    return (
      <div className="card">
        <h3>{member ? "Password changed" : `${name} can now sign in`}</h3>
        <p className="muted">Send them these details. The password is not shown again after you leave this page.</p>
        <pre className="login-details">{details}</pre>
        <div className="form-actions">
          <button type="button" onClick={async () => { await navigator.clipboard.writeText(details); setCopied(true); }}>{copied ? "Copied" : "Copy details"}</button>
          <a className="btn secondary" href="/team">Done</a>
        </div>
      </div>
    );
  }

  return (
    <form action={action} className="card">
      <h3>{member ? `New password for ${member.name}` : "Add a team member"}</h3>
      {state.error && <p className="error">{state.error}</p>}
      {member && <p className="muted">This signs {member.name} out everywhere until they use the new password.</p>}
      {member && <input type="hidden" name="id" value={member.id} />}
      <div className="grid">
        {!member && <>
          <div><label htmlFor="tm-name">Name</label><input id="tm-name" name="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></div>
          <div>
            <label htmlFor="tm-login">Login ID</label>
            <input id="tm-login" name="login_id" value={loginId} onChange={(e) => setLoginId(e.target.value.toLowerCase())} required autoComplete="off" autoCapitalize="none" />
            <p className="help">A short name or their email.</p>
          </div>
        </>}
        <div>
          <label htmlFor="tm-password">Password</label>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input id="tm-password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={10} maxLength={200} autoComplete="off" />
            <button type="button" className="secondary" onClick={() => setPassword(generate())}>Generate</button>
          </div>
          <p className="help">At least 10 characters.</p>
        </div>
      </div>
      <div className="form-actions">
        <button disabled={pending}>{member ? "Set new password" : "Add member"}</button>
        {member && <a className="btn secondary" href="/team">Cancel</a>}
      </div>
    </form>
  );
}
