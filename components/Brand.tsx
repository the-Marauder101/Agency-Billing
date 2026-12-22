import logo from "./vbog-logo.svg";
import icon from "./vbog-icon.svg"; // the V square of the logo

/** VBOG logo + app name, for the admin side only. Client-facing pages carry the agency's own name. */
export default function Brand() {
  return (
    <div className="brand">
      <link rel="icon" type="image/svg+xml" href={icon.src} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={logo.src} width={132} height={51} alt="VBOG" />
      <span>Agency Billing</span>
    </div>
  );
}
