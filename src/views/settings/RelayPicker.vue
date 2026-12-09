<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import type { Status } from "@hergmes/sdk";
import { CheckIcon, ChevronsUpDownIcon, Loader2Icon, PlusIcon, XIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from "@/components/ui/command";
import { InputBox, InputBoxTrigger } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getRelayStatus,
  isSupportedRelayVersion,
  RELAY_STATUS_TIMEOUT
} from "@/chains/ergo/services/hergmesService";
import { MAINNET } from "@/constants/ergo";
import { KNOWN_RELAYS } from "@/constants/settings";
import { isHttpUrl, isListedRelay, matchesRelay, sameRelay } from "@/common/relays";
import { cn } from "@/common/utils";

type Probe = { status?: Status; latency?: number; done: boolean };

const url = defineModel<string>({ required: true });
defineProps<{ label: string; pending?: boolean; saved?: boolean }>();

const app = useAppStore();
const { t } = useI18n();

const open = ref(false);
const search = ref("");
const probes = reactive(new Map<string, Probe>());
const probing = new Set<AbortController>();

const relays = computed(() => [
  ...KNOWN_RELAYS.map((url) => ({ url, custom: false })),
  ...app.settings.customRelays.map((url) => ({ url, custom: true }))
]);

const shownRelays = computed(() => relays.value.filter((r) => matchesRelay(r.url, search.value)));

const newRelay = computed(() => {
  const typed = search.value.trim();
  if (!isHttpUrl(typed) || isListedRelay(typed, app.settings.customRelays)) return undefined;
  return typed;
});

// relays added while the list is open, from this page or another, are checked too
watch([open, relays], ([isOpen], [wasOpen]) => {
  if (isOpen !== wasOpen) {
    search.value = "";
    for (const ctrl of probing) ctrl.abort();
    probing.clear();
    probes.clear();
  }

  if (isOpen) for (const { url } of relays.value) if (!probes.has(url)) probe(url);
});

async function probe(url: string) {
  const ctrl = new AbortController();
  let timer = setTimeout(() => ctrl.abort(), RELAY_STATUS_TIMEOUT);
  probing.add(ctrl);
  probes.set(url, { done: false });

  const result: Probe = { done: true };
  try {
    result.status = await getRelayStatus(url, ctrl.signal);
    if (probing.has(ctrl)) probes.set(url, { status: result.status, done: false });

    // the first request paid for DNS, TCP and TLS; the second only times the warm connection
    clearTimeout(timer);
    timer = setTimeout(() => ctrl.abort(), RELAY_STATUS_TIMEOUT);
    const start = performance.now();
    await getRelayStatus(url, ctrl.signal);
    result.latency = performance.now() - start;
  } catch {
    // unreachable, timed out, or the list was closed
  } finally {
    clearTimeout(timer);
  }

  if (probing.delete(ctrl)) probes.set(url, result);
}

/** What a relay's check is still waiting for, if anything. */
function probeStage(url: string): "status" | "latency" | undefined {
  const probe = probes.get(url);
  if (probe?.done) return;
  return probe?.status ? "latency" : "status";
}

/** Only relays whose check finished and found them usable can be picked from the list. */
function canPick(url: string) {
  const probe = probes.get(url);
  if (!probe?.done || !probe.status) return false;

  const { status } = probe;
  return (
    status.network === (MAINNET ? "mainnet" : "testnet") && isSupportedRelayVersion(status.version)
  );
}

function pills(url: string) {
  const probe = probes.get(url);
  if (!probe || probeStage(url) === "status") return [];

  const { status, latency } = probe;
  if (!status) return [{ label: t("settings.global.relayOffline"), tone: "destructive" }];

  const result = [];
  if (status.network !== (MAINNET ? "mainnet" : "testnet")) {
    result.push({ label: t("settings.global.relayWrongNetwork"), tone: "destructive" });
  }

  if (!isSupportedRelayVersion(status.version)) {
    result.push({ label: t("settings.global.relayOutdated"), tone: "destructive" });
  }

  result.push({ label: `v${status.version}`, tone: "muted" });

  if (!status.ready)
    result.push({ label: t("settings.global.relayStartingPill"), tone: "warning" });
  if (latency !== undefined) {
    result.push({
      label: t("settings.global.relayLatency", { ms: Math.round(latency) }),
      tone: "muted"
    });
  }

  return result;
}

/** The host is enough to tell relays apart; only a scheme other than https is worth showing. */
function displayUrl(url: string) {
  return url.replace(/^https:\/\//i, "").replace(/\/+$/, "");
}

function select(selected: string) {
  open.value = false;
  url.value = selected;
}

function selectListed(selected: string, event: Event) {
  if (canPick(selected)) return select(selected);
  event.preventDefault();
}

function isRemovable(relay: { url: string; custom: boolean }) {
  return relay.custom && !sameRelay(relay.url, app.settings.relayUrl);
}

function remove(removed: string) {
  app.settings.customRelays = app.settings.customRelays.filter((r) => r !== removed);
}

/** The remove button can't take focus from the search box, so Delete removes instead. */
function removeHighlighted(event: KeyboardEvent) {
  const input = event.target as HTMLInputElement;
  if (input.selectionStart !== input.value.length) return;

  const active = input.getAttribute("aria-activedescendant");
  const highlighted = active ? document.getElementById(active)?.dataset.relayUrl : undefined;
  const relay = relays.value.find((r) => r.url === highlighted);
  if (!relay || !isRemovable(relay)) return;

  event.preventDefault();
  remove(relay.url);
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverAnchor as-child>
      <InputBox :label="label" for="relay-url" class="cursor-pointer">
        <PopoverTrigger as-child>
          <InputBoxTrigger id="relay-url">
            <span :class="cn('truncate', !url && 'text-muted-foreground')">
              {{ url || t("settings.global.selectRelay") }}
            </span>
          </InputBoxTrigger>
        </PopoverTrigger>

        <template #end>
          <Loader2Icon v-if="pending" data-relay-checking class="size-4 animate-spin opacity-50" />
          <CheckIcon v-else-if="saved" data-relay-saved class="text-success size-4" />
          <ChevronsUpDownIcon v-else class="size-4 opacity-50" />
        </template>
      </InputBox>
    </PopoverAnchor>

    <PopoverContent class="w-(--reka-popover-trigger-width) p-0">
      <Command ignore-filter>
        <CommandInput
          id="relay-search"
          v-model="search"
          :placeholder="t('settings.global.searchOrEnterRelay')"
          @keydown="(e: KeyboardEvent) => e.key === 'Delete' && removeHighlighted(e)"
        />
        <p
          v-if="!newRelay && !shownRelays.length"
          class="text-muted-foreground px-2 py-6 text-center text-sm"
        >
          {{ t("settings.global.noRelays") }}
        </p>
        <CommandList class="max-h-60">
          <CommandGroup v-if="newRelay">
            <CommandItem
              id="relay-add"
              :value="newRelay"
              :text-value="newRelay"
              class="gap-2"
              @select="select(newRelay)"
            >
              <PlusIcon class="size-4 shrink-0" />
              <span class="min-w-0 truncate">{{
                t("settings.global.useRelay", { url: newRelay })
              }}</span>
            </CommandItem>
          </CommandGroup>

          <CommandGroup>
            <CommandItem
              v-for="relay in shownRelays"
              :key="relay.url"
              :value="relay.url"
              :text-value="relay.url"
              :data-relay-url="relay.url"
              :title="relay.url"
              :aria-keyshortcuts="isRemovable(relay) ? 'Delete' : undefined"
              class="gap-2"
              @select="(e: Event) => selectListed(relay.url, e)"
            >
              <span class="flex min-w-0 grow flex-col gap-1">
                <span class="truncate">{{ displayUrl(relay.url) }}</span>
                <span
                  class="text-muted-foreground flex h-4 flex-wrap items-center gap-x-2 gap-y-1 overflow-hidden text-xs leading-4"
                >
                  <template v-if="probeStage(relay.url) === 'status'">
                    <Skeleton data-relay-probing class="h-3 w-10" />
                    <Skeleton class="h-3 w-8" />
                  </template>
                  <span
                    v-for="pill in pills(relay.url)"
                    :key="pill.label"
                    data-relay-pill
                    :class="
                      cn(
                        'whitespace-nowrap tabular-nums',
                        pill.tone !== 'muted' &&
                          '-mx-0.5 rounded-full px-1.5 py-0.5 text-[0.65rem] leading-none font-semibold',
                        pill.tone === 'destructive' && 'text-destructive bg-destructive/10',
                        pill.tone === 'warning' && 'text-warning bg-warning/10'
                      )
                    "
                  >
                    {{ pill.label }}
                  </span>
                  <Skeleton v-if="probeStage(relay.url) === 'latency'" class="h-3 w-8" />
                </span>
              </span>

              <span class="flex size-6 shrink-0 items-center justify-center">
                <CheckIcon
                  v-if="sameRelay(relay.url, app.settings.relayUrl)"
                  data-relay-current
                  class="size-4"
                />
                <Button
                  v-else-if="isRemovable(relay)"
                  variant="ghost"
                  size="icon-xs"
                  class="text-muted-foreground hover:text-foreground"
                  data-remove-relay
                  :aria-label="t('settings.global.removeRelay')"
                  :title="t('settings.global.removeRelay')"
                  @click.stop="remove(relay.url)"
                  @keydown.stop
                >
                  <XIcon />
                </Button>
              </span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>
</template>
