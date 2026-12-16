-- Swish+ Pro: the coach plan's season pass (a one-off payment to 31 May) is
-- replaced by an annual subscription, so coach_access.plan is now monthly or
-- annual. Payments were never switched on in production and coach_access has
-- no rows, so nothing is moved; the check refuses 'season' from here on.
--
-- user_entitlements.plan already allows 'annual' (and keeps 'season', which
-- costs nothing to leave), so it is not touched.

alter table public.coach_access drop constraint if exists coach_access_plan_check;
alter table public.coach_access
  add constraint coach_access_plan_check check (plan in ('monthly', 'annual'));
