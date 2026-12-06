import { createRouter, createWebHashHistory, RouteRecordRaw } from "vue-router";
import { loadDAppsLocale } from "@/i18n";
import AssetsView from "@/views/assets/AssetsView.vue";

const routes: Array<RouteRecordRaw> = [
  {
    path: "/",
    children: [
      { path: "", name: "assets", component: AssetsView },
      {
        path: "receive",
        name: "receive-page",
        component: () => import("@/views/ReceiveView.vue")
      },
      {
        path: "send",
        name: "send-page",
        component: () => import("@/views/SendView.vue")
      }
    ]
  },
  {
    path: "/add",
    name: "add-wallet",
    component: () => import("@/views/add/AddWalletIndexView.vue"),
    props: true,
    meta: { fullPage: true }
  },
  {
    path: "/add/new",
    name: "add-standard-wallet",
    component: () => import("@/views/add/CreateWalletView.vue"),
    meta: { fullPage: true }
  },
  {
    path: "/add/hw/ledger",
    name: "add-hw-ledger",
    component: () => import("@/views/add/LedgerConnectView.vue"),
    meta: { fullPage: true }
  },
  {
    path: "/add/import",
    name: "import-wallet",
    component: () => import("@/views/add/ImportWalletView.vue"),
    meta: { fullPage: true }
  },
  {
    path: "/master-password/setup",
    name: "master-password-setup",
    component: () => import("@/views/MasterPasswordSetupView.vue"),
    meta: { fullPage: true }
  },
  {
    path: "/history",
    name: "tx-history",
    component: () => import("@/views/TransactionHistoryView.vue")
  },
  {
    path: "/swap",
    name: "swap-page",
    component: () => import("@/views/SwapView.vue")
  },
  {
    path: "/dapps",
    component: () => import("@/views/dapps/DAppsView.vue"),
    beforeEnter: () => loadDAppsLocale(),
    children: [
      {
        path: "",
        name: "dapps",
        component: () => import("@/views/dapps/DappsList.vue")
      },
      {
        path: "wallet-optimization",
        name: "wallet-optimization",
        component: () => import("@/dapps/wallet-optimization/WalletOptimizationDApp.vue")
      },
      {
        path: "sigmausd-protocol",
        name: "sigmausd-protocol",
        component: () => import("@/dapps/sigma-usd/SigmaUSDView.vue")
      },
      {
        path: "native-tokens",
        component: () => import("@/dapps/native-tokens/NativeTokensDApp.vue"),
        children: [
          { path: "", redirect: { name: "native-tokens-mint" } },
          {
            path: "mint",
            name: "native-tokens-mint",
            component: () => import("@/dapps/native-tokens/components/MintTokenForm.vue")
          },
          {
            path: "burn",
            name: "native-tokens-burn",
            component: () => import("@/dapps/native-tokens/components/BurnTokenForm.vue")
          }
        ]
      }
    ]
  },
  {
    path: "/about",
    name: "about-nautilus",
    component: () => import("@/views/AboutView.vue")
  },
  {
    path: "/settings",
    name: "wallet-settings",
    component: () => import("@/views/settings/SettingsView.vue")
  }
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes
});
