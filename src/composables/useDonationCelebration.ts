import { readonly, ref } from "vue";
import { DONATION_ADDRESS } from "@/constants/ergo";

const plays = ref(0);

export function isDonation(outputs: { address: string; burn?: boolean }[]): boolean {
  return outputs.some((output) => !output.burn && output.address === DONATION_ADDRESS);
}

export function useDonationCelebration() {
  return {
    plays: readonly(plays),
    play: () => plays.value++
  };
}
