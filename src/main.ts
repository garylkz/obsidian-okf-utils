/// <reference types="obsidian-typings" />
import { Plugin } from "obsidian";

import {
  DEFAULT_SETTINGS,
  OkfNestedPropertiesSettingTab,
  type OkfNestedPropertiesSettings,
} from "./settings";
import { WIDGET_TYPE, createJsonWidget, installTypeRouting } from "./widget";

export default class OkfNestedPropertiesPlugin extends Plugin {
  settings: OkfNestedPropertiesSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new OkfNestedPropertiesSettingTab(this.app, this));

    // Registration and patching both touch internal APIs, so neither is allowed
    // to throw during load — a failed plugin shouldn't take the panel with it.
    try {
      const manager = this.app.metadataTypeManager;
      if (manager?.registeredTypeWidgets) {
        manager.registeredTypeWidgets[WIDGET_TYPE] = createJsonWidget(this);
        this.register(() => {
          delete manager.registeredTypeWidgets[WIDGET_TYPE];
        });
      }

      const uninstall = installTypeRouting(this);
      if (uninstall) this.register(uninstall);
    } catch (error) {
      console.error("[OKF Nested Properties] failed to load", error);
    }

    this.addCommand({
      id: "toggle-nested-rendering",
      name: "Toggle nested property rendering",
      callback: async () => {
        this.settings.enabled = !this.settings.enabled;
        await this.saveSettings();
      },
    });
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.refreshPropertyEditors();
  }

  /**
   * Re-renders open property editors so a settings change is visible without
   * reopening the note. Best-effort: the trigger is internal.
   */
  private refreshPropertyEditors(): void {
    try {
      this.app.metadataTypeManager?.trigger("changed");
    } catch {
      /* the note will pick it up on next open */
    }
  }
}
