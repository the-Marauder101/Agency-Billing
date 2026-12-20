"use client";
import { useState } from "react";

type Item = { kind: "retainer" | "milestone"; description: string; amount: string; sac_code: string; months: string; due_on_accept: boolean; due_date: string };

const blank = (kind: Item["kind"]): Item => ({ kind, description: "", amount: "", sac_code: "", months: "12", due_on_accept: kind === "milestone", due_date: "" });

/** Line-item editor; serialises to a hidden "items" field for the server action. */
export default function ItemsEditor() {
  const [items, setItems] = useState<Item[]>([blank("retainer")]);
  const set = (i: number, patch: Partial<Item>) => setItems(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));

  return (
    <div>
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      {items.map((it, i) => (
        <div key={i} className="card" style={{ background: "var(--bg)" }}>
          <div className="row">
            <b style={{ marginRight: "auto" }}>{it.kind === "retainer" ? "Monthly retainer" : "One-off / milestone"}</b>
            <button type="button" className="secondary" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>
          </div>
          <div className="grid">
            <div style={{ gridColumn: "1 / -1" }}><label>Description *</label><input value={it.description} onChange={(e) => set(i, { description: e.target.value })} placeholder={it.kind === "retainer" ? "Social media management" : "Website design – 50% advance"} /></div>
            <div><label>{it.kind === "retainer" ? "Per month, before GST (₹) *" : "Amount before GST (₹) *"}</label><input inputMode="decimal" value={it.amount} onChange={(e) => set(i, { amount: e.target.value })} /></div>
            <div><label>SAC code (optional)</label><input value={it.sac_code} onChange={(e) => set(i, { sac_code: e.target.value })} placeholder="uses default" /></div>
            {it.kind === "retainer" ? (
              <div><label>Number of months</label><input type="number" min={1} max={120} value={it.months} onChange={(e) => set(i, { months: e.target.value })} /></div>
            ) : (
              <div>
                <label>When to bill</label>
                <select value={it.due_on_accept ? "accept" : "date"} onChange={(e) => set(i, { due_on_accept: e.target.value === "accept" })}>
                  <option value="accept">Immediately on acceptance</option>
                  <option value="date">On a date</option>
                </select>
                {!it.due_on_accept && <input type="date" style={{ marginTop: 6 }} value={it.due_date} onChange={(e) => set(i, { due_date: e.target.value })} />}
              </div>
            )}
          </div>
        </div>
      ))}
      <div className="row">
        <button type="button" className="secondary" onClick={() => setItems([...items, blank("retainer")])}>+ Retainer</button>
        <button type="button" className="secondary" onClick={() => setItems([...items, blank("milestone")])}>+ Milestone</button>
      </div>
    </div>
  );
}
