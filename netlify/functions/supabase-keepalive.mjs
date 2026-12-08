// ============================================================
// Supabase keep-alive (Netlify Scheduled Function)
// ------------------------------------------------------------
// Supabase pauses free projects after 7 days without database
// activity. This runs once a day and calls the read-only
// public.keepalive() RPC (see supabase/schema.sql), which counts
// as activity. It reads and writes no app data.
//
// Netlify environment variables (set once):
//   SUPABASE_URL       https://<project-ref>.supabase.co
//   SUPABASE_ANON_KEY  the public anon key (RLS protects the data)
// ============================================================

export async function pingSupabase({ url = process.env.SUPABASE_URL, key = process.env.SUPABASE_ANON_KEY, fetchImpl = fetch } = {}) {
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be set');
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetchImpl(`${url.replace(/\/$/, '')}/rest/v1/rpc/keepalive`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = await res.text();
      if (res.ok) return { ok: true, attempt, body: body.slice(0, 80) };
      lastError = new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
    } catch (e) {
      lastError = e;
    }
    await new Promise(r => setTimeout(r, 2000 * attempt));
  }
  throw lastError;
}

export default async () => {
  const result = await pingSupabase();
  console.log(`[keepalive] Supabase responded ${result.body} (attempt ${result.attempt})`);
  return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
};

// Every day at 06:00 UTC (11:30 IST)
export const config = { schedule: '0 6 * * *' };
