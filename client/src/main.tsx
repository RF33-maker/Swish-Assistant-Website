import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { ThemeProvider } from "next-themes";
import { installNativeApp } from "@/lib/nativeApp";
import { installPush } from "@/lib/push";
import { installUsage } from "@/lib/usage";

installNativeApp();
installUsage();
installPush();

const rootElement = document.getElementById("root")!;
rootElement.replaceChildren();

createRoot(rootElement).render(
  <ThemeProvider attribute="class">
    <App />
  </ThemeProvider>
);
