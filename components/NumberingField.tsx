"use client";
import { useState } from "react";
import { parseNumber, renderNumber, restartsYearly } from "@/lib/numbering";

/** Type the next invoice number exactly as it should print; shows what the ones after it will be. */
export default function NumberingField({ current, today }: { current: string; today: string }) {
  const [value, setValue] = useState(current);
  const n = parseNumber(value, today);
  return (
    <div>
      <label>Next invoice number</label>
      <input name="next_number" value={value} onChange={(e) => setValue(e.target.value)} />
      <input type="hidden" name="next_number_was" value={current} />
      {"error" in n ? <p className="help" style={{ color: "var(--bad)" }}>{n.error}</p> : (
        <p className="help">
          Then <b>{renderNumber({ ...n, next: n.next + 1 }, today)}</b>, <b>{renderNumber({ ...n, next: n.next + 2 }, today)}</b> and so on.{" "}
          {restartsYearly(n.format) ? "Starts again at 1 every April, with the new year in the number." : "Never restarts. Include the financial year (e.g. INV/26-27/0001) if you want it to restart every April."}
        </p>
      )}
    </div>
  );
}
