// PADDIE tracker. Built by tsc into one plain script, so it must not import anything.
(() => {
  type Props = Record<string, string | number | boolean>;
  type Event = { type: string; at: number; path: string; [key: string]: unknown };

  const HEARTBEAT = 15_000;
  const IDLE = 60_000;
  const EXPIRY = 30 * 60_000;
  const FILES = /\.(pdf|zip|rar|7z|gz|dmg|exe|msi|apk|csv|xlsx?|docx?|pptx?|txt|mp3|mp4|mov|avi|epub)$/i;

  const script = document.currentScript as HTMLScriptElement | null;
  const key = script?.getAttribute("data-key");
  if (!script || !key || (window as { paddie?: unknown }).paddie) return;
  const api = script.getAttribute("data-api") || new URL("/ingest", script.src).href;
  const flag = (name: string, fallback: boolean) => {
    const value = script.getAttribute(name);
    return value === null ? fallback : value !== "false";
  };

  // Storage can throw in private windows or when blocked.
  const read = (store: () => Storage, name: string) => {
    try {
      return store().getItem(name);
    } catch {
      return null;
    }
  };
  const write = (store: () => Storage, name: string, value: string | null) => {
    try {
      if (value === null) store().removeItem(name);
      else store().setItem(name, value);
    } catch {
      // Kept in memory only.
    }
  };
  const local = () => localStorage;
  const tab = () => sessionStorage;

  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const bot = nav.webdriver || /bot|crawl|spider|slurp|headless|lighthouse/i.test(nav.userAgent);
  const dnt = flag("data-respect-dnt", true) && (nav.doNotTrack === "1" || nav.globalPrivacyControl === true);
  let optedOut = read(local, "paddie:off") === "1";
  const enabled = () => !bot && !dnt && !optedOut;

  const uuid = () =>
    crypto.randomUUID?.() ?? "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
      (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16));

  let session = "";
  let lastActive = 0;
  const [storedId, storedAt] = (read(tab, "paddie:s") ?? "").split("|");
  if (storedId) {
    session = storedId;
    lastActive = Number(storedAt);
  }
  const touch = () => {
    lastActive = Date.now();
    write(tab, "paddie:s", `${session}|${lastActive}`);
  };

  let visitor: string | undefined;
  const visitorId = () => {
    if (!flag("data-returning-users", false)) return undefined;
    visitor ??= read(local, "paddie:v") ?? uuid();
    write(local, "paddie:v", visitor);
    return visitor;
  };

  // Sending: at most one request a second, up to 50 events each.
  let queue: Event[] = [];
  let timer = 0;
  let sentAt = 0;
  const flush = (leaving = false) => {
    clearTimeout(timer);
    timer = 0;
    while (queue.length && enabled()) {
      const body = JSON.stringify({
        key,
        session,
        visitor: visitorId(),
        screen: `${screen.width}x${screen.height}`,
        language: nav.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        events: queue.splice(0, 50),
      });
      sentAt = Date.now();
      // text/plain keeps this a "simple" request, with no preflight.
      if (!(leaving && nav.sendBeacon?.(api, new Blob([body], { type: "text/plain" })))) {
        void fetch(api, { method: "POST", body, keepalive: true, credentials: "omit", headers: { "content-type": "text/plain" } }).catch(() => {});
      }
      if (!leaving) break;
    }
    if (queue.length) schedule();
  };
  const schedule = () => {
    timer ||= window.setTimeout(flush, Math.max(0, sentAt + 1000 - Date.now()));
  };
  const push = (event: Event) => {
    queue.push(event);
    schedule();
  };

  // Time on page: visible time only, and not beyond 60 seconds after the last interaction.
  let visible = document.visibilityState !== "hidden";
  let mark = Date.now();
  let lastInput = mark;
  let pageMs = 0;
  let unsent = 0;
  const settle = () => {
    const now = Date.now();
    const counted = visible ? Math.max(0, Math.min(now, lastInput + IDLE) - mark) : 0;
    pageMs += counted;
    unsent += counted;
    mark = now;
  };

  let path = location.pathname;
  let url = location.href;
  let left = true;

  const pageview = (referrer = "") => {
    if (!enabled()) return;
    if (!session || Date.now() - lastActive > EXPIRY) {
      flush();
      session = uuid();
    }
    touch();
    settle();
    path = location.pathname;
    url = location.href;
    pageMs = unsent = 0;
    left = false;
    const query = new URLSearchParams(location.search);
    const utm: Record<string, string> = {};
    for (const name of ["source", "medium", "campaign", "term", "content"]) {
      const value = query.get(`utm_${name}`);
      if (value) utm[name] = value;
    }
    push({ type: "pageview", at: Date.now(), path, title: document.title, referrer, utm });
  };

  /** A session that expired while the tab sat idle starts again with a page view. */
  const renew = () => {
    if (enabled() && session && Date.now() - lastActive > EXPIRY) pageview();
  };

  const report = (type: "heartbeat" | "pageleave") => {
    settle();
    if (!enabled() || left || (type === "heartbeat" && unsent === 0)) return;
    if (unsent > 0) touch();
    push({ type, at: Date.now(), path, delta: unsent, props: { ms: pageMs } });
    unsent = 0;
  };

  const send = (type: string, extra: Record<string, unknown>) => {
    if (!enabled()) return;
    renew();
    touch();
    push({ type, at: Date.now(), path, ...extra });
  };

  const onInput = () => {
    settle();
    lastInput = Date.now();
    renew();
  };
  for (const name of ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"]) {
    addEventListener(name, onInput, { capture: true, passive: true });
  }

  setInterval(() => {
    if (visible) {
      report("heartbeat");
    }
  }, HEARTBEAT);

  document.addEventListener("visibilitychange", () => {
    settle();
    visible = document.visibilityState !== "hidden";
    if (visible) {
      lastInput = Date.now();
      renew();
    } else {
      report("heartbeat");
      flush(true);
    }
  });
  addEventListener("pagehide", () => {
    report("pageleave");
    left = true;
    flush(true);
  });
  addEventListener("pageshow", (event) => {
    if (event.persisted) {
      lastInput = mark = Date.now();
      visible = true;
      pageview();
    }
  });

  if (flag("data-track-spa", true)) {
    const changed = () => {
      if (location.pathname === path) return;
      const from = url;
      report("pageleave");
      left = true;
      path = location.pathname;
      // Routers often set the title just after changing the address.
      setTimeout(() => pageview(from));
    };
    for (const name of ["pushState", "replaceState"] as const) {
      const original = history[name];
      history[name] = function (this: History, ...args: Parameters<History["pushState"]>) {
        original.apply(this, args);
        changed();
      };
    }
    addEventListener("popstate", changed);
  }

  const onClick = (event: MouseEvent) => {
    const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!link || link.closest("[data-track-ignore]") || !/^https?:$/.test(link.protocol)) return;
    const file = link.pathname.match(FILES)?.[1];
    const type = file || link.hasAttribute("download") ? "download" : link.hostname !== location.hostname ? "outbound" : "";
    if (!type) return;
    // The query is left off: it can carry tokens or personal details.
    send(type, { name: type, props: { url: `${link.origin}${link.pathname}`, ...(file && { extension: file.toLowerCase() }) } });
    flush(true);
  };
  addEventListener("click", onClick, true);
  addEventListener("auxclick", onClick, true);

  (window as { paddie?: unknown }).paddie = {
    pageview: () => pageview(),
    track: (name: string, props?: Props) => send("custom", { name, props }),
    identify: (id: string) => send("identify", { props: { id } }),
    optOut: () => {
      optedOut = true;
      queue = [];
      write(local, "paddie:off", "1");
      write(local, "paddie:v", null);
    },
    optIn: () => {
      if (!optedOut) return;
      optedOut = false;
      write(local, "paddie:off", null);
      pageview();
    },
  };

  pageview(document.referrer);
})();
