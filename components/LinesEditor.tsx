"use client";
import { useState } from "react";

export type EditorLine = { description: string; amount: string; sac_code: string; service_id: string };
export type ServiceOption = { id: string; name: string; price: string; sac_code: string | null };

const blank = (): EditorLine => ({ description: "", amount: "", sac_code: "", service_id: "" });
const n = (s: string) => Number(s.replace(/[,\s₹]/g, "")) || 0;
const inr = (r: number) => "₹" + r.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/**
 * Invoice line editor with a service picker; serialises to a hidden "lines" field.
 * Picking a service fills its name and the price (the client's own price when known).
 */
export default function LinesEditor({ initial, services, gstRate }: { initial?: EditorLine[]; services: ServiceOption[]; gstRate: number }) {
  const [lines, setLines] = useState<EditorLine[]>(initial?.length ? initial : [blank()]);
  const set = (i: number, patch: Partial<EditorLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pick = (i: number, id: string) => {
    const s = services.find((x) => x.id === id);
    set(i, s ? { service_id: id, description: s.name, amount: lines[i].amount || s.price, sac_code: s.sac_code ?? "" } : { service_id: "" });
  };
  const sub = lines.reduce((s, l) => s + n(l.amount), 0);
  const gst = Math.round(sub * gstRate) / 100;

  return (
    <div>
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      <div className="table-wrap">
        <table>
          <thead><tr><th style={{ width: 230 }}>Service</th><th>Description</th><th style={{ width: 150 }} className="r">Amount (₹, pre-GST)</th><th style={{ width: 110 }}>SAC</th><th style={{ width: 44 }}></th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>
                  <select value={l.service_id} onChange={(e) => pick(i, e.target.value)}>
                    <option value="">Custom line</option>
                    {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </td>
                <td><input value={l.description} onChange={(e) => set(i, { description: e.target.value })} placeholder="What you're billing for" /></td>
                <td><input className="num" style={{ textAlign: "right" }} inputMode="decimal" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} placeholder="0" /></td>
                <td><input value={l.sac_code} onChange={(e) => set(i, { sac_code: e.target.value })} placeholder="default" /></td>
                <td>{lines.length > 1 && <button type="button" className="ghost sm" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 10, alignItems: "flex-start" }}>
        <button type="button" className="secondary sm" onClick={() => setLines([...lines, blank()])}>+ Add line</button>
        <div className="spacer" style={{ textAlign: "right", fontSize: 14 }}>
          <div className="muted">Subtotal <b className="num" style={{ color: "var(--ink)" }}>{inr(sub)}</b></div>
          {gstRate > 0 && <div className="muted">GST @ {gstRate}% <span className="num">{inr(gst)}</span></div>}
          <div style={{ fontSize: 16, marginTop: 2 }}>Total <b className="num">{inr(sub + gst)}</b></div>
        </div>
      </div>
    </div>
  );
}
