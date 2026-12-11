import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.swishassistant.app",
  appName: "Swish Assistant",
  webDir: "dist",
  plugins: {
    // The site's API sends no CORS headers, so requests go through native HTTP.
    CapacitorHttp: { enabled: true },
    // Typing shrinks the page rather than sliding it up under the status bar.
    Keyboard: { resize: "native" },
    // An alert that arrives while the app is open still shows as a banner.
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
  },
};

export default config;
