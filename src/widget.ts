import { MarkdownRenderer, Notice } from "obsidian";
import { around } from "monkey-around";

import type {
  MetadataTypeManager,
  PropertyRenderContext,
  PropertyWidget,
  TypeInfo,
} from "obsidian-typings";

import { extractValue, isNestedValue, isPlainObject, renderGeneratedChips, renderNestedValue, renderSourcePills } from "./render";
import type OkfNestedPropertiesPlugin from "./main";

/** Identifier for our widget in Obsidian's property type registry. */
export const WIDGET_TYPE = "okf-nested";

let warned = false;

/**
 * Everything here rides Obsidian's *internal* property API
 * (`app.metadataTypeManager`), which carries no compatibility guarantee.
 * Failures degrade to stock rendering rather than breaking the panel.
 */
function warnOnce(error: unknown): void {
  console.error("[OKF Utils]", error);
  if (warned) return;
  warned = true;
  new Notice(
    "OKF Utils: Obsidian's internal property API looks different than expected. Nested values will render as usual. See the console for details.",
    10000,
  );
}

/** Confirms the internal API is shaped the way we patch it. */
export function isApiCompatible(manager: unknown): manager is MetadataTypeManager {
  const candidate = manager as Partial<MetadataTypeManager> | undefined;
  return (
    !!candidate &&
    typeof candidate.getTypeInfo === "function" &&
    typeof candidate.registeredTypeWidgets === "object" &&
    candidate.registeredTypeWidgets !== null
  );
}

export function createJsonWidget(
  plugin: OkfNestedPropertiesPlugin,
): PropertyWidget {
  const widget = {
    type: WIDGET_TYPE,
    icon: "lucide-braces",
    name: () => "Nested",
    default: () => ({}),
    validate: () => true,
    render(
      containerEl: HTMLElement,
      data: unknown,
      ctx: PropertyRenderContext,
    ) {
      const value = extractValue(data);
      const valueEl = containerEl.createDiv({
        cls: "metadata-property-value okf-nested-root",
      });

      // Render `sources` as clickable pills when enabled.
      if (
        plugin.settings.renderSourcesAsPills &&
        ctx?.key === "sources" &&
        Array.isArray(value)
      ) {
        try {
          renderSourcePills(valueEl, value, {
            openUrl: (url) => openSource(plugin, url, ctx?.sourcePath),
          });
          return {
            type: WIDGET_TYPE,
            focus: () => {
              /* read-only: nothing to focus. Edit in Source mode. */
            },
          };
        } catch (error) {
          warnOnce(error);
          // fall through to the standard tree renderer on failure
        }
      }

      // Render `generated` as value-only chips when enabled.
      if (
        plugin.settings.renderGeneratedAsChips &&
        ctx?.key === "generated" &&
        isPlainObject(value)
      ) {
        try {
          // Drop the tree-root wrapper so the container follows
          // `.okf-generated-chips` rather than the competing `okf-nested-root`.
          valueEl.classList.remove("okf-nested-root");
          renderGeneratedChips(valueEl, value, {
            renderString: plugin.settings.renderMarkdown
              ? (el, text) => {
                  void MarkdownRenderer.render(
                    plugin.app,
                    text,
                    el,
                    ctx?.sourcePath ?? "",
                    plugin,
                  );
                }
              : undefined,
          });
          return {
            type: WIDGET_TYPE,
            focus: () => {
              /* read-only: nothing to focus. Edit in Source mode. */
            },
          };
        } catch (error) {
          warnOnce(error);
          // fall through to the standard tree renderer on failure
        }
      }

      if (plugin.settings.debug) {
        console.log("[OKF Utils] render", {
          key: ctx?.key,
          rawData: data,
          resolvedValue: value,
        });
      }

      try {
        renderNestedValue(valueEl, value, {
          maxDepth: plugin.settings.maxDepth,
          collapseFrom: plugin.settings.collapseFrom,
          capitalizeKeys: plugin.settings.capitalizeKeys,
          startCollapsed: plugin.settings.startCollapsed,
          renderString: plugin.settings.renderMarkdown
            ? (el, text) => {
                void MarkdownRenderer.render(
                  plugin.app,
                  text,
                  el,
                  ctx?.sourcePath ?? "",
                  plugin,
                );
              }
            : undefined,
        });
      } catch (error) {
        warnOnce(error);
        valueEl.setText(safeStringify(value));
      }

      return {
        type: WIDGET_TYPE,
        focus: () => {
          /* read-only: nothing to focus. Edit in Source mode. */
        },
      };
    },
  };

  return widget as unknown as PropertyWidget;
}

/**
 * Routes nested values to our widget.
 *
 * Obsidian picks a widget from the property's assigned type, falling back to one
 * inferred from the value — and nested values infer as text, which is what
 * produces the JSON one-liner. We intercept that inference only when the value
 * is genuinely nested and the user hasn't assigned a type by hand.
 *
 * @returns an uninstaller, or null when the internal API isn't what we expect.
 */
export function installTypeRouting(
  plugin: OkfNestedPropertiesPlugin,
): (() => void) | null {
  const manager = plugin.app.metadataTypeManager;
  if (!isApiCompatible(manager)) {
    warnOnce(new Error("metadataTypeManager is missing or has changed shape"));
    return null;
  }

  return around(manager as unknown as Record<string, unknown>, {
    getTypeInfo(next: unknown) {
      const original = next as (
        this: MetadataTypeManager,
        property: string,
        value: unknown,
      ) => TypeInfo;

      return function (
        this: MetadataTypeManager,
        property: string,
        value: unknown,
      ): TypeInfo {
        const info = original.call(this, property, value);
        try {
          if (!plugin.settings.enabled) return info;
          if (!isNestedValue(value)) return info;

          // An explicit type set by the user always wins.
          const assigned = this.getAssignedWidget?.(property);
          if (assigned && assigned !== WIDGET_TYPE) return info;

          const widget = this.registeredTypeWidgets[WIDGET_TYPE];
          if (!widget) return info;

          if (plugin.settings.debug) {
            console.log(
              `[OKF Utils] routing "${property}" to ${WIDGET_TYPE}`,
              value,
            );
          }
          return { expected: widget, inferred: widget };
        } catch (error) {
          warnOnce(error);
          return info;
        }
      };
    },
  });
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Opens a source `resource`: external/obsidian:// URLs in a new tab, vault-relative paths via Obsidian. */
function openSource(
  plugin: OkfNestedPropertiesPlugin,
  url: string,
  sourcePath?: string,
): void {
  try {
    if (/^https?:\/\//i.test(url) || url.startsWith("obsidian://")) {
      window.open(url, "_blank");
      return;
    }
    // Vault-relative, e.g. "/SPEC.md" or "./notes/foo.md"
    const linktext = url.replace(/^\.\//, "").replace(/\.md$/i, "");
    plugin.app.workspace.openLinkText(linktext, sourcePath ?? "", false);
  } catch (error) {
    warnOnce(error);
  }
}
