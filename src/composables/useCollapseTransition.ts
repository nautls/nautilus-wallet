import { useMediaQuery } from "@vueuse/core";

const ENTER: KeyframeAnimationOptions = { duration: 220, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };
const LEAVE: KeyframeAnimationOptions = { duration: 280, easing: "ease-in-out" };

type Frames = { open: Keyframe; closed: Keyframe };

/**
 * `TransitionGroup` hooks (with `:css="false"`) that open entering elements to their height and
 * close leaving ones, so what follows slides instead of jumping. Margins are animated along, as
 * the space they keep would otherwise jump when the element is removed.
 */
export function useCollapseTransition() {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  function frames(el: HTMLElement): Frames {
    const style = getComputedStyle(el);
    return {
      open: {
        height: `${el.offsetHeight}px`,
        paddingTop: style.paddingTop,
        paddingBottom: style.paddingBottom,
        marginTop: style.marginTop,
        marginBottom: style.marginBottom
      },
      closed: {
        height: "0px",
        paddingTop: "0px",
        paddingBottom: "0px",
        marginTop: "0px",
        marginBottom: "0px"
      }
    };
  }

  function animate(
    el: Element,
    keyframes: (frames: Frames) => Keyframe[],
    options: KeyframeAnimationOptions,
    done: () => void
  ) {
    if (reducedMotion.value) return done();

    const node = el as HTMLElement;
    const animation = node.animate(keyframes(frames(node)), options);
    node.style.overflow = "hidden";
    animation.onfinish = animation.oncancel = () => {
      node.style.overflow = "";
      done();
    };
  }

  function enter(el: Element, done: () => void) {
    animate(
      el,
      ({ open, closed }) => [
        { ...closed, opacity: 0 },
        { ...open, opacity: 1 }
      ],
      ENTER,
      done
    );
  }

  function leave(el: Element, done: () => void) {
    animate(
      el,
      ({ open, closed }) => [
        { ...open, opacity: 1 },
        { ...open, opacity: 0, offset: 0.4 },
        { ...closed, opacity: 0 }
      ],
      LEAVE,
      done
    );
  }

  return { enter, leave, reducedMotion };
}
