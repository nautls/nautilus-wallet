import { nextTick } from "vue";
import {
  createRouter,
  createWebHashHistory,
  type RouteLocationNormalized,
  type RouteRecordRaw
} from "vue-router";
import AssetsView from "@/views/assets/AssetsView.vue";

const routes: Array<RouteRecordRaw> = [
  {
    path: "/",
    children: [
      { path: "", name: "assets", component: AssetsView },
      {
        path: "send",
        name: "send-page",
        meta: { slidesOver: "assets" },
        component: () => import("@/views/SendView.vue")
      },
      {
        path: "swap",
        name: "swap-page",
        meta: { slidesOver: "assets" },
        component: () => import("@/views/SwapView.vue")
      },
      {
        path: "receive",
        name: "receive-page",
        meta: { slidesOver: "assets" },
        component: () => import("@/views/ReceiveView.vue")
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
    path: "/about",
    name: "about-nautilus",
    component: () => import("@/views/AboutView.vue")
  },
  {
    path: "/settings",
    name: "wallet-settings",
    component: () => import("@/views/settings/SettingsView.vue")
  },
  {
    path: "/settings/optimize",
    name: "wallet-optimization",
    meta: { slidesOver: "wallet-settings" },
    component: () => import("@/views/settings/wallet-optimization/WalletOptimizationView.vue")
  }
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes
});

function slideDirection(to: RouteLocationNormalized, from: RouteLocationNormalized) {
  if (to.meta.slidesOver && to.meta.slidesOver === from.name) return "forward";
  if (from.meta.slidesOver && from.meta.slidesOver === to.name) return "back";
}

router.afterEach((to, from) => {
  to.meta.slidBack = slideDirection(to, from) === "back";
});

router.beforeResolve((to, from) => {
  const direction = slideDirection(to, from);
  if (
    !direction ||
    !document.startViewTransition ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }

  const root = document.documentElement;
  root.dataset.slide = direction;

  // the old view is captured before the callback runs, so the navigation is only let through
  // inside it, and the new view is captured once the route has rendered
  return new Promise<void>((resolve) => {
    const transition = document.startViewTransition(async () => {
      await new Promise<void>((navigated) => {
        const stop = router.afterEach(() => {
          stop();
          navigated();
        });
        resolve();
      });
      await nextTick();
    });

    transition.finished.finally(() => {
      if (root.dataset.slide === direction) delete root.dataset.slide;
    });
  });
});
