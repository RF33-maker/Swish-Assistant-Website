-- The Pick'em reminder switch (shared/notificationAlerts.ts, key
-- 'pickem_reminder'): one alert on Monday mornings when the week's picks open,
-- sent by runPickemReminder in server/pushAlerts.ts.
--
-- It is on unless someone turns it off, and the switch is stored like the
-- others, as a key in notification_settings.following. So:
--   1. new rows get it by default;
--   2. rows saved before the switch existed get it added once, here.
-- Turning it off later removes the key, and nothing adds it back.
--
-- No new table: "one per person per week" uses push_alert_log, with event_key
-- 'pickem_reminder:<Monday's date>' and game_key 'week:<Monday's date>'.
--
-- Not applied yet: needs the user's OK. Until it is, people who saved their
-- notification settings before this switch existed won't get the reminder;
-- people with no row get it through the defaults in code.

alter table public.notification_settings
  alter column following set default '{final,halftime,top_performer,double_double,pickem_reminder}';

update public.notification_settings
set following = array_append(following, 'pickem_reminder'),
    updated_at = now()
where not ('pickem_reminder' = any (following));
