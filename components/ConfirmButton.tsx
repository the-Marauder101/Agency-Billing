"use client";

/** Submit button that asks first. */
export default function ConfirmButton({ ask, children, className = "danger sm", formAction }: {
  ask: string; children: React.ReactNode; className?: string; formAction?: (f: FormData) => void | Promise<void>;
}) {
  return <button className={className} formAction={formAction} formNoValidate onClick={(e) => { if (!confirm(ask)) e.preventDefault(); }}>{children}</button>;
}
