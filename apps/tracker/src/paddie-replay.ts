// PADDIE session replay. Added with its own script tag, only on sites where recording is switched on.
// The build puts rrweb's recorder in front of this, so it must not import anything.
(() => {
  type Recorder = ((options: object) => (() => void) | undefined) & { takeFullSnapshot: (checkout?: boolean) => void };
  type Recorded = { type: number; timestamp: number; data: unknown };

  const FLUSH = 5_000;
  const REQUEST_BYTES = 1_000_000;
  const EVENT_BYTES = 1_900_000;
  const PAGE_BYTES = 6_000_000;
  const PAGE_TIME = 30 * 60_000;
  // Attributes that can carry what a person typed or who they are.
  const PRIVATE = /^(alt|title|aria-label|aria-description|aria-valuetext|placeholder|content|value|srcdoc|on.*)$/i;
  const LINKS = /^(href|src|action|formaction|poster|srcset|xlink:href)$/i;

  const script = document.currentScript as HTMLScriptElement | null;
  const key = script?.getAttribute("data-key");
  const page = window as unknown as { rrwebRecord?: { record: Recorder }; paddieReplay?: boolean };
  const record = page.rrwebRecord?.record;
  if (!script || !key || !record || page.paddieReplay) return;
  page.paddieReplay = true;
  const api = script.getAttribute("data-api") || new URL("/replay", script.src).href;

  const read = (store: () => Storage, name: string) => {
    try {
      return store().getItem(name);
    } catch {
      return null;
    }
  };
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const bot = nav.webdriver || /bot|crawl|spider|slurp|headless|lighthouse/i.test(nav.userAgent);
  const dnt = script.getAttribute("data-respect-dnt") !== "false" && (nav.doNotTrack === "1" || nav.globalPrivacyControl === true);
  const optedOut = () => read(() => localStorage, "paddie:off") === "1";
  if (bot || dnt || optedOut()) return;

  const address = (value: string) => {
    if (value.startsWith("#")) return value;
    if (/^\s*(mailto|tel|javascript|data):/i.test(value)) return "#";
    // Queries and fragments can carry tokens or personal details.
    return value.replace(/[?#].*$/, "");
  };

  /** Cleans every element description in an event, in place. */
  const scrub = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    for (const [name, child] of Object.entries(node)) {
      if (name === "attributes" && child && typeof child === "object" && !Array.isArray(child)) {
        const attributes = child as Record<string, unknown>;
        for (const [attribute, value] of Object.entries(attributes)) {
          // Short words such as data-state="open" are kept, since styles depend on them.
          const data = attribute.startsWith("data-") && !attribute.startsWith("data-paddie") && !/^[a-z-]{0,20}$/i.test(String(value));
          if (PRIVATE.test(attribute) || data) delete attributes[attribute];
          else if (LINKS.test(attribute) && typeof value === "string") attributes[attribute] = address(value);
        }
      } else if (name === "href" && typeof child === "string") {
        // The address of the page itself.
        (node as { href: string }).href = address(child);
      } else scrub(child);
    }
  };

  let queue: { json: string; bytes: number }[] = [];
  let sent = 0;
  let sending = false;
  let session = "";
  let stop: (() => void) | undefined;
  let timer = 0;
  let stopped = false;
  const started = Date.now();

  const end = () => {
    stopped = true;
    queue = [];
    clearInterval(timer);
    stop?.();
  };

  const flush = (leaving = false) => {
    if (stopped) return;
    if (optedOut() || Date.now() - started > PAGE_TIME || sent > PAGE_BYTES) return end();
    // The tracker names the session. Until it has, events wait.
    const current = (read(() => sessionStorage, "paddie:s") ?? "").split("|")[0];
    if (!current || !queue.length || (sending && !leaving)) return;
    if (session && current !== session) {
      // A new session needs its own picture of the page to start from.
      session = current;
      queue = [];
      record.takeFullSnapshot(true);
      return;
    }
    session = current;

    let count = 0;
    let bytes = 0;
    // A request made while leaving may carry 64 KB at most.
    const room = leaving ? 60_000 : REQUEST_BYTES;
    while (count < queue.length && (bytes + queue[count]!.bytes <= room || (count === 0 && !leaving))) bytes += queue[count++]!.bytes;
    if (!count) return;
    const batch = queue.splice(0, count);
    const body = `{"key":${JSON.stringify(key)},"session":${JSON.stringify(current)},"events":[${batch.map((e) => e.json).join(",")}]}`;
    sending = true;
    // text/plain keeps this a "simple" request, with no preflight.
    fetch(api, { method: "POST", body, keepalive: leaving, credentials: "omit", headers: { "content-type": "text/plain" } })
      .then((response) => {
        sending = false;
        if (response.ok) sent += bytes;
        else if (response.status === 429) queue = batch.concat(queue);
        // Switched off, full, or refused: stop rather than keep trying.
        else end();
      })
      .catch(() => {
        sending = false;
        queue = batch.concat(queue);
      });
  };

  stop = record({
    emit: (event: Recorded) => {
      if (stopped) return;
      scrub(event);
      const json = JSON.stringify(event);
      // A page too large to send cannot be played back at all.
      if (json.length > EVENT_BYTES) return end();
      queue.push({ json, bytes: json.length });
    },
    // Everything typed or written on the page is masked, unless an element says otherwise.
    maskAllInputs: true,
    maskTextSelector: "*",
    maskTextFn: (text: string, element: Element | null) => (element?.closest("[data-paddie-unmask]") ? text : text.replace(/\S/g, "*")),
    blockSelector: "img,picture,video,audio,canvas,iframe,object,embed,[data-paddie-block]",
    slimDOMOptions: "all",
    sampling: { scroll: 150, input: "last" },
  });

  timer = window.setInterval(flush, FLUSH);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush(true);
  });
  addEventListener("pagehide", () => flush(true));
})();
