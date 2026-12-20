import { lazyWithReload } from "@/lib/lazyWithReload";

/** The Ask panel brings a Markdown renderer with it, so it loads when first needed. */
export const AskSwishPanel = lazyWithReload(() => import("./AskSwishPanel"));
