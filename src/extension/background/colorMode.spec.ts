import { beforeEach, describe, expect, it, vi } from "vitest";
import { onSettingsChanged } from "./colorMode";

const mocks = vi.hoisted(() => ({
  setPopup: vi.fn(async () => {}),
  setOptions: vi.fn(async () => {}),
  getSettings: vi.fn()
}));

vi.mock("@/common/browser", () => ({ browser: { action: { setPopup: mocks.setPopup } } }));
vi.mock("./settings", () => ({ getSettings: mocks.getSettings }));
vi.stubGlobal("chrome", { sidePanel: { setOptions: mocks.setOptions } });

const settings = (value: object) => JSON.stringify(value);

describe("onSettingsChanged", () => {
  beforeEach(() => {
    mocks.setPopup.mockClear();
    mocks.setOptions.mockClear();
    mocks.getSettings.mockReset().mockResolvedValue({ colorMode: "dark" });
  });

  it("should point the popup and side panel at the new color mode", async () => {
    onSettingsChanged({
      settings: {
        oldValue: settings({ colorMode: "light" }),
        newValue: settings({ colorMode: "dark" })
      }
    });

    const path = "src/extension/popup/index.html?colorMode=dark";
    await vi.waitFor(() => expect(mocks.setOptions).toHaveBeenCalledWith({ path }));
    expect(mocks.setPopup).toHaveBeenCalledWith({ popup: path });
  });

  it("should leave the paths alone when another setting changes", async () => {
    onSettingsChanged({
      settings: {
        oldValue: settings({ colorMode: "dark", hideBalances: false }),
        newValue: settings({ colorMode: "dark", hideBalances: true })
      }
    });
    onSettingsChanged({ wallets: { newValue: "[]" } });

    await Promise.resolve();
    expect(mocks.getSettings).not.toHaveBeenCalled();
    expect(mocks.setPopup).not.toHaveBeenCalled();
  });
});
