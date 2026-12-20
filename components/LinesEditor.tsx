"use client";
import { useState } from "react";

type Line = { description: string; amount: string; sac_code: string };
const blank = (): Line => ({ description: "", amount: "", sac_code: "" });

/** Invoice line editor; serialises to a hidden "lines" field for the server action. */
export default function LinesEditor() {
  const [lines, setLines] = useState<Line[]>([blank()]);
  const set = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.amount.replace(/[,\s₹]/g, "")) || 0), 0);
  return (
    <div>
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      <table>
        <thead><tr><th>Description *</th><th style={{ width: 160 }}>Amount before GST (₹) *</th><th style={{ width: 130 }}>SAC</th><th style={{ width: 40 }}></th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><input value={l.description} onChange={(e) => set(i, { description: e.target.value })} placeholder="Landing page design" /></td>
              <td><input inputMode="decimal" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} /></td>
              <td><input value={l.sac_code} onChange={(e) => set(i, { sac_code: e.target.value })} placeholder="default" /></td>
              <td>{lines.length > 1 && <button type="button" className="secondary" onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: 8 }}>
        <button type="button" className="secondary" onClick={() => setLines([...lines, blank()])}>+ Line</button>
        <span className="muted" style={{ marginLeft: "auto" }}>Subtotal ₹{total.toLocaleString("en-IN")} + GST</span>
      </div>
    </div>
  );
}
