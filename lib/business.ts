import "server-only";

/**
 * Label for this deployment (BUSINESS_NAME), shown in the admin sidebar, sign-in page and tab,
 * so two businesses' sites can't be mistaken for each other. Invoices use the legal name in Settings.
 */
export const BUSINESS = process.env.BUSINESS_NAME?.trim() || "Agency Billing";
