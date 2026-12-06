<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import SubpageHeader from "@/components/SubpageHeader.vue";
import { dappsManifest } from "@/dapps/dappsManifest";

const { t } = useI18n();
const route = useRoute();

const dapp = computed(() => dappsManifest.find((d) => route.path.startsWith(d.path)));
</script>

<template>
  <SubpageHeader
    v-if="dapp"
    :title="t(`dapps.${dapp.titleKeyPath}`)"
    :parent="{ label: t('header.nav.dApps'), to: { name: 'dapps' } }"
  />
  <router-view />
</template>
