<script setup lang="ts">
import { nextTick, ref, useTemplateRef, watch } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { useDonationCelebration } from "@/composables/useDonationCelebration";

interface Bubble {
  id: number;
  x: number;
  y: number;
  size: number;
  delay: number;
  drift: number;
  rise: number;
}

const PORTHOLE_MS = 320;
const CRUISE_MS = 2400;
const BUBBLE_MS = 1000;
const BUBBLE_EVERY_MS = 110;
const SUB_WIDTH = 176;
const SUB_HEIGHT = 48;
const RIVETS = 16;

const specks = Array.from({ length: 14 }, (_, i) => ({
  id: i,
  left: `${8 + Math.random() * 84}%`,
  top: `${8 + Math.random() * 84}%`,
  size: `${1 + Math.random() * 1.5}px`,
  drift: 10 + Math.random() * 20
}));

const { plays } = useDonationCelebration();
const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

const porthole = useTemplateRef("porthole");
const sea = useTemplateRef("sea");
const submarine = useTemplateRef("submarine");
const hull = useTemplateRef("hull");
const propeller = useTemplateRef("propeller");
const bubbleEls = useTemplateRef<HTMLElement[]>("bubbleEls");
const speckEls = useTemplateRef<HTMLElement[]>("speckEls");

const playing = ref(false);
const bubbles = ref<Bubble[]>([]);

watch(plays, async () => {
  if (reducedMotion.value || playing.value) return;

  playing.value = true;
  await nextTick();
  try {
    await play();
  } finally {
    playing.value = false;
    bubbles.value = [];
  }
});

async function play() {
  if (!porthole.value || !sea.value || !submarine.value || !hull.value || !propeller.value) return;

  const cruiseStart = PORTHOLE_MS * 0.6;
  const closeStart = cruiseStart + CRUISE_MS;
  const total = closeStart + PORTHOLE_MS;

  // the bulkhead is the porthole's own shadow, so scaling the porthole up pushes it off screen
  const frame = porthole.value.animate(
    [
      { transform: "scale(3)", opacity: 0, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" },
      { transform: "scale(1)", opacity: 1, offset: PORTHOLE_MS / total },
      {
        transform: "scale(1)",
        opacity: 1,
        offset: closeStart / total,
        easing: "ease-in"
      },
      { transform: "scale(3)", opacity: 0 }
    ],
    { duration: total, fill: "both" }
  );

  const { clientWidth: width, clientHeight: height } = sea.value;
  const from = { x: -SUB_WIDTH - 8, y: height * 0.54 - SUB_HEIGHT / 2 };
  const to = { x: width + 8, y: height * 0.42 - SUB_HEIGHT / 2 };
  const at = (t: number) => ({
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t
  });

  // the wake trails from the propeller at the stern, only where it can be seen
  bubbles.value = Array.from({ length: Math.floor(CRUISE_MS / BUBBLE_EVERY_MS) }, (_, i) => {
    const elapsed = i * BUBBLE_EVERY_MS;
    const { x, y } = at(elapsed / CRUISE_MS);
    return {
      id: i,
      x: x - 2 + Math.random() * 4,
      y: y + SUB_HEIGHT / 2 - 3 + Math.random() * 6,
      size: 3 + Math.random() * 5,
      delay: cruiseStart + elapsed,
      drift: -6 - Math.random() * 14,
      rise: 24 + Math.random() * 30
    };
  }).filter((bubble) => bubble.x > 0 && bubble.x < width);
  await nextTick();

  const travel = submarine.value.animate(
    [
      { transform: `translate(${from.x}px, ${from.y}px)` },
      { transform: `translate(${to.x}px, ${to.y}px)` }
    ],
    { duration: CRUISE_MS, delay: cruiseStart, fill: "both" }
  );
  hull.value.animate(
    [
      { transform: "translateY(-3px) rotate(-1.5deg)" },
      { transform: "translateY(3px) rotate(1deg)" }
    ],
    {
      duration: CRUISE_MS / 3,
      delay: cruiseStart,
      iterations: 3,
      direction: "alternate",
      easing: "ease-in-out"
    }
  );
  propeller.value.animate([{ transform: "scaleY(1)" }, { transform: "scaleY(0.15)" }], {
    duration: 90,
    iterations: Math.ceil(total / 90),
    direction: "alternate"
  });
  (speckEls.value ?? []).forEach((el, i) =>
    el.animate(
      [{ transform: "translateY(0)" }, { transform: `translateY(-${specks[i].drift}px)` }],
      {
        duration: total,
        easing: "linear"
      }
    )
  );

  const rising = (bubbleEls.value ?? []).map((el, i) => {
    const bubble = bubbles.value[i];
    const end = `translate(${bubble.x + bubble.drift}px, ${bubble.y - bubble.rise}px)`;
    return el.animate(
      [
        { transform: `translate(${bubble.x}px, ${bubble.y}px) scale(0.3)`, opacity: 0 },
        { opacity: 0.85, offset: 0.15 },
        { transform: `${end} scale(1)`, opacity: 0 }
      ],
      { duration: BUBBLE_MS, delay: bubble.delay, easing: "ease-out", fill: "both" }
    ).finished;
  });

  await Promise.allSettled([frame.finished, travel.finished, ...rising]);
}
</script>

<template>
  <div
    v-if="playing"
    data-donation-celebration
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 z-60 flex items-center justify-center overflow-hidden [--bulkhead:color-mix(in_oklab,var(--brass)_22%,oklch(0.2_0.02_240))]"
  >
    <div ref="porthole" class="relative size-70 shrink-0 rounded-full opacity-0">
      <div class="absolute -inset-3 rounded-full shadow-[0_0_0_100vmax_var(--bulkhead)]" />

      <div
        ref="sea"
        class="from-sea absolute inset-0 overflow-hidden rounded-full bg-linear-to-b to-[oklch(0.22_0.06_245)]"
      >
        <div
          class="absolute -top-6 left-1/4 h-3/4 w-10 -rotate-12 bg-linear-to-b from-white/25 to-transparent blur-sm"
        />
        <div
          class="absolute -top-6 left-1/2 h-2/3 w-6 rotate-6 bg-linear-to-b from-white/20 to-transparent blur-sm"
        />
        <span
          v-for="speck in specks"
          ref="speckEls"
          :key="speck.id"
          class="absolute rounded-full bg-white/40"
          :style="{ left: speck.left, top: speck.top, width: speck.size, height: speck.size }"
        />
        <span
          v-for="bubble in bubbles"
          ref="bubbleEls"
          :key="bubble.id"
          class="absolute top-0 left-0 rounded-full border border-white/60 bg-white/15 opacity-0"
          :style="{ width: `${bubble.size}px`, height: `${bubble.size}px` }"
        />

        <div ref="submarine" class="absolute top-0 left-0 h-12 w-44 will-change-transform">
          <svg ref="hull" viewBox="0 0 160 44" class="size-full overflow-visible">
            <defs>
              <linearGradient id="donation-hull" x1="0" x2="0" y1="0" y2="1">
                <stop
                  offset="0.2"
                  style="stop-color: color-mix(in oklab, var(--brass) 70%, black)"
                />
                <stop
                  offset="0.55"
                  style="stop-color: color-mix(in oklab, var(--brass) 45%, black)"
                />
                <stop offset="1" style="stop-color: color-mix(in oklab, var(--brass) 18%, black)" />
              </linearGradient>
              <radialGradient id="donation-window">
                <stop offset="0" stop-color="oklch(0.97 0.06 95)" />
                <stop offset="1" stop-color="var(--brass)" />
              </radialGradient>
              <radialGradient id="donation-lantern-glow">
                <stop offset="0" stop-color="oklch(0.97 0.06 95)" stop-opacity="0.55" />
                <stop offset="1" stop-color="oklch(0.97 0.06 95)" stop-opacity="0" />
              </radialGradient>
              <linearGradient id="donation-searchlight" x1="0" x2="1">
                <stop offset="0" stop-color="oklch(0.95 0.08 90)" stop-opacity="0.6" />
                <stop offset="0.4" stop-color="oklch(0.95 0.08 90)" stop-opacity="0.2" />
                <stop offset="1" stop-color="oklch(0.95 0.08 90)" stop-opacity="0" />
              </linearGradient>
              <clipPath id="donation-hull-clip">
                <path
                  d="M10 22 C24 13 60 12.5 100 13 C120 13.5 136 16.5 148 21 L148 23 C136 27.5 120 30.5 100 31 C60 31.5 24 31 10 22 Z"
                />
              </clipPath>
            </defs>

            <path d="M107 6 L195 -13 L195 28.5 L103 10 Z" fill="url(#donation-searchlight)" />
            <circle cx="105" cy="8.5" r="9" fill="url(#donation-lantern-glow)" />

            <g style="fill: color-mix(in oklab, var(--brass) 35%, black)">
              <path d="M17 17.5 L9 10 L6.5 10 L12 19.5 Z" />
              <path d="M17 26.5 L9 34 L6.5 34 L12 24.5 Z" />
            </g>
            <path d="M3 22 H12" class="stroke-brass" stroke-width="1.2" />
            <ellipse
              ref="propeller"
              cx="5"
              cy="22"
              rx="1.4"
              ry="7.5"
              class="fill-brass origin-[5px_22px]"
            />

            <path
              d="M10 22 C24 13 60 12.5 100 13 C120 13.5 136 16.5 148 21 L148 23 C136 27.5 120 30.5 100 31 C60 31.5 24 31 10 22 Z"
              fill="url(#donation-hull)"
            />
            <path d="M145 20.2 L158 22 L145 23.8 Z" class="fill-brass" />
            <path
              d="M145 22 L158 22"
              style="stroke: color-mix(in oklab, var(--brass) 55%, black)"
              stroke-width="0.6"
            />

            <g clip-path="url(#donation-hull-clip)">
              <g fill="none" stroke="black" stroke-opacity="0.3" stroke-width="0.5">
                <path d="M24 17.1 Q26 22 24 26.9" />
                <path d="M36 15.1 Q38 22 36 28.9" />
                <path d="M50 13.9 Q52 22 50 30.1" />
                <path d="M118 14.5 Q120 22 118 29.5" />
                <path d="M132 16.75 Q134 22 132 27.25" />
              </g>
              <path
                d="M20 18 C32 15 70 14.2 118 15"
                fill="none"
                stroke="white"
                stroke-opacity="0.3"
                stroke-width="0.8"
                stroke-linecap="round"
              />
              <path
                d="M18.8 23.12 L22.5 24.18 L26.7 25.10 L31.2 25.90 L36.1 26.57 L41.3 27.12 L46.9 27.57 L52.7 27.92 L58.8 28.18 L65.1 28.37 L71.6 28.48 L78.3 28.53 L85.2 28.53 L92.2 28.48 L99.4 28.41 L104.7 28.23 L109.8 27.93 L114.7 27.52 L119.3 27.00 L123.8 26.38 L128.1 25.67 L132.2 24.86 L136.0 23.96 L139.1 23.15"
                fill="none"
                class="stroke-brass"
                stroke-width="1"
                stroke-linecap="round"
                stroke-dasharray="0 3.5"
                opacity="0.7"
              />
            </g>

            <path
              d="M44 14.63 L48 10.4 L114 10.4 L118 14.82 L114 14.40 L110.7 14.13 L106.2 13.84 L100.3 13.61 L93.7 13.53 L86.7 13.48 L79.7 13.47 L73.0 13.51 L66.4 13.61 L60.0 13.77 L53.8 14.02 L49.8 14.23 L46.0 14.48 Z"
              style="fill: color-mix(in oklab, var(--brass) 55%, black)"
            />
            <path d="M48 10.4 H114" class="stroke-brass" stroke-width="0.5" opacity="0.8" />
            <path
              d="M80 10.4 L81.5 5 L90 5 L91.5 10.4 Z"
              style="fill: color-mix(in oklab, var(--brass) 50%, black)"
            />
            <g fill="url(#donation-window)">
              <rect x="82.5" y="6.3" width="1.8" height="2.2" rx="0.4" />
              <rect x="85" y="6.3" width="1.8" height="2.2" rx="0.4" />
              <rect x="87.5" y="6.3" width="1.8" height="2.2" rx="0.4" />
            </g>
            <path d="M100 10.4 A5 5 0 0 1 110 10.4 Z" fill="url(#donation-window)" />
            <path
              d="M100 10.4 A5 5 0 0 1 110 10.4"
              fill="none"
              class="stroke-brass"
              stroke-width="0.8"
            />

            <g fill="url(#donation-window)" class="stroke-brass">
              <ellipse cx="72.5" cy="21" rx="5.2" ry="4" stroke-width="1.2" />
              <circle
                v-for="x in [39.5, 47.5, 55.5, 89.5, 97.5, 105.5, 113.5]"
                :key="x"
                :cx="x"
                cy="21"
                r="1.8"
                stroke-width="0.8"
              />
            </g>
          </svg>
        </div>

        <div class="absolute inset-0 rounded-full shadow-[inset_0_0_36px_rgb(0_0_0/0.55)]" />
        <svg viewBox="0 0 100 100" class="absolute inset-4 blur-[1px]">
          <path
            d="M6.8 65.7 A46 46 0 0 1 65.7 6.8"
            fill="none"
            stroke="white"
            stroke-opacity="0.22"
            stroke-width="1.4"
            stroke-linecap="round"
          />
        </svg>
      </div>

      <div
        class="border-brass absolute -inset-3 rounded-full border-12 shadow-[0_0_0_2px_var(--bulkhead),inset_0_0_0_1px_rgb(0_0_0/0.25),0_6px_16px_rgb(0_0_0/0.5)]"
      />
      <span
        v-for="i in RIVETS"
        :key="i"
        class="absolute top-1/2 left-1/2 -mt-0.75 -ml-0.75 size-1.5 rounded-full bg-[color-mix(in_oklab,var(--brass)_45%,black)]"
        :style="{ transform: `rotate(${(i * 360) / RIVETS}deg) translateY(-146px)` }"
      />
    </div>
  </div>
</template>
