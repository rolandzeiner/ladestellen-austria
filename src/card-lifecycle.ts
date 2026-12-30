// Lifecycle helpers shared by both cards and both editors.
//
// Each carries a guard whose reason is not obvious from the code (the
// isConnected check, the `!prev` early return, the
// set-the-flag-before-awaiting ordering), so they live once, here: a
// guard copied per class is a guard that gets fixed in one place and
// left wrong in the others.

import type { PropertyValues } from "lit";

import type { HomeAssistant } from "./types";
import { DOMAIN } from "./const";
import { setLanguage } from "./localize/localize";

/**
 * Push `hass.language` into the localize() helper when hass changes.
 *
 * Call from `willUpdate`, never from `render` — Lit forbids side effects
 * in render. Gating on the changedProps key keeps it from re-pushing on
 * every unrelated re-render.
 */
export function syncCardLanguage(
  changedProps: PropertyValues,
  hass: HomeAssistant | undefined,
): void {
  if (changedProps.has("hass")) {
    setLanguage(hass?.language);
  }
}

/**
 * The `shouldUpdate` tail both cards share: re-render only when the
 * configured entity's state object actually changed identity.
 *
 * Returns true (update) when there is no previous hass, no configured
 * entity, or something else the cards read off hass changed (the UI
 * language, light or dark theme) — conservative on purpose.
 */
export function shouldUpdateForEntityState(
  changedProps: PropertyValues,
  hass: HomeAssistant,
  entity: string | undefined,
): boolean {
  const prev = changedProps.get("hass") as HomeAssistant | undefined;
  if (!prev || !entity) return true;
  // A language switch changes no entity state; without this the card keeps
  // the old language until its sensor next updates.
  if (prev.language !== hass.language) return true;
  // Nor does a switch between a light and a dark theme, which picks the
  // footer logo's silhouette when logo_adapt_to_theme is on.
  if (prev.themes?.darkMode !== hass.themes?.darkMode) return true;
  return prev.states[entity] !== hass.states[entity];
}

/** Whether the entity registry knows this entity as one of our sensors. */
function isOwnSensor(hass: HomeAssistant | undefined, entityId: string): boolean {
  return entityId.startsWith("sensor.") && hass?.entities?.[entityId]?.platform === DOMAIN;
}

/**
 * The sensor a new card starts with (`getStubConfig`); "" without one.
 *
 * HA passes the entities no card on this dashboard shows yet. One of those
 * is preferred, but when all of them are shown any other will do: the
 * second card on a dashboard often shows the same sensor as the first.
 */
export function findStubEntity(hass: HomeAssistant | undefined, unused: string[]): string {
  const own = Object.keys(hass?.entities ?? {}).filter((id) => isOwnSensor(hass, id));
  return own.find((id) => unused.includes(id)) ?? own[0] ?? "";
}

/**
 * Build the `getEntitySuggestion` callback for a card's
 * `window.customCards` entry (HA 2026.6 entity-first picker). It suggests
 * the card for this integration's own sensors only; `extra` is what else a
 * new card of this type starts with.
 */
export function entitySuggestionFor(
  cardType: `custom:${string}`,
  extra: Record<string, unknown> = {},
): (
  hass: HomeAssistant,
  entityId: string,
) => {
  config: { type: string; entity: string };
} | null {
  return (hass: HomeAssistant, entityId: string) =>
    isOwnSensor(hass, entityId) ? { config: { type: cardType, entity: entityId, ...extra } } : null;
}

/**
 * Whether a card sits in a sections cell with a set number of rows, where
 * its height is fixed. Stored grid_options win over getGridOptions(), so
 * this tests the rows in force (`stored ?? defaultRows`), not only the
 * stored ones. Outside a sections cell (masonry, a stack, the picker) the
 * card takes its natural height.
 */
export function isFixedHeight(
  layout: string | undefined,
  gridOptions: unknown,
  defaultRows: number | "auto",
): boolean {
  if (layout !== "grid") return false;
  const stored = (gridOptions as { rows?: unknown } | undefined)?.rows;
  return typeof (stored ?? defaultRows) === "number";
}
