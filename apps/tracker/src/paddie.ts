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
