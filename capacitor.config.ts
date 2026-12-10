import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.apihub.client",
  appName: "API Hub",
  webDir: "ui",
  server: {
    androidScheme: "https"
  }
};

export default config;
