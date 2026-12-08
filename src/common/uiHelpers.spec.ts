import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWindow } from "./uiHelpers";

const mocks = vi.hoisted(() => ({
  browser: {
    runtime: { getURL: (path: string) => `ext://${path}`, getPlatformInfo: vi.fn() },
    tabs: { create: vi.fn() },
    windows: undefined as { create: ReturnType<typeof vi.fn> } | undefined
  },
  getSettings: vi.fn()
}));

vi.mock("./browser", () => ({ browser: mocks.browser }));
vi.mock("@/extension/background/settings", () => ({ getSettings: mocks.getSettings }));

const url = expect.stringMatching(/\/connector\/index\.html$/);

describe("createWindow", () => {
  const createPopup = vi.fn();

  beforeEach(() => {
    createPopup.mockReset().mockResolvedValue({ id: 1 });
    mocks.browser.windows = { create: createPopup };
    mocks.browser.tabs.create.mockReset().mockResolvedValue({ id: 2 });
    mocks.browser.runtime.getPlatformInfo.mockReset().mockResolvedValue({ os: "mac" });
    mocks.getSettings.mockReset().mockResolvedValue({ colorMode: "auto" });
  });

  it("should open a popup window on desktop", async () => {
    await expect(createWindow()).resolves.toEqual({ kind: "window", id: 1 });
    expect(createPopup).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "popup", url })
    );
    expect(mocks.browser.tabs.create).not.toHaveBeenCalled();
  });

  it("should open a tab on Android, even if the windows API exists", async () => {
    mocks.browser.runtime.getPlatformInfo.mockResolvedValue({ os: "android" });

    await expect(createWindow()).resolves.toEqual({ kind: "tab", id: 2 });
    expect(mocks.browser.tabs.create).toHaveBeenCalledExactlyOnceWith({ url, active: true });
    expect(createPopup).not.toHaveBeenCalled();
  });

  it("should open a tab if the windows API is missing", async () => {
    mocks.browser.windows = undefined;

    await expect(createWindow()).resolves.toEqual({ kind: "tab", id: 2 });
    expect(mocks.browser.tabs.create).toHaveBeenCalledExactlyOnceWith({ url, active: true });
  });

  it("should tag the url with an explicit color mode", async () => {
    mocks.getSettings.mockResolvedValue({ colorMode: "dark" });

    await createWindow();
    expect(createPopup).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        url: expect.stringMatching(/\/connector\/index\.html\?colorMode=dark$/)
      })
    );
  });
});
