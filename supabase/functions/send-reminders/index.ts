/**
 * Sends the reminders now due as empty web pushes (report H5). Called every five minutes by
 * pg_cron (see the web_push migration) with the shared REMINDERS_SECRET. Needs the secrets
 * VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT and REMINDERS_SECRET (supabase/web-push.secret.env).
 */
import { createClient } from 'npm:@supabase/supabase-js@2';

import { sendEmptyPush, vapidKey, type VapidKeys } from './push.ts';

Deno.serve(async (req) => {
  const secret = Deno.env.get('REMINDERS_SECRET');
  if (!secret || req.headers.get('Authorization') !== `Bearer ${secret}`) return new Response('Not allowed', { status: 401 });

  const keys: VapidKeys = {
    publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
    privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
    subject: Deno.env.get('VAPID_SUBJECT') ?? 'https://almari.blackmonkey.in',
  };
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', { auth: { persistSession: false } });

  const { data, error } = await db.rpc('take_due_pushes');
  if (error) return new Response(error.message, { status: 500 });
  const due = (data ?? []) as { device_id: string; endpoint: string }[];
  const key = await vapidKey(keys);
  const counts = { sent: 0, gone: 0, failed: 0 };
  await Promise.all(
    due.map(async (d) => {
      let outcome: 'sent' | 'gone' | 'failed' = 'failed';
      try {
        outcome = await sendEmptyPush(d.endpoint, keys, key);
      } catch {
        // the push service could not be reached
      }
      counts[outcome]++;
      if (outcome === 'gone') await db.rpc('drop_push_device', { p_device_id: d.device_id });
      if (outcome === 'failed') await db.rpc('retry_push', { p_device_id: d.device_id });
    }),
  );
  return Response.json(counts);
});
