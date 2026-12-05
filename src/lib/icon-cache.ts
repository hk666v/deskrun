import { readIcons } from "./commands";

/// The resolved cache is bounded: a long session can see more icons than a
/// screenful, and keeping every one as a base64 string pins megabytes of
/// memory. Oldest entries fall out first; a path that falls out is simply
/// fetched again.
const MAX_RESOLVED_ICONS = 400;

/// Cached icons, keyed by the path the backend stored on the item. `null` means
/// "asked and there is nothing usable", so a missing icon is not re-requested on
/// every render. Insertion order is the recency order the eviction uses.
const resolved = new Map<string, string | null>();
const inFlight = new Map<string, Promise<string | null>>();

/// Paths waiting for the next flush, each with the promise its caller is
/// holding. Requests that arrive in the same tick share one IPC round trip.
const queued = new Map<string, (value: string | null) => void>();
let flushScheduled = false;

function touch(iconPath: string, dataUrl: string | null) {
  resolved.delete(iconPath);
  resolved.set(iconPath, dataUrl);

  if (resolved.size > MAX_RESOLVED_ICONS) {
    const oldest = resolved.keys().next().value;
    if (oldest !== undefined) {
      resolved.delete(oldest);
    }
  }
}

function flush() {
  flushScheduled = false;

  const batch = Array.from(queued.keys());
  const pending = new Map(queued);
  queued.clear();
  if (batch.length === 0) {
    return;
  }

  readIcons(batch)
    .then((results) => {
      const byPath = new Map(results);
      for (const iconPath of batch) {
        const dataUrl = byPath.get(iconPath) ?? null;
        touch(iconPath, dataUrl);
        inFlight.delete(iconPath);
        pending.get(iconPath)?.(dataUrl);
      }
    })
    .catch(() => {
      // A failed batch is recorded as "nothing usable" so a broken path does
      // not turn into a request on every render.
      for (const iconPath of batch) {
        touch(iconPath, null);
        inFlight.delete(iconPath);
        pending.get(iconPath)?.(null);
      }
    });
}

/// Reads a card's icon as a `data:` URL, memoised per path.
///
/// `convertFileSrc` is not usable here: it produces `asset.localhost` URLs, and
/// the asset protocol is not enabled in this build, so every icon failed to load
/// and cards fell back to a text label.
export function loadIcon(iconPath: string): Promise<string | null> {
  const cached = resolved.get(iconPath);
  if (cached !== undefined) {
    // A hit still counts as use, so popular icons are not evicted while an
    // unpopular one sits at the front of the map.
    touch(iconPath, cached);
    return Promise.resolve(cached);
  }

  const existing = inFlight.get(iconPath);
  if (existing) {
    return existing;
  }

  let settle!: (value: string | null) => void;
  const request = new Promise<string | null>((resolve) => {
    settle = resolve;
  });
  inFlight.set(iconPath, request);
  queued.set(iconPath, (value) => settle(value));

  if (!flushScheduled) {
    flushScheduled = true;
    // A short timer rather than a microtask: the cards mount in one render, and
    // waiting for the tick lets the whole grid join the same request.
    setTimeout(flush, 0);
  }

  return request;
}
