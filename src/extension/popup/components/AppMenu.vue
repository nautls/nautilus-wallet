<script setup lang="ts">
import { computed } from "vue";
import { usePreferredDark } from "@vueuse/core";
import {
  EllipsisVerticalIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  LockKeyholeIcon,
  LockKeyholeOpenIcon,
  MoonIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  SettingsIcon,
  SunIcon
} from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useAppStore } from "@/stores/appStore";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { UnlockSessionDialog } from "@/components/wallet";
import { browser, isPopup } from "@/common/browser";
import { log } from "@/common/logger";
import { extractErrorMessage } from "@/common/utils";
import { useProgrammaticDialog } from "@/composables/useProgrammaticDialog";
import { useUnlockSession } from "@/composables/useUnlockSession";
import { EXT_ENTRY_ROOT } from "@/constants/extension";
import { walletsDbService } from "@/database/walletsDbService";

const app = useAppStore();
const router = useRouter();
const { t } = useI18n();
const { toast } = useToast();
const { open: openUnlockDialog } = useProgrammaticDialog(UnlockSessionDialog);
const { active: unlocked, available: unlockAvailable } = useUnlockSession();

const isPopupView = isPopup();

const prefersDark = usePreferredDark();
const isDark = computed(() =>
  app.settings.colorMode === "auto" ? prefersDark.value : app.settings.colorMode === "dark"
);

function toggleColorMode() {
  app.settings.colorMode = isDark.value ? "light" : "dark";
}

async function toggleViewMode() {
  if (!browser) return;
  const viewMode = app.settings.extension.viewMode;

  if (import.meta.env.TARGET === "firefox") {
    app.settings.extension.viewMode = viewMode === "popup" ? "sidebar" : "popup";
    await browser.sidebarAction.toggle();

    if (viewMode === "popup") window.close();
    return;
  }

  if (isPopupView) {
    const currentWindow = await browser.windows.getCurrent();
    if (currentWindow?.id) {
      app.settings.extension.viewMode = "sidebar";
      chrome.sidePanel.open({ windowId: currentWindow.id });
      chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    } else {
      const url = browser.runtime.getURL(`${EXT_ENTRY_ROOT}/popup/index.html`);
      browser.tabs.create({ url, active: false });
    }
  } else {
    app.settings.extension.viewMode = "popup";
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  }

  window.close();
}

let openingDialog = false;

async function toggleSession() {
  if (!unlocked.value) {
    openingDialog = true;
    openUnlockDialog();
    return;
  }

  try {
    await walletsDbService.lock();
  } catch (e) {
    log.error(e);
    toast({ title: extractErrorMessage(e), variant: "destructive" });
  }
}

// focus would go back to the trigger after the dialog took it, blurring its input
function onCloseAutoFocus(event: Event) {
  if (openingDialog) event.preventDefault();
  openingDialog = false;
}

const actions = computed(() => [
  {
    id: "toggle-color-mode",
    label: isDark.value ? t("header.menu.lightMode") : t("header.menu.darkMode"),
    icon: isDark.value ? SunIcon : MoonIcon,
    run: toggleColorMode
  },
  {
    id: "toggle-balances",
    label: app.settings.hideBalances
      ? t("header.menu.showBalances")
      : t("header.menu.hideBalances"),
    icon: app.settings.hideBalances ? EyeIcon : EyeOffIcon,
    run: () => (app.settings.hideBalances = !app.settings.hideBalances)
  },
  {
    id: "toggle-view-mode",
    label: isPopupView ? t("header.menu.openSidePanel") : t("header.menu.openPopup"),
    icon: isPopupView ? PanelRightOpenIcon : PanelRightCloseIcon,
    run: toggleViewMode
  },
  ...(unlockAvailable.value
    ? [
        {
          id: "unlock-session",
          label: unlocked.value ? t("header.menu.lock") : t("header.menu.unlock"),
          icon: unlocked.value ? LockKeyholeOpenIcon : LockKeyholeIcon,
          run: toggleSession
        }
      ]
    : [])
]);

function goTo(name: string) {
  if (router.currentRoute.value.name !== name) router.push({ name });
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button
        data-app-menu
        variant="ghost"
        size="icon"
        class="-mr-2.5"
        :aria-label="t('header.menu.more')"
      >
        <EllipsisVerticalIcon />
      </Button>
    </DropdownMenuTrigger>

    <DropdownMenuContent class="w-52" @close-auto-focus="onCloseAutoFocus">
      <TooltipProvider :delay-duration="100">
        <div class="grid auto-cols-fr grid-flow-col gap-1">
          <Tooltip v-for="action in actions" :key="action.id">
            <TooltipTrigger as-child>
              <DropdownMenuItem
                :id="action.id"
                :data-unlock-session="action.id === 'unlock-session' || undefined"
                :aria-label="action.label"
                class="h-9 justify-center p-0"
                @select="action.run"
              >
                <component :is="action.icon" />
              </DropdownMenuItem>
            </TooltipTrigger>
            <TooltipContent side="top">{{ action.label }}</TooltipContent>
          </Tooltip>
        </div>
      </TooltipProvider>

      <DropdownMenuSeparator class="bg-border -mx-1 my-1 h-px" />

      <DropdownMenuItem data-menu="settings" @select="goTo('wallet-settings')">
        <SettingsIcon />
        {{ t("header.menu.settings") }}
      </DropdownMenuItem>
      <DropdownMenuItem data-menu="about" @select="goTo('about-nautilus')">
        <InfoIcon />
        {{ t("header.menu.about") }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
