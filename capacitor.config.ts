import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.swishassistant.app",
  appName: "Swish Assistant",
  webDir: "dist",
  plugins: {
    // The site's API sends no CORS headers, so requests go through native HTTP.
    CapacitorHttp: { enabled: true },
  },
};

export default config;
