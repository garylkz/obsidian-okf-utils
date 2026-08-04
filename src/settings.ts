import { App, PluginSettingTab, Setting } from "obsidian";
import type OkfNestedPropertiesPlugin from "./main";

export interface OkfNestedPropertiesSettings {
  /** Master switch — off restores Obsidian's stock rendering. */
  enabled: boolean;
  /** Fold each nested property into a single count row until clicked. */
  startCollapsed: boolean;
  /** Depth at which nested containers start collapsed. */
  collapseFrom: number;
  /** Nesting level past which children collapse into a JSON preview. */
  maxDepth: number;
  /** Render string values as markdown, so links become clickable. */
  renderMarkdown: boolean;
  /** Display nested keys capitalized ("Last modified"), presentation only. */
  capitalizeKeys: boolean;
  /** Log widget routing decisions to the developer console. */
  debug: boolean;
  /** Render the `sources` frontmatter list as clickable title pills. */
  renderSourcesAsPills: boolean;
  /** Render the `generated` frontmatter object as value-only chips. */
  renderGeneratedAsChips: boolean;
}

export const DEFAULT_SETTINGS: OkfNestedPropertiesSettings = {
  enabled: true,
  startCollapsed: true,
  collapseFrom: 1,
  maxDepth: 10,
  renderMarkdown: true,
  capitalizeKeys: true,
  debug: false,
  renderSourcesAsPills: true,
  renderGeneratedAsChips: true,
};

export class OkfNestedPropertiesSettingTab extends PluginSettingTab {
  declare plugin: OkfNestedPropertiesPlugin;

  constructor(app: App, plugin: OkfNestedPropertiesPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Render nested properties")
      .setDesc(
        "Show objects and lists of objects as a tree. Turn off to restore Obsidian's default JSON one-liner.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.enabled).onChange(async (value) => {
          this.plugin.settings.enabled = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Start collapsed")
      .setDesc(
        'Show each nested property as a single row ("3 items") until you click it, keeping the panel compact.',
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.startCollapsed)
          .onChange(async (value) => {
            this.plugin.settings.startCollapsed = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Collapse from depth")
      .setDesc(
        "Once open, nested containers at or below this depth start collapsed. 0 collapses everything; a high value expands everything.",
      )
      .addSlider((slider) =>
        slider
          .setLimits(0, 6, 1)
          .setValue(this.plugin.settings.collapseFrom)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.collapseFrom = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Maximum depth")
      .setDesc(
        "Past this nesting level the value is shown as a truncated JSON preview instead of more rows.",
      )
      .addSlider((slider) =>
        slider
          .setLimits(1, 20, 1)
          .setValue(this.plugin.settings.maxDepth)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.maxDepth = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Render string values as markdown")
      .setDesc(
        'Makes links inside values clickable — e.g. a source written as "[Title](https://…)".',
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.renderMarkdown)
          .onChange(async (value) => {
            this.plugin.settings.renderMarkdown = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Capitalize keys")
      .setDesc(
        'Display nested keys in sentence case — "last_modified" shows as "Last modified". Presentation only; the file is never changed.',
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.capitalizeKeys)
          .onChange(async (value) => {
            this.plugin.settings.capitalizeKeys = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Debug logging")
      .setDesc(
        "Log widget routing to the developer console (Ctrl+Shift+I). Useful if a property isn't picking up the tree view.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.debug).onChange(async (value) => {
          this.plugin.settings.debug = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Render sources as pills")
      .setDesc(
        "Show the `sources` list as clickable pills labelled by title; clicking opens the source URL.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.renderSourcesAsPills)
          .onChange(async (value) => {
            this.plugin.settings.renderSourcesAsPills = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Render generated as chips")
      .setDesc(
        "Show the `generated` object as value-only chips (one per field: actor, timestamp) instead of a key/value tree.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.renderGeneratedAsChips)
          .onChange(async (value) => {
            this.plugin.settings.renderGeneratedAsChips = value;
            await this.plugin.saveSettings();
          }),
      );
  }
}
