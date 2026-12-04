import { getPool } from '../config/database.js';

let timer;
let activeRun;

export async function processDueReminders() {
  if (activeRun) return activeRun;
  activeRun = (async () => {
    try {
    await getPool().query(
      `WITH due AS (
         SELECT id, user_id, channels, scheduled_at
         FROM patient_reminders
         WHERE status = 'SCHEDULED' AND scheduled_at <= NOW()
         ORDER BY scheduled_at, id
         FOR UPDATE SKIP LOCKED
         LIMIT 100
       ), created AS (
         INSERT INTO notifications (user_id, reminder_id, channel, message, status, scheduled_at)
         SELECT due.user_id, due.id, channel,
                'Vous avez un rappel Alafia.',
                CASE
                  WHEN channel = 'platform' THEN 'SENT'
                  WHEN channel = 'sms' AND prefs.sms_enabled AND prefs.sms_consent THEN 'SIMULATED'
                  WHEN channel = 'whatsapp' AND prefs.whatsapp_enabled AND prefs.whatsapp_consent THEN 'SIMULATED'
                  ELSE 'FAILED'
                END,
                due.scheduled_at
         FROM due
         CROSS JOIN LATERAL unnest(due.channels) AS channel
         LEFT JOIN notification_preferences prefs ON prefs.user_id = due.user_id
         ON CONFLICT (reminder_id, channel) DO NOTHING
         RETURNING id
       )
       UPDATE patient_reminders reminder
       SET status = 'SENT', updated_at = NOW()
       FROM due
       WHERE reminder.id = due.id
       RETURNING reminder.id`
    );
  } catch {
    // Do not log reminder content or personal health information.
    console.error('Échec du traitement des rappels Alafia.');
  } finally {
      activeRun = undefined;
    }
  })();
  return activeRun;
}

export function startReminderWorker() {
  if (timer) return;
  timer = setInterval(processDueReminders, 30_000);
  timer.unref();
  void processDueReminders();
}

export async function stopReminderWorker() {
  if (timer) clearInterval(timer);
  timer = undefined;
  await activeRun;
}
