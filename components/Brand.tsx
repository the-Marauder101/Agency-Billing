import icon from "./brand-icon.svg";

/** The wordmark and tab icon from v-bog.com, for the admin side only. Client-facing pages carry the agency's own name. */
export default function Brand() {
  return (
    <div className="brand">
      <link rel="icon" type="image/svg+xml" href={icon.src} />
      <link rel="stylesheet" href="https://api.fontshare.com/css?f[]=satoshi@900&display=swap" precedence="default" />
      <span className="wordmark">Depesh<br />Vyas.</span>
      <span>Agency Billing</span>
    </div>
  );
}
