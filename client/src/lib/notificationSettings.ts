import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";

/**
 * How much a signed-in user wants to be notified about the teams and players
 * they follow (public.notification_settings,
 * supabase/migrations/20261116_notification_settings.sql). Chosen on
 * /notifications and stored per account, so it follows them across devices.
 *
 * This only records the choice. Whatever sends notifications reads it with
 * user_follows, and checks Swish+ at send time: 'in_depth' from someone
 * without Swish+ is sent as 'scores'.
 */

export type NotificationLevel = "off" | "scores" | "in_depth";

export interface NotificationSettings {
  level: NotificationLevel;
  /** Also when a followed team's game starts. Free. */
  tip_off: boolean;
  /** Also every final score in the leagues they follow, not just their teams and players. Free. */
  leagues: boolean;
  /** The Swish+ extras they want, by key (IN_DEPTH_OPTIONS). */
  in_depth: string[];
}

/** What someone who has never opened the screen gets. Matches the table's defaults. */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  level: "scores",
  tip_off: false,
  leagues: false,
  in_depth: [],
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
        .select("level, tip_off, leagues, in_depth")
        .eq("user_id", user!.id)
        .maybeSingle();
      if (tableMissing(error)) return DEFAULT_NOTIFICATION_SETTINGS;
      if (error) throw error;
      return data ? { ...DEFAULT_NOTIFICATION_SETTINGS, ...(data as Partial<NotificationSettings>) } : DEFAULT_NOTIFICATION_SETTINGS;
    },
  });
}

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

  /** Change some fields; the rest stay as they are. */
  const save = (patch: Partial<NotificationSettings>, options?: { onError?: () => void }) => {
    const current = queryClient.getQueryData<NotificationSettings>(key) ?? DEFAULT_NOTIFICATION_SETTINGS;
    mutation.mutate({ ...current, ...patch }, { onError: options?.onError });
  };

  return { save, isPending: mutation.isPending };
}
