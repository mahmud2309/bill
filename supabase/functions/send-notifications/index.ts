// BillFlow — send-notifications Edge Function (Deno).
// Delivers rows from public.notification_outbox and queues 24h approval reminders.
//
// Secrets (supabase secrets set ...):
//   EMAIL_PROVIDER   "resend" (default when RESEND_API_KEY is set) or "log"
//   RESEND_API_KEY   your Resend API key            ← REQUIRED to actually send
//   EMAIL_FROM       e.g. "BillFlow <billing@yourdomain.com>" (domain verified in Resend)
//   SITE_URL         e.g. "https://billflow.example.com" (used to build links)
//   CRON_SECRET      optional; if set, callers must send  Authorization: Bearer <CRON_SECRET>
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Schedule it every 10–15 minutes (Dashboard → Edge Functions → Schedules, or pg_cron + pg_net).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

type Mail = { to: string; toName?: string | null; subject: string; text: string; html: string }
interface Provider { name: string; send(m: Mail): Promise<void> }

const env = (k: string) => Deno.env.get(k) ?? ''

const resend = (key: string, from: string): Provider => ({
  name: 'resend',
  async send(m) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
    })
    if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 300)}`)
  },
})
const logOnly: Provider = { name: 'log', async send(m) { console.log('[email:log]', m.to, m.subject) } }

// Add another provider (SES, SendGrid, SMTP relay…) by implementing Provider and adding it here.
function pickProvider(): Provider {
  const name = (env('EMAIL_PROVIDER') || (env('RESEND_API_KEY') ? 'resend' : 'log')).toLowerCase()
  if (name === 'resend') {
    if (!env('RESEND_API_KEY')) throw new Error('EMAIL_PROVIDER=resend but RESEND_API_KEY is not set')
    return resend(env('RESEND_API_KEY'), env('EMAIL_FROM') || 'BillFlow <onboarding@resend.dev>')
  }
  return logOnly
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

Deno.serve(async (req) => {
  const cron = env('CRON_SECRET')
  if (cron && req.headers.get('Authorization') !== `Bearer ${cron}`) return new Response('Unauthorized', { status: 401 })

  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
  const provider = pickProvider()
  const site = env('SITE_URL').replace(/\/$/, '')

  const { data: reminders, error: rErr } = await db.rpc('queue_approval_reminders')
  if (rErr) console.error('reminders', rErr.message)

  const { data: rows, error } = await db.from('notification_outbox')
    .select('*').eq('status', 'queued').lt('attempts', 5).order('created_at').limit(50)
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 })

  // No key yet: keep everything queued so nothing is lost; it is sent once a key is added.
  if (provider.name === 'log' && env('EMAIL_PROVIDER').toLowerCase() !== 'log') {
    return new Response(JSON.stringify({ provider: 'none', configured: false, reminders_queued: reminders ?? 0, waiting: rows?.length ?? 0 }), { headers: { 'Content-Type': 'application/json' } })
  }
  let sent = 0, failed = 0
  for (const n of rows ?? []) {
    const link = n.link ? `${site}${n.link}` : site
    const mail: Mail = {
      to: n.to_email, toName: n.to_name, subject: n.subject,
      text: `${n.to_name ? `Hi ${n.to_name},\n\n` : ''}${n.body}\n\n${link}\n\n— BillFlow`,
      html: `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#0f172a">${n.to_name ? `<p>Hi ${esc(n.to_name)},</p>` : ''}<p>${esc(n.body)}</p>`
        + `<p><a href="${esc(link)}" style="background:#4F46E5;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open BillFlow</a></p>`
        + `<p style="color:#64748b;font-size:12px">You get this because you use BillFlow.</p></div>`,
    }
    try {
      await provider.send(mail)
      // with the "log" provider rows are marked skipped so they are not retried forever
      await db.from('notification_outbox').update({ status: provider.name === 'log' ? 'skipped' : 'sent', sent_at: new Date().toISOString(), attempts: n.attempts + 1, error: provider.name === 'log' ? 'No email provider configured' : null }).eq('id', n.id)
      sent++
    } catch (e) {
      failed++
      await db.from('notification_outbox').update({ attempts: n.attempts + 1, error: String(e).slice(0, 500), status: n.attempts + 1 >= 5 ? 'failed' : 'queued' }).eq('id', n.id)
    }
  }
  return new Response(JSON.stringify({ provider: provider.name, reminders_queued: reminders ?? 0, processed: rows?.length ?? 0, sent, failed }), { headers: { 'Content-Type': 'application/json' } })
})
