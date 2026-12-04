// Webhook de los anuncios de formulario de Meta (Lead Ads de Facebook / Instagram) para la Academia Taller Creativo.
//   GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  → Meta lo llama UNA VEZ al crear el webhook (handshake).
//   POST (aviso firmado de Meta, solo trae IDs)                   → se valida la firma, se piden a Meta las respuestas del
//                                                                   formulario y se guardan en meta_leads (sin duplicados).
// Reglas:
//  · La firma X-Hub-Signature-256 (HMAC-SHA256 con la clave secreta de la app) se valida SIEMPRE; sin firma válida no se
//    guarda nada.
//  · Solo se procesan avisos de la página de Taller Creativo (meta_page_id).
//  · Si falla la lectura en Meta se responde 500 para que Meta reintente; un lead repetido se ignora (meta_lead_id único).
//  · Los ajustes viven en academy_settings, nunca en el código: meta_app_secret, meta_webhook_verify_token, meta_page_token,
//    y opcional meta_page_id.
// Se despliega sin verificación de JWT porque la llama Meta; la firma es la protección.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const GRAPH = "https://graph.facebook.com/v21.0";
const DEFAULT_PAGE_ID = "1497819463405880"; // Página de Facebook «Taller Creativo»

const text = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/plain" } });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function setting(key: string): Promise<string> {
  const { data } = await sb.from("academy_settings").select("value").eq("key", key).maybeSingle();
  return ((data?.value as string | undefined) ?? "").trim();
}

async function validSignature(raw: string, header: string | null, secret: string): Promise<boolean> {
  if (!secret || !header || !header.startsWith("sha256=")) return false;
  const provided = header.slice(7);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const computed = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
  if (computed.length !== provided.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) diff |= computed.charCodeAt(i) ^ provided.charCodeAt(i);
  return diff === 0;
}

type Field = { name: string; values: string[] };
type Lead = { id: string; created_time?: string; ad_id?: string; form_id?: string; campaign_id?: string; field_data?: Field[] };

const clean = (s: string | null | undefined, max = 200) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max) || null;

function pick(fields: Field[], ...names: string[]): string | null {
  for (const n of names) {
    const f = fields.find((x) => x.name.toLowerCase() === n);
    if (f?.values?.[0]) return f.values[0];
  }
  return null;
}

Deno.serve(async (req) => {
  // 1) Handshake al crear el webhook en Meta.
  if (req.method === "GET") {
    const u = new URL(req.url);
    const verify = await setting("meta_webhook_verify_token");
    const token = u.searchParams.get("hub.verify_token");
    const challenge = u.searchParams.get("hub.challenge");
    if (u.searchParams.get("hub.mode") === "subscribe" && verify && token === verify && challenge) return text(challenge);
    return json({ error: "Verificación fallida" }, 403);
  }
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const raw = await req.text();
  const secret = await setting("meta_app_secret");
  if (!(await validSignature(raw, req.headers.get("x-hub-signature-256"), secret))) {
    console.error("meta-leads: firma inválida o falta meta_app_secret; se ignora el aviso");
    return json({ error: "Firma inválida" }, 403);
  }

  let payload: { object?: string; entry?: Array<{ id?: string; changes?: Array<{ field?: string; value?: Record<string, string> }> }> };
  try { payload = JSON.parse(raw); } catch (_) { return json({ received: true }); }
  if (payload.object !== "page") return json({ received: true });

  const pageId = (await setting("meta_page_id")) || DEFAULT_PAGE_ID;
  const pageToken = await setting("meta_page_token");
  if (!pageToken) { console.error("meta-leads: falta meta_page_token"); return json({ error: "Falta meta_page_token" }, 500); }

  let failed = false;
  for (const entry of payload.entry ?? []) {
    if (entry.id && entry.id !== pageId) continue; // otra página: no es de Taller Creativo
    for (const ch of entry.changes ?? []) {
      if (ch.field !== "leadgen") continue;
      const leadId = ch.value?.leadgen_id;
      if (!leadId || !/^\d{5,25}$/.test(leadId)) continue;

      try {
        const r = await fetch(`${GRAPH}/${leadId}`, { headers: { Authorization: `Bearer ${pageToken}` } });
        if (!r.ok) {
          console.error("meta-leads: Graph", r.status, (await r.text()).split(pageToken).join("***").slice(0, 300));
          failed = true; continue;
        }
        const lead = (await r.json()) as Lead;
        const f = lead.field_data ?? [];
        const first = pick(f, "first_name"), last = pick(f, "last_name");
        const nombre = clean(pick(f, "full_name", "nombre_completo", "nombre") ?? [first, last].filter(Boolean).join(" "));
        const known = new Set(["full_name", "first_name", "last_name", "email", "phone_number", "city", "nombre_completo", "nombre", "ciudad", "correo", "telefono", "teléfono"]);
        const respuestas: Record<string, string> = {};
        for (const x of f) if (!known.has(x.name.toLowerCase()) && x.values?.[0]) respuestas[x.name.slice(0, 80)] = x.values.join(", ").slice(0, 500);

        const { error } = await sb.from("meta_leads").upsert({
          meta_lead_id: lead.id ?? leadId,
          nombre,
          email: clean(pick(f, "email", "correo"), 254)?.toLowerCase() ?? null,
          telefono: clean(pick(f, "phone_number", "telefono", "teléfono"), 40),
          ciudad: clean(pick(f, "city", "ciudad"), 80),
          respuestas,
          meta_form_id: ch.value?.form_id ?? lead.form_id ?? null,
          meta_ad_id: ch.value?.ad_id ?? lead.ad_id ?? null,
          meta_campaign_id: lead.campaign_id ?? null,
          meta_created_time: lead.created_time ? new Date(lead.created_time).toISOString() : null,
        }, { onConflict: "meta_lead_id", ignoreDuplicates: true });
        if (error) { console.error("meta-leads: guardar", error.message); failed = true; }
      } catch (e) {
        console.error("meta-leads: error", String(e).split(pageToken).join("***").slice(0, 300));
        failed = true;
      }
    }
  }
  return failed ? json({ error: "Reintentar" }, 500) : json({ received: true });
});
