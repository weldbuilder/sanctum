// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: no sticky notes.
import React from "react";
import { Moon, Sun, Check, Plus, Trash2 } from "lucide-react";
import { saveThemeAs, updateSavedTheme, deleteSavedTheme, wearSavedTheme } from "../../lib/saved-themes";
import { PALETTE_THEME_IDS, THEMES } from "../../lib/theme";
import { cn } from "../../lib/utils";
import type { SettingsState } from './use-settings-state';

export function ThemePane({ s }: { s: SettingsState }) {
  const { colors, handleColorSelect, isColorSelected, theme, onThemeChange, onClose } = s;
  const wornSaved = theme.id === "custom" ? (theme.savedThemes ?? []).find((t) => t.id === theme.savedThemeId) : undefined;
  const [themeName, setThemeName] = React.useState(wornSaved?.name ?? "");
  React.useEffect(() => { setThemeName(wornSaved?.name ?? ""); }, [wornSaved?.id]);
  return (
    <>
    {/* Appearance Mode */}
    <section className={cn("space-y-4 p-4 rounded-2xl border", colors.panelBg, colors.panelBorder)}>
      <div className="grid grid-cols-2 gap-4">
        <button
          onClick={() => onThemeChange({ mode: "light" })}
          className={cn(
            "flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border transition-all duration-500",
            theme.mode === "light"
              ? `border-transparent`
              : `${colors.panelBg} ${colors.panelBorder} ${colors.accentText} hover:opacity-80`,
          )}
          style={
            theme.mode === "light"
              ? { background: 'var(--aerie-selected-fill)', color: 'var(--aerie-on-accent)' }
              : undefined
          }
        >
          <Sun size={16} strokeWidth={1.5} />
          <span className="text-[11px] font-bold uppercase tracking-widest">
            Daylight
          </span>
        </button>
        <button
          onClick={() => onThemeChange({ mode: "dark" })}
          className={cn(
            "flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border transition-all duration-500",
            theme.mode === "dark"
              ? `border-transparent`
              : `${colors.panelBg} ${colors.panelBorder} ${colors.accentText} hover:opacity-80`,
          )}
          style={
            theme.mode === "dark"
              ? { background: 'var(--aerie-selected-fill)', color: 'var(--aerie-on-accent)' }
              : undefined
          }
        >
          <Moon size={16} strokeWidth={1.5} />
          <span className="text-[11px] font-bold uppercase tracking-widest">
            Midnight
          </span>
        </button>
      </div>
    </section>

    {/* The multi-color palettes, on their own page beside the
        themes above, so the differences are easy to see. */}
    <section className={cn("space-y-4 p-4 rounded-2xl border", colors.panelBg, colors.panelBorder)}>
      <h3 className={cn("micro-label", colors.accentText)}>
        Palettes
      </h3>
      <div className="grid grid-cols-4 gap-3">
        {PALETTE_THEME_IDS.map((themeId) => {
          const t = THEMES[themeId];
          const p = t.palette!;
          const side = theme.mode === "dark" ? p.night : p.day;
          const isSelected = isColorSelected(themeId);
          return (
            <button
              key={themeId}
              onClick={() => handleColorSelect(themeId)}
              className={cn(
                // Every swatch at full strength.
                "flex flex-col items-center gap-1.5 transition-all duration-300",
              )}
            >
              <div
                className="relative w-full h-10 rounded-xl border-2"
                style={{
                  background: `linear-gradient(135deg, ${side.primary}, ${side.secondary})`,
                  // White on every theme in both modes, matching the white check: the
                  // theme's own ink made the outline change color from theme to theme.
                  // And a black one by day beside a white check
                  // looked mismatched.
                  borderColor: isSelected ? "#FFFFFF" : "transparent",
                  boxShadow: isSelected ? `0 0 18px ${side.primary}66` : undefined,
                }}
              >
                <span className="absolute right-1.5 bottom-1.5 flex gap-1">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: side.glow }} />
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: side.spark }} />
                </span>
                {isSelected && (
                  <Check size={16} strokeWidth={3} className="absolute left-1.5 top-1.5" style={{ color: "#ffffff", filter: "drop-shadow(0 1px 1.5px rgb(0 0 0 / 0.75))" }} />
                )}
              </div>
              <span className={cn("text-[9px] font-bold uppercase tracking-wide text-center leading-tight", isSelected ? colors.accentText : colors.textMuted)}>
                {t.name}
              </span>
            </button>
          );
        })}
        {/* Custom stays now that the single-accent themes are retired. */}
        <button
          onClick={() => handleColorSelect("custom")}
          className={cn("flex flex-col items-center gap-1.5", isColorSelected("custom") ? "" : "opacity-75 hover:opacity-100")}
        >
          <div
            className="relative w-full h-10 rounded-xl border-2 border-dashed flex items-center justify-center"
            style={{
              borderColor: isColorSelected("custom") ? "#FFFFFF" : "var(--aerie-border)",
              background: theme.customColors?.[theme.mode]?.accent || "transparent",
            }}
          >
            {isColorSelected("custom") ? (
              <Check size={16} strokeWidth={3} style={{ color: "#ffffff", filter: "drop-shadow(0 1px 1.5px rgb(0 0 0 / 0.75))" }} />
            ) : (
              <Plus size={16} className={colors.textMuted} />
            )}
          </div>
          <span className={cn("text-[9px] font-bold uppercase tracking-wide text-center leading-tight", colors.accentText, !isColorSelected("custom") && "opacity-70")}>
            Custom
          </span>
        </button>
        {(theme.savedThemes ?? []).map((saved) => {
          const side = saved.colors[theme.mode] ?? {};
          const worn = theme.id === "custom" && theme.savedThemeId === saved.id;
          return (
            <button key={saved.id} onClick={() => onThemeChange(wearSavedTheme(saved))} className="flex flex-col items-center gap-1.5 transition-all duration-300">
              <div
                className="relative w-full h-10 rounded-xl border-2"
                style={{
                  background: `linear-gradient(135deg, ${side.accent || "#888"}, ${side.pageBg || "#000"})`,
                  borderColor: worn ? "#FFFFFF" : "transparent",
                }}
              >
                {worn && (
                  <Check size={16} strokeWidth={3} className="absolute left-1.5 top-1.5" style={{ color: "#ffffff", filter: "drop-shadow(0 1px 1.5px rgb(0 0 0 / 0.75))" }} />
                )}
              </div>
              <span className={cn("max-w-full truncate text-[9px] font-bold uppercase tracking-wide text-center leading-tight", worn ? colors.accentText : colors.textMuted)}>
                {saved.name}
              </span>
            </button>
          );
        })}
      </div>
    </section>

    {/* Custom Theme Editor */}
    {theme.id === "custom" && (
      <section
        className={cn(
          "space-y-4 p-4 rounded-2xl border",
          colors.panelBorder,
          colors.panelBg,
        )}
      >
        <div className="flex items-center justify-between">
          <h3 className={cn("micro-label", colors.accentText)}>
            Custom Theme Builder ({theme.mode} mode)
          </h3>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                onThemeChange({
                  customColors: {
                    light: {
                      pageBg: "#F4F4F5",
                      panelBg: "#FFFFFF",
                      panelBorder: "#E4E4E7",
                      textMain: "#18181B",
                      textMuted: "#71717A",
                      userBubbleBg: "#A1A1AA99",
                      userBubbleText: "#000000",
                      compBubbleBg: "#E4E4E799",
                      compBubbleText: "#000000",
                      accent: "#18181B",
                      accentText: "#18181B",
                    },
                    dark: {
                      pageBg: "#09090B",
                      panelBg: "#18181B",
                      panelBorder: "#27272A",
                      textMain: "#FAFAFA",
                      textMuted: "#A1A1AA",
                      userBubbleBg: "#52525B99",
                      userBubbleText: "#FFFFFF",
                      compBubbleBg: "#27272A99",
                      compBubbleText: "#FFFFFF",
                      accent: "#FAFAFA",
                      accentText: "#FAFAFA",
                    },
                  },
                });
              }}
              className={cn(
                "text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded-[var(--shape-control)] border transition-colors",
                colors.panelBorder,
                colors.textMuted,
                "hover:opacity-80",
              )}
            >
              Reset
            </button>
            <button
              onClick={onClose}
              className="text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded-[var(--shape-control)] transition-colors"
              style={{
                backgroundColor: 'var(--aerie-text)',
                color: 'var(--aerie-page)',
              }}
            >
              Done
            </button>
          </div>
        </div>
        {/* Keep these colors by name (lib/saved-themes.ts). */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={themeName}
            onChange={(e) => setThemeName(e.target.value)}
            placeholder={wornSaved ? wornSaved.name : "Name this theme"}
            maxLength={40}
            className={cn("min-w-0 flex-1 rounded-[var(--shape-control)] border bg-transparent px-3 py-1.5 text-xs", colors.panelBorder, colors.textMain)}
          />
          {wornSaved && (
            <button
              onClick={() => { const next = updateSavedTheme(theme, themeName); if (next) onThemeChange(next); }}
              className="text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded-[var(--shape-control)]"
              style={{ background: 'var(--aerie-selected-fill)', color: 'var(--aerie-on-accent)' }}
            >
              Update
            </button>
          )}
          <button
            onClick={() => { const next = saveThemeAs(theme, wornSaved && themeName.trim() === wornSaved.name ? "" : themeName, `saved-${Date.now()}`); if (next) onThemeChange(next); }}
            className={cn("text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded-[var(--shape-control)] border", colors.panelBorder, colors.accentText)}
          >
            {wornSaved ? "Save as new" : "Save theme"}
          </button>
          {wornSaved && (
            <button
              onClick={() => { if (window.confirm(`Delete ${wornSaved.name}? Its colors stay in Custom.`)) onThemeChange(deleteSavedTheme(theme, wornSaved.id)); }}
              className={cn("rounded-[var(--shape-control)] p-1.5", colors.textMuted)}
              aria-label={`Delete ${wornSaved.name}`}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[
            { key: "pageBg", label: "Page Background" },
            { key: "panelBg", label: "Panel Background" },
            { key: "panelBorder", label: "Panel Border" },
            { key: "textMain", label: "Main Text" },
            { key: "textMuted", label: "Muted Text" },
            { key: "userBubbleBg", label: "User Bubble Background" },
            { key: "userBubbleText", label: "User Bubble Text" },
            {
              key: "compBubbleBg",
              label: "Companion Bubble Background",
            },
            { key: "compBubbleText", label: "Companion Bubble Text" },
            { key: "accent", label: "Accent Background" },
            { key: "accentText", label: "Accent Text Color" },
          ].map(({ key, label }) => {
            const currentColor =
              theme.customColors?.[theme.mode]?.[key] || "#000000";
            const isValidHex = /^#[0-9A-F]{6}$/i.test(currentColor);
            const colorPickerValue = isValidHex
              ? currentColor
              : "#000000";

            return (
              <div
                key={key}
                className="flex items-center justify-between"
              >
                <span className={cn("text-xs", colors.textMain)}>
                  {label}
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={currentColor}
                    onChange={(e) => {
                      const newColors = {
                        ...theme.customColors,
                        [theme.mode]: {
                          ...(theme.customColors?.[theme.mode] || {}),
                          [key]: e.target.value,
                        },
                      };
                      if (!newColors.light) newColors.light = {};
                      if (!newColors.dark) newColors.dark = {};
                      onThemeChange({
                        customColors: newColors as any,
                      });
                    }}
                    className={cn(
                      "text-[10px] font-mono bg-transparent border-none w-16 focus:outline-none text-center",
                      colors.textMuted,
                      colors.panelBorder,
                    )}
                  />
                  <input
                    type="color"
                    value={colorPickerValue}
                    onChange={(e) => {
                      const newColors = {
                        ...theme.customColors,
                        [theme.mode]: {
                          ...(theme.customColors?.[theme.mode] || {}),
                          [key]: e.target.value,
                        },
                      };
                      // Ensure both modes exist
                      if (!newColors.light) newColors.light = {};
                      if (!newColors.dark) newColors.dark = {};
                      onThemeChange({
                        customColors: newColors as any,
                      });
                    }}
                    className="w-8 h-8 rounded cursor-pointer border-0 p-0 bg-transparent"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    )}

    </>
  );
}
