// API de conversiones de Meta: reporta desde el servidor cada compra aprobada (evento Purchase).
//   POST { "reference": "TC-…" }  → envía ese pedido (lo llama wompi-confirm apenas se aprueba el pago).
//   POST {}                        → envía lo que falte / reintenta lo que falló (lo llama pg_cron cada 10 minutos).
// Reglas:
//  · Solo pedidos APPROVED de producción cuyo comprador aceptó las cookies de Meta en el sitio (orders.meta_consent).
//  · Cada pedido se reserva con claim_meta_event() (un envío a la vez). El event_id es la referencia del pedido: es el mismo
//    que usa el píxel del navegador en /gracias, así Meta cuenta una sola compra aunque le lleguen las dos.
//  · Al correo se le aplica SHA-256 antes de enviarlo (Meta lo exige así). La IP y el navegador salen tal cual (Meta los
//    necesita para emparejar) y se borran de la base apenas Meta confirma.
//  · Los ajustes viven en academy_settings, nunca en el código: meta_pixel_id, meta_capi_token, meta_capi_enabled ('on'),
//    y opcional meta_test_event_code (mientras exista, los eventos van como prueba y no cuentan para los anuncios).
// Se despliega sin verificación de JWT (igual que alegra-invoice, porque la llama pg_cron): solo actúa sobre pedidos
// aprobados con consentimiento y no devuelve datos del comprador ni credenciales.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const GRAPH = "https://graph.facebook.com/v21.0";
const SITE = "https://tallercreativo.com.co";
const MAX_AGE_S = 7 * 24 * 3600 - 3600; // Meta rechaza eventos de más de 7 días

type Claimed = {
  reference: string; email: string; slugs: string[]; amount_cents: number; currency: string; paid_at: string | null;
  fbp: string | null; fbc: string | null; ip: string | null; ua: string | null; attempts: number;
};

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function setting(key: string): Promise<string> {
  const { data } = await sb.from("academy_settings").select("value").eq("key", key).maybeSingle();
  return ((data?.value as string | undefined) ?? "").trim();
}

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Reserva el pedido y lo envía. Devuelve "SENT" | "ERROR" | "SKIPPED" (no estaba disponible para enviar).
async function sendOne(ref: string, cfg: { pixel: string; token: string; test: string }): Promise<string> {
  const { data: c, error: ce } = await sb.rpc("claim_meta_event", { p_ref: ref });
  if (ce) { console.error("claim_meta_event", ref, ce.message); return "ERROR"; }
  if (!c) return "SKIPPED";
  const o = c as Claimed;
  const fail = async (msg: string) => { await sb.rpc("finish_meta_event", { p_ref: ref, p_status: "ERROR", p_error: msg }); return "ERROR"; };

  const paid = o.paid_at ? Math.floor(new Date(o.paid_at).getTime() / 1000) : Math.floor(Date.now() / 1000);
  const now = Math.floor(Date.now() / 1000);
  if (now - paid > MAX_AGE_S) return await fail("Pedido de más de 7 días: Meta ya no acepta el evento.");

  const user: Record<string, unknown> = { em: [await sha256(o.email.trim().toLowerCase())] };
  if (o.ip) user.client_ip_address = o.ip;
  if (o.ua) user.client_user_agent = o.ua;
  if (o.fbp) user.fbp = o.fbp;
  if (o.fbc) user.fbc = o.fbc;

  const payload: Record<string, unknown> = {
    data: [{
      event_name: "Purchase",
      event_time: Math.min(paid, now),
      event_id: o.reference,
      event_source_url: `${SITE}/gracias`,
      action_source: "website",
      user_data: user,
      custom_data: {
        value: Number(o.amount_cents) / 100,
        currency: o.currency,
        content_ids: o.slugs,
        content_type: "product",
        num_items: o.slugs.length,
      },
    }],
    access_token: cfg.token,
  };
  if (cfg.test) payload.test_event_code = cfg.test;

  try {
    const r = await fetch(`${GRAPH}/${encodeURIComponent(cfg.pixel)}/events`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    const text = await r.text();
    let d: { events_received?: number; error?: { message?: string; code?: number } } = {};
    try { d = JSON.parse(text); } catch (_) { /* respuesta no JSON */ }
    if (r.ok && (d.events_received ?? 0) >= 1) {
      await sb.rpc("finish_meta_event", { p_ref: ref, p_status: "SENT", p_error: null });
      return "SENT";
    }
    const msg = `Meta ${r.status}: ${d.error?.message ?? text}`.split(cfg.token).join("***");
    console.error("meta-capi", ref, msg.slice(0, 300));
    return await fail(msg);
  } catch (e) {
    const msg = String(e).split(cfg.token).join("***");
    console.error("meta-capi red", ref, msg.slice(0, 300));
    return await fail("Red: " + msg);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  let body: { reference?: unknown } = {};
  try { body = await req.json(); } catch (_) { /* cuerpo vacío */ }
  const reference = typeof body.reference === "string" ? body.reference.trim() : "";

  if ((await setting("meta_capi_enabled")) !== "on") return json({ skipped: "meta_capi_enabled no está en 'on'" });
  const pixel = await setting("meta_pixel_id");
  const token = await setting("meta_capi_token");
  if (!/^\d{8,20}$/.test(pixel) || token.length < 20) return json({ skipped: "Faltan meta_pixel_id o meta_capi_token" });
  const cfg = { pixel, token, test: await setting("meta_test_event_code") };

  if (reference) return json({ reference, result: await sendOne(reference, cfg) });

  const { data: list, error } = await sb.rpc("meta_events_pending", { p_limit: 10 });
  if (error) return json({ error: error.message }, 500);
  const out: Record<string, number> = {};
  for (const r of (list ?? []) as Array<{ reference: string }>) {
    const res = await sendOne(r.reference, cfg);
    out[res] = (out[res] ?? 0) + 1;
  }
  return json({ pendientes: (list ?? []).length, ...out });
});
