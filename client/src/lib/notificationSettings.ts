import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { DEFAULT_FOLLOWING_ALERTS, DEFAULT_LEAGUE_ALERTS, type AlertScope } from "@shared/notificationAlerts";

/**
 * What a signed-in user wants to be notified about
 * (public.notification_settings, supabase/migrations/20261116_notification_settings.sql).
 * Chosen on /notifications and stored per account, so it follows them across
 * devices. The alert keys are in shared/notificationAlerts.ts.
 *
 * This only records the choice. Whatever sends notifications reads it with
 * user_follows, and checks Swish+ at send time (alertsToSend).
 */

export interface NotificationSettings {
  /** False pauses everything without losing the picks. */
  enabled: boolean;
  /** Alerts for the teams and players they follow. */
  following: string[];
  /** Alerts for every game in the leagues in league_keys. */
  leagues: string[];
  /** Leagues with whole-league coverage, by league follow key (lib/leagueKeys.ts). */
  league_keys: string[];
}

/** What someone who has never opened the screen gets. Matches the table's defaults. */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  following: DEFAULT_FOLLOWING_ALERTS,
  leagues: DEFAULT_LEAGUE_ALERTS,
  league_keys: [],
};

const settingsKey = (userId: string | undefined) => ["notification-settings", userId] as const;

// Until the migration is applied the table is missing: show the defaults, and saving fails.
const tableMissing = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "42P01" || error.code === "PGRST205" || /notification_settings/.test(error.message || ""));

export function useNotificationSettings() {
  const { user } = useAuth();
  return useQuery({
    queryKey: settingsKey(user?.id),
    enabled: !!user,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<NotificationSettings> => {
      const { data, error } = await supabase
        .from("notification_settings")
        .select("enabled, following, leagues, league_keys")
        .eq("user_id", user!.id)
        .maybeSingle();
      if (tableMissing(error)) return DEFAULT_NOTIFICATION_SETTINGS;
      if (error) throw error;
      return data ? { ...DEFAULT_NOTIFICATION_SETTINGS, ...(data as Partial<NotificationSettings>) } : DEFAULT_NOTIFICATION_SETTINGS;
    },
  });
}

const withOrWithout = (list: string[], item: string, on: boolean) =>
  on ? Array.from(new Set([...list, item])) : list.filter((x) => x !== item);

/**
 * Saves a change straight away, showing it before the save lands and undoing
 * it if the save fails. Each save writes the whole row, so the first change
 * creates it.
 */
export function useSaveNotificationSettings() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = settingsKey(user?.id);

  const mutation = useMutation({
    mutationFn: async (next: NotificationSettings) => {
      if (!user) throw new Error("Sign in to choose your notifications");
      const { error } = await supabase
        .from("notification_settings")
        .upsert({ user_id: user.id, ...next, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
      if (error) throw error;
    },
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<NotificationSettings>(key);
      queryClient.setQueryData<NotificationSettings>(key, next);
      return { previous };
    },
    onError: (_err, _next, context) => {
      queryClient.setQueryData(key, context?.previous);
    },
  });

  const current = () => queryClient.getQueryData<NotificationSettings>(key) ?? DEFAULT_NOTIFICATION_SETTINGS;

  /** Change some fields; the rest stay as they are. */
  const save = (patch: Partial<NotificationSettings>, options?: { onError?: () => void }) => {
    mutation.mutate({ ...current(), ...patch }, { onError: options?.onError });
  };

  /** One alert on or off for one scope. */
  const setAlert = (scope: AlertScope, alert: string, on: boolean, options?: { onError?: () => void }) =>
    save({ [scope]: withOrWithout(current()[scope], alert, on) }, options);

  /** One league in or out of whole-league coverage. */
  const setLeague = (leagueKey: string, on: boolean, options?: { onError?: () => void }) =>
    save({ league_keys: withOrWithout(current().league_keys, leagueKey, on) }, options);

  return { save, setAlert, setLeague };
}
