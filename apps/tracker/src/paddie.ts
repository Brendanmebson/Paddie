// PADDIE tracker. Built by tsc into one plain script, so it must not import anything.
(() => {
  type Props = Record<string, string | number | boolean>;
  type Event = { type: string; at: number; path: string; [key: string]: unknown };

  const HEARTBEAT = 15_000;
  const IDLE = 60_000;
  const EXPIRY = 30 * 60_000;
  // Elements that do something when clicked. Text is only read from the ones whose text is a label.
  const CONTROLS = "[data-track],a[href],button,input,select,textarea,summary,label,[role=button]";
  const LABELLED = "a,button,summary,label,[role=button]";
  const TYPED = "input,textarea,select,[contenteditable]";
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

  // How far down the current page has been seen: 0, 25, 50, 75 or 100 percent.
  let depth = 0;
  let measuring = 0;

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
    pageMs = unsent = depth = 0;
    left = false;
    measureSoon();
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

  const scrolled = () => {
    measuring = 0;
    if (left) return;
    const seen = ((scrollY + innerHeight + 1) / document.documentElement.scrollHeight) * 100;
    const reached = Math.min(100, Math.floor(seen / 25) * 25);
    // One event for the furthest mark, however many were passed at once.
    if (reached > depth) send("scroll", { props: { depth: (depth = reached) } });
  };
  // A new page is measured once it has had time to fill, or a short page would read as fully seen.
  const measureSoon = () => {
    const later = () => setTimeout(scrolled, 1000);
    if (document.readyState === "complete") later();
    else addEventListener("load", later, { once: true });
  };
  addEventListener("scroll", () => (measuring ||= window.setTimeout(scrolled, 200)), { passive: true });

  const autoClicks = flag("data-auto-clicks", true);
  const recordClick = (event: MouseEvent) => {
    const target = event.target as Element | null;
    if (!target?.closest || target.closest("[data-track-ignore]")) return;
    const control = target.closest(CONTROLS);
    const element = control ?? target;
    const track = target.closest("[data-track]")?.getAttribute("data-track");
    if (!autoClicks && !track) return;

    const tag = element.tagName.toLowerCase();
    // Never anything a visitor could have typed or chosen.
    const typed = element.closest("[contenteditable]") || element.querySelector(TYPED);
    let text = "";
    if (element.matches("input[type=button],input[type=submit],input[type=reset]")) text = (element as HTMLInputElement).value;
    else if (element.matches(LABELLED) && !typed) text = element.textContent ?? "";
    text = text.replace(/\s+/g, " ").trim().slice(0, 80);
    const link = element.closest("a[href]") as HTMLAnchorElement | null;
    // A click made from the keyboard has no position.
    const at = event.detail > 0 && {
      x: Math.round((event.pageX / document.documentElement.scrollWidth) * 1000),
      y: Math.round(event.pageY),
      h: document.documentElement.scrollHeight,
    };
    send("click", {
      name: track || text || (element.id ? `${tag}#${element.id}` : tag),
      props: {
        tag,
        ...(element.id && { id: element.id }),
        ...(text && { text }),
        ...(track && { track }),
        // Without the query, and no mail or phone links: both can name a person.
        ...(link && /^https?:$/.test(link.protocol) && { href: `${link.origin}${link.pathname}` }),
        ...at,
      },
    });
  };
  // Added before the link listener, so that leaving through a link sends both together.
  addEventListener("click", recordClick, true);

  if (flag("data-track-forms", true)) {
    // The name the site gave the form. Never anything filled into it. getAttribute, because a field
    // called "name" or "id" would hide the form's own property.
    const submitted = (form: Element | null, ok: boolean) => {
      if (!form || form.closest("[data-track-ignore]")) return;
      const name = form.getAttribute("data-track") || form.getAttribute("name") || form.getAttribute("id") || "form";
      send("form_submit", { name: name.slice(0, 80), props: { ok } });
    };
    addEventListener("submit", (event) => submitted(event.target as Element, true), true);
    // The browser rejects a form by firing "invalid" on each bad field. That also happens when a page
    // merely checks a field, so it only counts straight after a press on a submit button.
    let pressed: HTMLFormElement | null = null;
    addEventListener("click", (event) => {
      const button = (event.target as Element | null)?.closest?.("button,input") as HTMLInputElement | null;
      if (button?.type !== "submit" && button?.type !== "image") return;
      pressed = button.form;
      setTimeout(() => (pressed = null));
    }, true);
    addEventListener("invalid", (event) => {
      if (!pressed || (event.target as HTMLInputElement).form !== pressed) return;
      submitted(pressed, false);
      pressed = null;
    }, true);
  }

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

  // Set below, when Web Vitals are collected.
  let reportVitals = () => {};

  document.addEventListener("visibilitychange", () => {
    settle();
    visible = document.visibilityState !== "hidden";
    if (visible) {
      lastInput = Date.now();
      renew();
    } else {
      report("heartbeat");
      reportVitals();
      flush(true);
    }
  });
  addEventListener("pagehide", () => {
    report("pageleave");
    reportVitals();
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

  // JavaScript errors. At most ten for a page load, so that an error in a loop cannot flood.
  if (flag("data-track-errors", true)) {
    let reported = 0;
    // Addresses lose their query, which can carry tokens or personal details.
    const bare = (text: string) => text.replace(/(https?:\/\/[^\s?#]+)[?#][^\s:)]*/g, "$1");
    const failed = (message: string, source: string, line: number, column: number, stack?: string) => {
      if (reported++ >= 10) return;
      send("error", {
        name: bare(message).slice(0, 200),
        props: {
          ...(source && { source: bare(source).replace(location.origin, ""), line, column }),
          ...(stack && { stack: bare(stack).slice(0, 300) }),
        },
      });
    };
    addEventListener("error", (event) => {
      if (event.message) failed(event.message, event.filename, event.lineno, event.colno, event.error?.stack);
    });
    addEventListener("unhandledrejection", (event) => {
      const reason = event.reason;
      const stack: string = reason?.stack ?? "";
      // Only an error or a piece of text says what happened. Any other value could hold anything.
      const what = reason instanceof Error ? `${reason.name}: ${reason.message}` : typeof reason === "string" ? reason : "";
      const at = /(https?:\/\/[^\s)]+):(\d+):(\d+)/.exec(stack);
      failed(`Unhandled rejection${what && `: ${what}`}`, at?.[1] ?? "", Number(at?.[2]), Number(at?.[3]), stack);
    });
  }

  // Core Web Vitals of this page load. They are sent when the page is hidden, and again if they have
  // grown by the next time.
  if (flag("data-track-vitals", true) && window.PerformanceObserver) {
    type Entry = PerformanceEntry & {
      activationStart?: number;
      responseStart: number;
      value: number;
      hadRecentInput: boolean;
      interactionId?: number;
    };
    const landing = location.pathname;
    const load = uuid().slice(0, 8);
    const values: Record<string, number> = {};
    const sent: Record<string, number> = {};
    const drains: (() => void)[] = [];
    const observe = (type: string, handle: (entry: Entry) => void, extra?: object) => {
      try {
        const observer = new PerformanceObserver((list) => (list.getEntries() as Entry[]).forEach(handle));
        observer.observe({ type, buffered: true, ...extra });
        drains.push(() => (observer.takeRecords() as Entry[]).forEach(handle));
        return true;
      } catch {
        return false; // Not measured by this browser.
      }
    };

    // A page rendered ahead of time starts counting when it is shown.
    let shown = 0;
    const since = (time: number) => Math.max(0, time - shown);
    observe("navigation", (entry) => {
      shown = entry.activationStart ?? 0;
      values.TTFB = since(entry.responseStart);
    });
    // A page opened in a background tab paints late for reasons that are not the site's.
    if (document.visibilityState !== "hidden") {
      observe("paint", (entry) => {
        if (entry.name === "first-contentful-paint") values.FCP = since(entry.startTime);
      });
      observe("largest-contentful-paint", (entry) => (values.LCP = since(entry.startTime)));
    }

    // Layout shift: the worst burst. A burst ends after a quiet second, or after five seconds.
    let burst = 0;
    let first = 0;
    let last = 0;
    const shifts = observe("layout-shift", (entry) => {
      if (entry.hadRecentInput) return;
      if (entry.startTime - last > 1000 || entry.startTime - first > 5000) {
        burst = 0;
        first = entry.startTime;
      }
      burst += entry.value;
      last = entry.startTime;
      values.CLS = Math.max(values.CLS ?? 0, burst);
    });
    if (shifts) values.CLS ??= 0;

    // Interaction delay: the slowest interaction, passing over one outlier for every fifty.
    const slowest = new Map<number, number>();
    const interaction = (entry: Entry) => {
      if (!entry.interactionId) return;
      slowest.set(entry.interactionId, Math.max(slowest.get(entry.interactionId) ?? 0, entry.duration));
      const ordered = [...slowest].sort((a, b) => b[1] - a[1]);
      if (ordered.length > 10) slowest.delete(ordered.pop()![0]);
      const skip = Math.floor(((performance as { interactionCount?: number }).interactionCount ?? 0) / 50);
      values.INP = ordered[Math.min(skip, ordered.length - 1)]![1];
    };
    observe("event", interaction, { durationThreshold: 40 });
    observe("first-input", interaction);

    reportVitals = () => {
      if (!enabled()) return;
      for (const drain of drains) drain();
      for (const name in values) {
        const places = name === "CLS" ? 1000 : 1;
        const value = Math.round(values[name]! * places) / places;
        if (sent[name] !== value) push({ type: "vital", at: Date.now(), name, path: landing, props: { value: (sent[name] = value), load } });
      }
    };
  }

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
