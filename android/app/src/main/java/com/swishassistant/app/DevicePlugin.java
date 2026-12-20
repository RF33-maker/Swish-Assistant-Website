package com.swishassistant.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Small things the web code can't find out for itself (Android side of DevicePlugin in AppViewController.swift). */
@CapacitorPlugin(name = "Device")
public class DevicePlugin extends Plugin {
    private static final String PREFS = "swish";
    private static final String KEY = "appAppearance";
    // The page's own background (--ch-bg), so nothing shows at the edges.
    private static final int DARK = Color.rgb(8, 9, 11);
    private static final int LIGHT = Color.rgb(245, 246, 248);

    /** Firebase has no sandbox: every Android token is a production one. */
    @PluginMethod
    public void pushEnvironment(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("environment", "production");
        call.resolve(ret);
    }

    /**
     * Whether this build has Firebase (android/app/google-services.json). Without
     * it, registering for push crashes the app, so the web code asks first.
     */
    @PluginMethod
    public void pushAvailable(PluginCall call) {
        Context ctx = getContext();
        int id = ctx.getResources().getIdentifier("google_app_id", "string", ctx.getPackageName());
        JSObject ret = new JSObject();
        ret.put("available", id != 0);
        call.resolve(ret);
    }

    /** Opens the app's notification settings (Android 8+), or its app info page. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Context ctx = getContext();
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
        } else {
            intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.getPackageName(), null));
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
        call.resolve();
    }

    /** The app's own light or dark theme, which can differ from the phone's. Kept for the next launch. */
    @PluginMethod
    public void setAppearance(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, dark ? "dark" : "light").apply();
        getActivity().runOnUiThread(() -> {
            apply(getActivity(), dark);
            call.resolve();
        });
    }

    static void applySaved(Activity activity) {
        SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String saved = prefs.getString(KEY, null);
        if (saved != null) apply(activity, saved.equals("dark"));
    }

    /** Window background (what shows while the keyboard opens) and the navigation bar's icon colour. */
    static void apply(Activity activity, boolean dark) {
        Window window = activity.getWindow();
        int colour = dark ? DARK : LIGHT;
        window.getDecorView().setBackgroundColor(colour);
        View content = activity.findViewById(android.R.id.content);
        if (content != null) content.setBackgroundColor(colour);
        WindowInsetsControllerCompat insets = WindowCompat.getInsetsController(window, window.getDecorView());
        insets.setAppearanceLightNavigationBars(!dark);
    }
}
