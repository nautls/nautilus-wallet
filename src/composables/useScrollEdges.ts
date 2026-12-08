import { MaybeRefOrGetter, ref, toValue, watch } from "vue";

/** Shadow cast down by whatever sits above scrolled content. */
export const TOP_EDGE_SHADOW =
  "shadow-sm dark:shadow-[0_1px_0_var(--border),0_4px_12px_-2px_rgb(0_0_0/0.6)]";

/** Shadow cast up by whatever sits below content that continues past it. */
export const BOTTOM_EDGE_SHADOW =
  "shadow-[0_-1px_3px_0_rgb(0_0_0/0.1),0_-1px_2px_-1px_rgb(0_0_0/0.1)] dark:shadow-[0_-1px_0_var(--border),0_-4px_12px_-2px_rgb(0_0_0/0.6)]";

// box-shadow can't be animated on the compositor, so a shadow transition repaints on the main
// thread for its whole duration, and Chrome holds back the overscroll bounce until it ends; these
// layers keep the shadow fixed and fade it with opacity, which the compositor animates alone
const SHADOW_LAYER =
  "after:pointer-events-none after:absolute after:inset-0 after:opacity-0 after:transition-opacity after:duration-200 data-shadow:after:opacity-100";

/** A top edge shadow on a positioned element, shown while it has `data-shadow`. */
export const TOP_SHADOW_LAYER = `${SHADOW_LAYER} after:shadow-sm dark:after:shadow-[0_1px_0_var(--border),0_4px_12px_-2px_rgb(0_0_0/0.6)]`;

/** A bottom edge shadow on a positioned element, shown while it has `data-shadow`. */
export const BOTTOM_SHADOW_LAYER = `${SHADOW_LAYER} after:shadow-[0_-1px_3px_0_rgb(0_0_0/0.1),0_-1px_2px_-1px_rgb(0_0_0/0.1)] dark:after:shadow-[0_-1px_0_var(--border),0_-4px_12px_-2px_rgb(0_0_0/0.6)]`;

/** Tracks whether a scroller has content hidden above or below its visible area. */
export function useScrollEdges(scroller: MaybeRefOrGetter<HTMLElement | null | undefined>) {
  const above = ref(false);
  const below = ref(false);

  watch(
    () => toValue(scroller),
    (el, _, onCleanup) => {
      above.value = below.value = false;
      if (!el) return;

      const measure = () => {
        above.value = el.scrollTop > 0;
        below.value = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      };

      // content can grow without a scroll (late data, expanding sections), so its size is watched too
      const resizeObserver = new ResizeObserver(measure);
      const observeContent = () => {
        resizeObserver.disconnect();
        resizeObserver.observe(el);
        for (const child of el.children) resizeObserver.observe(child);
      };
      const mutationObserver = new MutationObserver(() => {
        observeContent();
        measure();
      });

      el.addEventListener("scroll", measure, { passive: true });
      mutationObserver.observe(el, { childList: true });
      observeContent();
      measure();

      onCleanup(() => {
        el.removeEventListener("scroll", measure);
        resizeObserver.disconnect();
        mutationObserver.disconnect();
      });
    },
    { immediate: true, flush: "post" }
  );

  return { above, below };
}
