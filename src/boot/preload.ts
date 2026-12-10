import type { InjectionKey } from "vue";
import type { Settings } from "@/stores/appStore";

/** Read before mount so the first render uses stored values instead of defaults. */
export const PRELOADED_SETTINGS: InjectionKey<Settings> = Symbol("preloaded-settings");

/** Features the user has seen, read before mount so a feature isn't flagged as new for a moment. */
export const PRELOADED_SEEN_FEATURES: InjectionKey<string[]> = Symbol("preloaded-seen-features");
