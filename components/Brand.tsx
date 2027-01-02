import wordmark from "./vbog-wordmark.png";
import icon from "./vbog-icon.png";
import { BUSINESS } from "@/lib/business";

/** VBOG wordmark and tab icon, for the admin side only. Client-facing pages carry the agency's own name. */
export default function Brand() {
  return (
    <div className="brand">
      <link rel="icon" type="image/png" href={icon.src} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={wordmark.src} width={119} height={30} alt="VBOG" />
      <span>{BUSINESS}</span>
    </div>
  );
}
