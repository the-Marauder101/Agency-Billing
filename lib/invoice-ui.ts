import "server-only";
import { db, getAgency, type Service } from "./db";
import type { ServiceOption } from "@/components/LinesEditor";

/** Data the invoice editor needs: clients, services (with per-client prices), GST rate. */
export async function editorData() {
  const [{ data: clients }, { data: services }, { data: cs }, { data: mandates }, agency] = await Promise.all([
    db().from("clients").select("id, name, company, email, status").order("company"),
    db().from("services").select("*").eq("active", true).order("name"),
    db().from("client_services").select("client_id, service_id, price_paise").eq("status", "active"),
    db().from("payment_mandates").select("client_id").eq("status", "active"),
    getAgency(),
  ]);
  const options: ServiceOption[] = ((services ?? []) as Service[]).map((s) => ({
    id: s.id, name: s.name, price: s.default_price_paise ? String(s.default_price_paise / 100) : "", sac_code: s.sac_code,
  }));
  return {
    clients: clients ?? [], services: options, clientPrices: cs ?? [],
    onFile: new Set((mandates ?? []).map((m) => m.client_id)),
    agency, gstRate: agency.gstin ? Number(agency.gst_rate) : 0,
  };
}
