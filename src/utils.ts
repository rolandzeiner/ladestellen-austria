// Shared formatting + status-classification helpers used by both the
// main list card and the parking-slot card. Extracted as plain
// functions (no `this` binding) so the two cards stay independent —
// neither card needs to know the other exists.
//
// Policy notes for future edits:
// - §3i of the ladestellen.at ToU forbids mutating API values: these
//   helpers preserve precision, use Austrian comma decimals, and only
//   transform the presentation (de-AT locale via Intl.NumberFormat).
// - Status normalisation exists because the /search payload emits
//   `OUTOFORDER` where the DATEX II spec documents `OUT_OF_ORDER`.
//   Normalising (strip underscores + uppercase) routes both spellings
//   to the same bucket.

import type { Point } from "./types";
import { localize } from "./localize/localize";

type RackStatus = "ok" | "busy" | "warn" | "unknown" | "empty";

/**
 * Resolve a point's AC/DC label from point.electricityType. Collapses
 * `AC_1_PHASE` / `AC_3_PHASE` / `DC` to two buckets because phase
 * detail isn't actionable at rack-glance level. Returns null when the
 * field is empty or unrecognised.
 */
export function pointPowerType(point: Point): "dc" | "ac" | null {
  const types = point.electricityType ?? [];
  if (types.some((t) => t === "DC" || t?.startsWith("DC"))) return "dc";
  if (types.some((t) => t?.startsWith("AC"))) return "ac";
  return null;
}

/**
 * Normalises an API status string for bucket comparison. Uppercases
 * and strips underscores so `OUTOFORDER` and `OUT_OF_ORDER` produce
 * the same key. See coordinator docs / rack-status buckets below.
 */
export function normStatus(status: string): string {
  return (status ?? "").toUpperCase().replace(/_/g, "");
}

/**
 * Maps a per-point live status to the rack/parking slot visual bucket.
 * - ok: AVAILABLE — point is free to start a session
 * - busy: CHARGING / OCCUPIED / RESERVED / BLOCKED — in use / held
 * - warn: OUTOFORDER / FAULTED / INOPERATIVE / UNAVAILABLE — maintenance
 * - unknown: UNKNOWN — operator isn't reporting live state
 * - empty: anything else (PLANNED / REMOVED / unrecognised)
 */
export function rackSlotStatus(status: string): RackStatus {
  const s = normStatus(status);
  if (s === "AVAILABLE") return "ok";
  if (s === "CHARGING" || s === "OCCUPIED" || s === "RESERVED" || s === "BLOCKED") {
    return "busy";
  }
  if (s === "OUTOFORDER" || s === "FAULTED" || s === "INOPERATIVE" || s === "UNAVAILABLE") {
    return "warn";
  }
  if (s === "UNKNOWN") return "unknown";
  return "empty";
}

/**
 * Human-readable localized label for a point status. Falls back to the
 * raw status string if the localize key is missing or the status is
 * unrecognised.
 */
export function pointStatusLabel(status: string): string {
  if (!status) return "";
  const s = normStatus(status);
  const buckets: Record<string, string> = {
    AVAILABLE: "available",
    CHARGING: "charging",
    OCCUPIED: "occupied",
    RESERVED: "reserved",
    BLOCKED: "blocked",
    OUTOFORDER: "out_of_order",
    FAULTED: "faulted",
    INOPERATIVE: "inoperative",
    UNAVAILABLE: "unavailable",
    OUTOFSTOCK: "out_of_stock",
    PLANNED: "planned",
    REMOVED: "removed",
    UNKNOWN: "unknown",
  };
  // Anything we cannot name resolves to the localized "Unknown" rather
  // than the raw token. E-Control can add a RefillPointStatus at any
  // time, and the old fallback put the upstream SCREAMING_CASE string
  // straight into a tooltip, an aria-label and a parking-slot tile.
  const unknown = localize("card.point_status_unknown");
  const bucket = buckets[s];
  if (!bucket) return unknown;
  const key = `card.point_status_${bucket}`;
  const resolved = localize(key);
  return resolved === key ? unknown : resolved;
}

/**
 * Short localize key for the parking-card slot's bottom status word.
 * Maps each RefillPointStatus to a key under `parking.slot_status_*`.
 * AVAILABLE → "free", CHARGING / OCCUPIED → "busy" (the SVG car
 * conveys the difference visually), every other status → its own
 * short word so users can tell RESERVED apart from BLOCKED apart
 * from OUT_OF_STOCK at slot size. Unrecognised → "unknown".
 */
export function slotStatusShortKey(status: string): string {
  const map: Record<string, string> = {
    AVAILABLE: "free",
    CHARGING: "busy",
    OCCUPIED: "busy",
    RESERVED: "reserved",
    BLOCKED: "blocked",
    OUTOFORDER: "out_of_order",
    FAULTED: "faulted",
    INOPERATIVE: "inoperative",
    UNAVAILABLE: "unavailable",
    OUTOFSTOCK: "out_of_stock",
    PLANNED: "planned",
    REMOVED: "removed",
    UNKNOWN: "unknown",
  };
  return map[normStatus(status)] ?? "unknown";
}

/** Tone keys map to CSS classes (.tone-warning / .tone-error / .tone-info
 *  / .tone-muted) on the overlay span — see parkingLotStyles. */
type SlotOverlayTone = "warning" | "error" | "info" | "muted";
type SlotBgTint = "warning" | "info" | "error";
export interface SlotOverlay {
  icon: string;
  tone: SlotOverlayTone;
  // Optional background tint drawn behind the whole slot, like is-warn
  // does for OUT_OF_ORDER. Used for states that should read as "off" /
  // "future" / "gone" even before hover. RESERVED + BLOCKED stay null
  // here — they fall through to the SVG car overlay (busy bucket).
  bgTint?: SlotBgTint;
}

/**
 * Per-status MDI icon overlay for the parking card. States that aren't
 * "free" (blank slot) or "in use by a car" (SVG car overlay) get a
 * dedicated icon so the slot reads at a glance, with the same fade-on-
 * hover/focus reveal of the spec underneath.
 *
 * Returns null for AVAILABLE, for every busy status (CHARGING / OCCUPIED
 * / RESERVED / BLOCKED) and for anything unrecognised — those are handled
 * by leaving the slot blank or by the SVG car overlay rendered
 * separately.
 */
function slotOverlayIcon(status: string): SlotOverlay | null {
  switch (normStatus(status)) {
    case "OUTOFORDER":
    case "FAULTED":
    case "INOPERATIVE":
    case "UNAVAILABLE":
      return { icon: "mdi:wrench", tone: "warning" };
    case "OUTOFSTOCK":
      return {
        icon: "mdi:battery-off-outline",
        tone: "warning",
        bgTint: "warning",
      };
    case "PLANNED":
      return {
        icon: "mdi:progress-wrench",
        tone: "info",
        bgTint: "info",
      };
    case "REMOVED":
      return {
        icon: "mdi:close-circle-outline",
        tone: "error",
        bgTint: "error",
      };
    case "UNKNOWN":
      return { icon: "mdi:help-circle-outline", tone: "muted" };
    default:
      return null;
  }
}

/** How one point's slot is drawn; see slotVariant(). */
interface SlotVariant {
  bucket: RackStatus;
  isAvailable: boolean;
  isBusy: boolean;
  isWarn: boolean;
  overlay: SlotOverlay | null;
  showCar: boolean;
  showOverlayIcon: boolean;
}

/**
 * One per-point variant resolver, called from both card renderers so the
 * status-→ visuals decision tree lives in one place. Both cards consult
 * `bucket` for colour, `overlay` for an MDI overlay icon, `overlay.bgTint`
 * for a background-tint class, and `showCar` (parking-card only) for the
 * SVG-car overlay choice. Booleans `isAvailable` / `isBusy` / `isWarn`
 * mirror the bucket so call sites stay readable.
 */
export function slotVariant(point: Point): SlotVariant {
  const bucket = rackSlotStatus(point.status);
  const overlay = slotOverlayIcon(point.status);
  return {
    bucket,
    isAvailable: bucket === "ok",
    isBusy: bucket === "busy",
    isWarn: bucket === "warn",
    overlay,
    // The SVG car shows when the slot is busy and no MDI overlay claimed
    // the cell. No busy status has an overlay today (RESERVED and BLOCKED
    // show the car too), so the check only guards a future one.
    showCar: bucket === "busy" && overlay === null,
    showOverlayIcon: overlay !== null,
  };
}

/**
 * kW formatter — Austrian comma decimals, up to one fractional digit.
 * 3.7 → "3,7", 22 → "22", 80 → "80". Preserves API precision (§3i).
 */
export function formatKw(v: number | undefined): string {
  if (v == null || !Number.isFinite(v)) return "–";
  try {
    return new Intl.NumberFormat("de-AT", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    }).format(v);
  } catch {
    return String(v).replace(".", ",");
  }
}

/**
 * Distance formatter — Austrian comma decimals, always two decimals
 * (callers add "km"). 1.234 → "1,23". `distance` is typed number, but
 * the stations attribute is unvalidated, so a numeric string is
 * accepted too; anything else gives "–".
 */
export function formatDistanceKm(value: string | number | undefined): string {
  const n = typeof value === "number" ? value : parseFloat(value ?? "");
  if (!Number.isFinite(n)) return "–";
  try {
    return new Intl.NumberFormat("de-AT", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return n.toFixed(2);
  }
}

/**
 * Convert cents to a euro-formatted number string (no currency symbol
 * — callers add "€"). 65 → "0,65", 100 → "1,00". Fixed 2 fractional
 * digits for alignment in price tables.
 */
export function formatEuro(cents: number): string {
  const value = cents / 100;
  try {
    return new Intl.NumberFormat("de-AT", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return value.toFixed(2);
  }
}

/**
 * Raw cent-value formatter — used for per-minute fees (e.g. "10 ¢/min",
 * "10,01 ¢/min"). Unlike formatEuro, this does NOT divide by 100.
 * Up to two fractional digits so the API's occasional 10.01 precision
 * survives without being rounded (§3i).
 */
export function formatCent(value: number): string {
  if (!Number.isFinite(value)) return "0";
  try {
    return new Intl.NumberFormat("de-AT", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return String(value).replace(".", ",");
  }
}

/**
 * Short human label for a connector type. Derived from the API's
 * connectorType.consumerName with DOMESTIC_F/CEE fallbacks via the key.
 */
export function shortConnector(consumer: string, key: string): string {
  switch (consumer) {
    case "TYPE_2_AC":
      return "Type 2";
    case "COMBO2_CCS_DC":
      return "CCS";
    case "CHADEMO":
      return "CHAdeMO";
    case "TYPE_1_AC":
      return "Type 1";
    case "TESLA_S":
    case "TESLA_R":
      return "Tesla";
    case "OTHER":
      if (key === "DOMESTIC_F") return "Schuko";
      if (key?.startsWith("CEE")) return "CEE";
      return key ?? "?";
    default:
      return consumer?.replace(/_/g, " ") ?? key ?? "?";
  }
}

/**
 * First-connector short label for a point. Centralises the "pick first
 * connectorType entry and shortConnector it" pattern that shows up in
 * both cards.
 */
export function pointConnectorLabel(point: Point): string {
  const first = (point.connectorType ?? [])[0];
  if (!first) return "–";
  return shortConnector(first.consumerName, first.key);
}

/**
 * Trust-boundary guard for URIs that the card renders into ``href``
 * attributes. Lit's ``${}`` interpolation is safe against tag /
 * attribute injection but does NOT block ``javascript:`` or ``data:``
 * URIs — a compromised upstream feed could otherwise execute arbitrary
 * JS in HA's frontend origin when the user clicks the link.
 *
 * Allowlist HTTP/HTTPS only; everything else collapses to an empty
 * string and the call site's nullish-or-empty gate keeps the link off.
 *
 * Apply to upstream-supplied URIs (operator websites, price-detail
 * URLs) AND to self-built URLs (maps deeplink) — defensive against a
 * future contributor wiring an upstream attribute through a previously
 * literal-only path. Accepts ``unknown`` so the helper doubles as a
 * runtime type-narrow for the upstream payload shape.
 */
export function safeHttpsUri(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return /^https?:\/\//i.test(raw) ? raw : "";
}

/**
 * Coarse colour bucket for the slot's bottom status word. Deliberately
 * coarser than the status itself: RESERVED and BLOCKED both read red,
 * the whole OUT_OF_ORDER family reads orange.
 */
export function slotStatusBucket(status: RackStatus): string {
  switch (status) {
    case "ok":
      return "free";
    case "busy":
      return "busy";
    case "warn":
      return "warn";
    default:
      return "unknown";
  }
}

/**
 * The short word shown at the bottom of a slot ("frei" / "lädt" /
 * "reserviert"). Falls back to the full status label when the short key
 * has no translation, so a new upstream status degrades to something
 * readable instead of a raw key.
 */
export function slotStatusWord(bucket: string, fallback: string): string {
  const key = `parking.slot_status_${bucket}`;
  const resolved = localize(key);
  return resolved === key ? fallback : resolved;
}

/**
 * The slot button's full class list: the status, the overlay, tint and
 * reveal modifiers, or just `is-unmatched` when the spot doesn't fit the
 * plug and power filter.
 */
export function slotClassList(
  variant: SlotVariant,
  isRevealed: boolean,
  unmatched = false,
): string {
  // A spot that doesn't fit the plug and power filter is hatched like a
  // no-parking area: no status tint (a green "free" glow would say "go
  // here") and no car or icon over its spec, which says why it's out.
  if (unmatched) return "parking-slot is-unmatched";
  const { isAvailable, isBusy, isWarn, overlay, showCar, showOverlayIcon } = variant;
  const status = isAvailable
    ? "is-available"
    : isBusy
      ? "is-busy"
      : isWarn
        ? "is-warn"
        : "is-unknown";
  return [
    "parking-slot",
    status,
    showCar || showOverlayIcon ? "has-overlay" : "",
    showCar ? "has-car" : "",
    showOverlayIcon ? "has-icon" : "",
    overlay?.bgTint ? `slot-tint-${overlay.bgTint}` : "",
    isRevealed ? "is-revealed" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Screen-reader label for a slot: power type, capacity, connector and
 * status, middle-dot separated, with the empty parts dropped rather
 * than read out as blanks. A 0 kW capacity counts as absent — the API
 * uses it for "not reported".
 */
export function slotAriaLabel(parts: {
  powerType: "dc" | "ac" | null;
  capacityKw: number | undefined;
  kwText: string;
  connector: string;
  statusLabel: string;
}): string {
  return [
    parts.powerType ? parts.powerType.toUpperCase() : null,
    parts.capacityKw ? `${parts.kwText} kW` : null,
    parts.connector && parts.connector !== "–" ? parts.connector : null,
    parts.statusLabel,
  ]
    .filter(Boolean)
    .join(" · ");
}
