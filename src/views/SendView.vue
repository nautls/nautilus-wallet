<script setup lang="ts">
import SubpageHeader from "@/components/SubpageHeader.vue";
import { computed, h, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { isEmpty } from "@fleet-sdk/common";
import { mergeRegles, useRegle } from "@regle/core";
import { required, withMessage } from "@regle/rules";
import {
  CheckCheckIcon,
  EyeOffIcon,
  FlameIcon,
  ShieldAlertIcon,
  UserPlusIcon,
  XIcon
} from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { AssetBalance, useWalletStore } from "@/stores/walletStore";
import { AssetInput, AssetSelect } from "@/components/asset";
import ActionFooter from "@/components/ActionFooter.vue";
import { AddressInput } from "@/components/address";
import {
  TransactionFeeConfig,
  TransactionSignDialog,
  TxActionButton
} from "@/components/transaction";
import { Button } from "@/components/ui/button";
import { CommandItem, CommandSeparator } from "@/components/ui/command";
import { Form, FormField } from "@/components/ui/form";
import ScrollArea from "@/components/ui/scroll-area/ScrollArea.vue";
import { ToastAction, useToast } from "@/components/ui/toast";
import { validateAddress } from "@/chains/ergo/addresses";
import type { NameResolution } from "@/chains/ergo/services/nameService";
import {
  createP2PTransaction,
  estimateRecipientBoxValue,
  SAFE_MAX_CHANGE_TOKEN_LIMIT,
  TxRecipient
} from "@/chains/ergo/transaction/builder";
import { BigNumber, bn, decimalize } from "@/common/bigNumber";
import { isErg } from "@/common/utils";
import { useTxReady } from "@/composables/useWalletBoxes";
import { useCollapseTransition } from "@/composables/useCollapseTransition";
import { useProgrammaticDialog } from "@/composables/useProgrammaticDialog";
import { isDonation, useDonationCelebration } from "@/composables/useDonationCelebration";
import { useCollectChildValidations } from "@/composables/useValidationScope";
import { ERG_DECIMALS, ERG_TOKEN_ID, MIN_BOX_VALUE, SAFE_MIN_FEE_VALUE } from "@/constants/ergo";
import { FeeSettings } from "@/types/internal";

type Recipient = TxRecipient & { id: number; resolution?: NameResolution };
type AddressInputInstance = { resolve(): Promise<void> };
type AssetSelectInstance = { close(): void; clearSearch(): void };
type AssetInputInstance = { focus(): void };
type BlacklistName = "scam" | "nsfw";

const BLACKLISTS: BlacklistName[] = ["scam", "nsfw"];
const BLACKLIST_ICONS = { scam: ShieldAlertIcon, nsfw: EyeOffIcon };

const INITIAL_FEE_VAL = decimalize(bn(SAFE_MIN_FEE_VALUE), ERG_DECIMALS);
const MIN_BOX_VAL = decimalize(bn(MIN_BOX_VALUE), ERG_DECIMALS);

const wallet = useWalletStore();
const assets = useAssetsStore();
const app = useAppStore();
const route = useRoute();

const { t } = useI18n();
const celebration = useDonationCelebration();
const DONATION_MOTTO = "Mobilis in mobili"; // the Nautilus's Latin motto in Verne's novel, the same in every language
const { open: openTransactionSignDialog } = useProgrammaticDialog(TransactionSignDialog);
const txReady = useTxReady();
const { toast } = useToast();
const collapse = useCollapseTransition();

const addressInputs = new Map<number, AddressInputInstance>();
const assetSelectors = new Map<number, AssetSelectInstance>();
const assetInputs = new Map<string, AssetInputInstance>();
const recipients = ref<Recipient[]>([]);
const fee = ref<FeeSettings>({ tokenId: ERG_TOKEN_ID, value: INITIAL_FEE_VAL });
let nextRecipientId = 0;
/** While set, recipients can't be edited, so the names being resolved are the ones sent to. */
const submitting = ref(false);
let unmounted = false;
/** Off while the form fills in or resets, which the user didn't do row by row. */
let animateRows = false;
let dismissUndo: (() => void) | undefined;
/** The restored row about to enter, which scrolls to its top instead of to the add buttons. */
let restoredId: number | undefined;
const actionsRow = useTemplateRef<HTMLElement>("actions");

const { r$ } = useRegle(
  { recipients },
  {
    recipients: {
      $each: (item) => ({
        assets: {
          required: withMessage(required, () =>
            item.value.burn
              ? t("transaction.send.noSelectedTokensToBurnError")
              : t("transaction.send.noSelectedAssetsError")
          )
        }
      })
    }
  },
  { autoDirty: false }
);

// collects child components validations, like addresses, asset amounts and fee settings
const { r$: children$ } = useCollectChildValidations();
const form$ = mergeRegles({ r$, children$ });

onUnmounted(() => {
  unmounted = true;
  dismissUndo?.();
});

onMounted(async () => {
  const address = typeof route.query.recipient === "string" ? route.query.recipient : "";
  recipients.value.push(createRecipient(address));
  await nextTick();
  animateRows = true;
});

const selectedTotals = computed(() => {
  const totals = new Map<string, BigNumber>();
  for (const recipient of recipients.value) {
    for (const item of recipient.assets) {
      const total = totals.get(item.asset.tokenId) ?? bn(0);
      totals.set(item.asset.tokenId, item.amount ? total.plus(item.amount) : total);
    }
  }

  return totals;
});

const addressRecipients = computed(() => recipients.value.filter((r) => !r.burn));
const burnRow = computed(() => recipients.value.find((r) => r.burn));
const isBurnOnly = computed(() => isEmpty(addressRecipients.value));

const unselected = computed(() =>
  wallet.balance.filter((asset) => !selectedTotals.value.has(asset.tokenId))
);

const shouldReserveChange = computed(() => {
  if (unselected.value.length) return true;

  for (const asset of wallet.balance) {
    if (isErg(asset.tokenId)) continue;
    if (needsChangeFor(asset)) return true;
  }

  return false;
});

const reservedFeeAssetAmount = computed((): BigNumber => {
  const feeValue = fee.value.value;
  const feeAsset = wallet.balance.find((a) => a.tokenId === fee.value.tokenId);

  if (!feeAsset || !selectedTotals.value.has(feeAsset.tokenId) || feeAsset.balance.isZero()) {
    return bn(0);
  }
  if (!changeValue.value) return feeValue;
  if (isErg(fee.value.tokenId)) return feeValue.plus(changeValue.value);
  return feeValue;
});

const isFeeInErg = computed(() => isErg(fee.value.tokenId));

const changeBoxesCount = computed(() => {
  if (!shouldReserveChange.value) return 0;

  const count = Math.ceil(unselected.value.length / SAFE_MAX_CHANGE_TOKEN_LIMIT);
  // if count is equal to 0 and we need to reserve change, then we need at least 1 box
  return count === 0 && shouldReserveChange.value ? 1 : count;
});

const changeValue = computed(() =>
  shouldReserveChange.value ? MIN_BOX_VAL.times(changeBoxesCount.value) : undefined
);

/**
 * With a Babel fee, the swap pays for the boxes of recipients without ERG, so the fee must
 * cover their minimum value.
 */
const feeFundedBoxesValue = computed(() => {
  if (isFeeInErg.value) return bn(0);

  return addressRecipients.value
    .filter((r) => !r.assets.some((a) => isErg(a.asset.tokenId) && a.amount?.gt(0)))
    .reduce(
      (total, r) => total.plus(estimateRecipientBoxValue({ ...r, address: addressOf(r) })),
      bn(0)
    );
});

watch(
  () => fee.value.tokenId,
  (newVal: string) => {
    if (isErg(newVal)) recipients.value.forEach(setErgAsSelected);
  }
);

watch(
  () => recipients.value.map((r) => ({ id: r.id, length: r.assets.length })),
  (rows, oldRows) => {
    const oldLengths = new Map(oldRows.map((row) => [row.id, row.length]));
    rows.forEach((row, i) => {
      const oldLength = oldLengths.get(row.id);
      if (oldLength !== undefined && oldLength !== row.length) {
        r$.recipients.$each[i]?.assets.$touch();
      }
    });
  }
);

function createRecipient(address = ""): Recipient {
  const recipient: Recipient = { id: nextRecipientId++, address, assets: [] };
  setErgAsSelected(recipient);

  return recipient;
}

function addRecipient() {
  insertRecipient(createRecipient());
}

/** Inserts at `at`, or last, but always before the burn row, which stays last. */
function insertRecipient(recipient: Recipient, at = Infinity) {
  const burnIndex = recipients.value.findIndex((r) => r.burn);
  const end = burnIndex === -1 ? recipients.value.length : burnIndex;
  recipients.value.splice(Math.min(at, end), 0, recipient);
}

function addBurnRow(
  burn: Recipient = { id: nextRecipientId++, address: "", assets: [], burn: true }
) {
  removePristineLoneRecipient();
  recipients.value.push(burn);
}

/** A burn row takes the place of a lone recipient nothing was entered in. */
function removePristineLoneRecipient() {
  const [only, ...others] = recipients.value;
  if (only && !only.burn && isEmpty(others) && isPristine(only)) {
    removeRecipient(only.id);
  }
}

function isPristine(recipient: Recipient): boolean {
  return !recipient.address && recipient.assets.every((a) => !a.amount || a.amount.isZero());
}

/** A lone recipient goes without, its address field being labeled as the recipient. */
function hasHeader(recipient: Recipient): boolean {
  return !!recipient.burn || recipients.value.length > 1;
}

function headerOf(recipient: Recipient): string {
  if (recipient.burn) return t("transaction.send.burnRow");
  return addressRecipients.value.length > 1
    ? t("transaction.send.recipientN", { n: addressIndexOf(recipient) + 1 })
    : t("transaction.send.recipient");
}

/** Position among the recipients with an address, which number them and their fields. */
function addressIndexOf(recipient: Recipient): number {
  return addressRecipients.value.indexOf(recipient);
}

/** Removes a recipient from its header, with an undo when it held anything the user entered. */
function discardRecipient(recipient: Recipient) {
  const index = recipients.value.indexOf(recipient);
  const label = headerOf(recipient);
  removeRecipient(recipient.id);
  // removing a lone burn row leaves a recipient to fill in
  if (recipients.value.length === 0) recipients.value.push(createRecipient());

  // a selected token counts even without an amount, unlike the ERG every recipient starts with
  const entered = !isPristine(recipient) || recipient.assets.some((a) => !isErg(a.asset.tokenId));
  if (!entered) return;

  dismissUndo = toast({
    title: t("transaction.send.recipientRemoved", { name: label }),
    action: h(
      ToastAction,
      {
        id: "undo-remove-recipient",
        altText: t("common.undo"),
        onClick: () => restoreRecipient(recipient, index)
      },
      () => t("common.undo")
    )
  }).dismiss;
}

function restoreRecipient(recipient: Recipient, index: number) {
  if (unmounted || recipients.value.includes(recipient)) return;
  // a new burn row may have been added meanwhile
  if (recipient.burn && burnRow.value) return;

  restoredId = recipient.id;
  if (recipient.burn) addBurnRow(recipient);
  else insertRecipient(recipient, index);
}

function onRowEnter(el: Element, done: () => void) {
  const row = el as HTMLElement;
  const id = Number(row.dataset.row);
  const restored = id === restoredId;
  if (restored) restoredId = undefined;
  if (!animateRows) return done();

  // a restored row comes to the top; the last row brings the add buttons below it along
  const target = !restored && recipients.value.at(-1)?.id === id ? actionsRow.value : row;
  const reveal = () =>
    target?.scrollIntoView(
      restored
        ? { behavior: collapse.reducedMotion.value ? "auto" : "smooth", block: "start" }
        : { block: "nearest" }
    );

  // the room to scroll into only exists as the row grows: a restored row's top stays put, so
  // scrolling now and again at the end does; the buttons move with it, so they're followed
  let growing = !restored;
  const follow = () => {
    if (!growing) return;
    reveal();
    requestAnimationFrame(follow);
  };
  if (restored) reveal();
  else requestAnimationFrame(follow);

  collapse.enter(el, () => {
    growing = false;
    done();
    reveal();
  });
}

function onRowLeave(el: Element, done: () => void) {
  if (!animateRows) return done();
  collapse.leave(el, done);
}

function removeRecipient(id: number) {
  const index = recipients.value.findIndex((r) => r.id === id);
  if (index === -1) return;

  recipients.value.splice(index, 1);
  assetSelectors.delete(id);
}

function availableFor(recipient: Recipient): AssetBalance[] {
  const selectedIds = new Set(recipient.assets.map((a) => a.asset.tokenId));
  return wallet.balance.filter(
    (asset) => !selectedIds.has(asset.tokenId) && !(recipient.burn && isErg(asset.tokenId))
  );
}

/**
 * Held tokens flagged by each blacklist and not yet in the burn row, including the ones hidden
 * from the wallet. Lists without such tokens are kept to be shown as disabled.
 */
const blacklisted = computed(() => {
  const selectedIds = new Set(burnRow.value?.assets.map((a) => a.asset.tokenId));
  const held = wallet.unfilteredBalance.filter(
    (asset) => !isErg(asset.tokenId) && asset.balance.gt(0) && !selectedIds.has(asset.tokenId)
  );

  return BLACKLISTS.map((list) => {
    const ids = new Set(assets.blacklists[list]);
    return { list, tokens: held.filter((asset) => ids.has(asset.tokenId)) };
  });
});

/** Adds every given token to the burn row, at their full available balances. */
function addBlacklisted(recipient: Recipient, added: AssetBalance[]) {
  const selector = assetSelectors.get(recipient.id);
  selector?.close();
  selector?.clearSearch();
  recipient.assets.push(...added.map((asset) => ({ asset })));

  for (const item of recipient.assets) {
    if (added.some((asset) => asset.tokenId === item.asset.tokenId)) {
      const reserved = getReserveAmountFor(recipient, item.asset.tokenId);
      item.amount = reserved
        ? BigNumber.max(item.asset.balance.minus(reserved), 0)
        : item.asset.balance;
    }
  }
}

function getReserveAmountFor(recipient: Recipient, tokenId: string): BigNumber | undefined {
  let reserved: BigNumber | undefined;
  if (isFeeAsset(tokenId)) {
    reserved = reservedFeeAssetAmount.value;
  } else if (isErg(tokenId) && shouldReserveChange.value) {
    reserved = changeValue.value;
  }

  const allocatedElsewhere = getAllocatedAmount(tokenId, recipient.id);
  if (allocatedElsewhere.isZero()) return reserved;
  return reserved ? reserved.plus(allocatedElsewhere) : allocatedElsewhere;
}

function getAllocatedAmount(tokenId: string, exceptRecipientId: number): BigNumber {
  let total = bn(0);
  for (const recipient of recipients.value) {
    if (recipient.id === exceptRecipientId) continue;

    const item = recipient.assets.find((a) => a.asset.tokenId === tokenId);
    if (item?.amount) total = total.plus(item.amount);
  }

  return total;
}

function addressOf(recipient: Recipient): string {
  return recipient.resolution?.address ?? recipient.address;
}

async function scrollToErrorElement() {
  await nextTick();
  const errorEl = document.querySelector("[data-form-error]");
  if (!errorEl) return;

  errorEl.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function sendTransaction() {
  if (!txReady.value) return; // Enter submits the form even while the footer's button is disabled
  if (submitting.value) return;
  submitting.value = true;
  try {
    await Promise.all([...addressInputs.values()].map((input) => input.resolve()));
  } finally {
    submitting.value = false;
  }
  if (unmounted) return;

  const { valid } = await form$.$validate();
  if (!valid) return scrollToErrorElement();

  // a name edited while the others were resolving has no address yet
  const outputs = recipients.value.map((r) => ({
    address: r.burn ? "" : addressOf(r),
    assets: r.assets,
    burn: r.burn
  }));
  if (!outputs.every((output) => output.burn || validateAddress(output.address))) return;

  const donating = isDonation(outputs);
  openTransactionSignDialog({
    resolutions: addressRecipients.value.flatMap((r) => r.resolution ?? []),
    successTitle: donating ? t("transaction.sign.donationThanks") : undefined,
    successIcon: donating ? "heart" : undefined,
    successDescription: donating ? DONATION_MOTTO : undefined,
    hideActivityLink: donating,
    transactionBuilder: async () =>
      createP2PTransaction({
        recipients: outputs,
        fee: fee.value,
        walletType: wallet.type
      }),
    onSuccess: async () => {
      if (donating) celebration.play();
      animateRows = false;
      assetSelectors.clear();
      recipients.value = [createRecipient()];
      form$.$reset();
      await nextTick();
      animateRows = true;
    }
  });
}

function needsChangeFor(asset: AssetBalance): boolean {
  const total = selectedTotals.value.get(asset.tokenId) ?? bn(0);
  return isFeeAsset(asset.tokenId)
    ? !total.eq(asset.balance.minus(fee.value.value))
    : !total.eq(asset.balance);
}

function setErgAsSelected(recipient: Recipient): void {
  if (recipient.burn) return;
  if (!isFeeInErg.value && !isEmpty(recipient.assets)) return;

  const isErgSelected = recipient.assets.find((a) => isErg(a.asset.tokenId));
  if (isErgSelected) return;

  const erg = wallet.balance.find((a) => isErg(a.tokenId));
  if (erg) {
    recipient.assets.unshift({ asset: erg, amount: undefined });
  }
}

async function add(recipient: Recipient, asset: AssetBalance) {
  if (!recipient.burn) removeDisposableSelections(recipient);
  recipient.assets.push({ asset });
  if (!recipient.burn && isFeeInErg.value) setMinBoxValue(recipient);

  await nextTick();
  assetInputs.get(assetInputKey(recipient, asset.tokenId))?.focus();
}

function addAll(recipient: Recipient) {
  availableFor(recipient).forEach((asset) => recipient.assets.push({ asset }));
  setMinBoxValue(recipient);

  const selector = assetSelectors.get(recipient.id);
  selector?.close();
  selector?.clearSearch();
}

function removeAsset(recipient: Recipient, tokenId: string) {
  const index = recipient.assets.findIndex((a) => a.asset.tokenId === tokenId);
  if (index === -1) return;

  recipient.assets.splice(index, 1);
  setMinBoxValue(recipient);
}

function setMinBoxValue(recipient: Recipient) {
  if (recipient.assets.length === 1) return;

  const erg = recipient.assets.find((a) => isErg(a.asset.tokenId));
  if (!erg) return;

  if (!erg.amount || erg.amount.lt(MIN_BOX_VAL)) {
    erg.amount = MIN_BOX_VAL;
  }
}

function removeDisposableSelections(recipient: Recipient) {
  if (isFeeInErg.value) return;

  const first = recipient.assets[0];
  if (!first) return;

  if (!first.amount || first.amount.isZero()) {
    removeAsset(recipient, first.asset.tokenId);
  }
}

function assetInputKey(recipient: Recipient, tokenId: string): string {
  return `${recipient.id}:${tokenId}`;
}

function setRef<K, T>(refs: Map<K, T>, key: K, el: unknown) {
  if (el) refs.set(key, el as T);
  else refs.delete(key);
}

function isFeeAsset(tokenId: string): boolean {
  return tokenId === fee.value.tokenId;
}
</script>

<template>
  <SubpageHeader :title="t('header.nav.send')" />
  <ScrollArea type="scroll" class="grow">
    <Form class="flex flex-col px-4 pb-4" @submit="sendTransaction">
      <TransitionGroup :css="false" @enter="onRowEnter" @leave="onRowLeave">
        <section
          v-for="(recipient, index) in recipients"
          :key="recipient.id"
          :data-row="recipient.id"
          :data-recipient="recipient.burn ? undefined : addressIndexOf(recipient)"
          :data-burn="recipient.burn ? '' : undefined"
          class="mb-4 flex flex-col gap-4"
          :class="{ 'pt-4': !hasHeader(recipient) }"
        >
          <div
            v-if="hasHeader(recipient)"
            class="text-muted-foreground -mb-2 flex items-center gap-2 pt-4 pb-1 text-xs font-medium"
          >
            <h2 class="min-w-0 grow truncate">
              <FlameIcon v-if="recipient.burn" class="mr-1 inline size-3.5 align-[-3px]" />
              {{ headerOf(recipient) }}
            </h2>
            <!-- pulled into the text's line box, so it doesn't change the header's height -->
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              class="hover:text-foreground -my-1 -mr-1 shrink-0"
              :data-remove-recipient="recipient.burn ? undefined : addressIndexOf(recipient)"
              :data-remove-burn="recipient.burn ? '' : undefined"
              :aria-label="
                recipient.burn
                  ? t('transaction.send.removeBurnRow')
                  : t('transaction.send.removeRecipient')
              "
              @click="discardRecipient(recipient)"
            >
              <XIcon />
            </Button>
          </div>

          <AddressInput
            v-if="!recipient.burn"
            :id="`recipient-${addressIndexOf(recipient)}`"
            :ref="(el) => setRef(addressInputs, recipient.id, el)"
            v-model="recipient.address"
            v-model:resolution="recipient.resolution"
            :label="
              recipients.length > 1 ? t('address.label.address') : t('transaction.send.recipient')
            "
            :readonly="submitting"
          />

          <FormField v-if="!recipient.burn || recipient.assets.length">
            <div class="grid gap-4">
              <AssetInput
                v-for="item in recipient.assets"
                :key="item.asset.tokenId"
                :ref="(el) => setRef(assetInputs, assetInputKey(recipient, item.asset.tokenId), el)"
                v-model="item.amount"
                :asset="item.asset"
                :reserved-amount="getReserveAmountFor(recipient, item.asset.tokenId)"
                :min-amount="isErg(item.asset.tokenId) ? MIN_BOX_VAL : undefined"
                :disposable="!isErg(item.asset.tokenId) || !isFeeInErg"
                @remove="removeAsset(recipient, item.asset.tokenId)"
              />
            </div>
          </FormField>

          <FormField :validation="r$.recipients.$each[index]?.assets">
            <AssetSelect
              :ref="(el) => setRef(assetSelectors, recipient.id, el)"
              :assets="availableFor(recipient)"
              @select="(asset) => add(recipient, asset)"
            >
              <template v-if="recipient.burn" #commands>
                <CommandSeparator v-if="availableFor(recipient).length" class="my-1" />
                <CommandItem
                  v-for="entry in blacklisted"
                  :key="entry.list"
                  :value="t(`transaction.send.${entry.list}Tokens`)"
                  :disabled="entry.tokens.length === 0"
                  class="gap-2 py-2"
                  @select.prevent="addBlacklisted(recipient, entry.tokens)"
                >
                  <component :is="BLACKLIST_ICONS[entry.list]" class="size-6 shrink-0" />
                  <div class="flex flex-col items-start justify-center text-xs font-bold">
                    {{ t(`transaction.send.${entry.list}Tokens`) }}
                    <div class="text-muted-foreground font-normal">
                      {{
                        t(
                          `transaction.send.${entry.list}TokensDesc`,
                          { count: entry.tokens.length },
                          entry.tokens.length
                        )
                      }}
                    </div>
                  </div>
                </CommandItem>
              </template>
              <template v-else-if="availableFor(recipient).length" #commands>
                <CommandSeparator class="my-1" />
                <CommandItem value="Add all" class="gap-2 py-2" @select.prevent="addAll(recipient)">
                  <CheckCheckIcon class="size-6 shrink-0" />
                  <div class="flex flex-col items-start justify-center text-xs font-bold">
                    {{ t("transaction.send.addAllAssets") }}
                    <div class="text-muted-foreground font-normal">
                      {{ t("transaction.send.addAllAssetsDesc") }}
                    </div>
                  </div>
                </CommandItem>
              </template>
            </AssetSelect>
          </FormField>
        </section>
      </TransitionGroup>

      <div ref="actions" class="mt-4 flex scroll-mb-4 gap-2">
        <Button
          id="add-recipient"
          type="button"
          variant="dashed"
          size="lg"
          class="flex-1 rounded-lg"
          @click="addRecipient"
        >
          <UserPlusIcon />
          {{ t("transaction.send.addRecipient") }}
        </Button>
        <Button
          v-if="app.settings.devMode && !burnRow"
          id="add-burn"
          type="button"
          variant="dashed"
          size="lg"
          class="hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/15 [&_svg]:text-destructive/70 shrink-0 rounded-lg"
          @click="addBurnRow()"
        >
          <FlameIcon />
          {{ t("transaction.send.burn") }}
        </Button>
      </div>
    </Form>
  </ScrollArea>

  <ActionFooter>
    <TransactionFeeConfig v-model="fee" :boxes-value="feeFundedBoxesValue" />
    <TxActionButton type="submit" @click="sendTransaction">{{
      isBurnOnly ? t("transaction.send.burn") : t("common.send")
    }}</TxActionButton>
  </ActionFooter>
</template>
