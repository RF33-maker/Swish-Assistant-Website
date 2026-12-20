package com.swishassistant.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/**
 * The app's web view. Registers the app's own plugins, which live here rather
 * than in npm packages (the Android side of ios/App/App/AppViewController.swift).
 * Live Activities and the Team widget are iOS-only for now: their JS calls
 * reject on Android and the web code already treats that as "not available".
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PhotosPlugin.class);
        registerPlugin(DevicePlugin.class);
        super.onCreate(savedInstanceState);
        // Last run's theme until the page says which it is, so the opening never flashes white.
        DevicePlugin.applySaved(this);
    }
}
