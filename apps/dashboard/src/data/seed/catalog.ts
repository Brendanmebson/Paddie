import type { Channel, Project, SessionEvent } from "../types.ts";

export type PageDef = { path: string; title: string; weight: number; elements: string[] };

/** A step in the path a visitor with intent follows; `keep` is the share who reach it. */
export type JourneyStep =
  | { page: string; keep: number }
  | { event: string; keep: number; value?: [number, number]; kind?: SessionEvent["kind"] };

export type Profile = {
  project: Omit<Project, "createdAt">;
  dailySessions: number;
  /** Relative growth across the whole history window. */
  growth: number;
  weekend: number;
  pages: PageDef[];
  intent: number;
  journey: JourneyStep[];
  channels: [Channel, number][];
  countries: [string, number][];
  campaigns: { campaign: string; source: string; medium: string; channel: Channel; daysAgo: number }[];
  referrers: string[];
  searchTerms: string[];
  siteSearches: string[];
  outbound: string[];
  downloads: string[];
  forms: string[];
  errors: { message: string; source: string }[];
  plans: string[];
};

const page = (path: string, title: string, weight: number, ...elements: string[]): PageDef => ({
  path,
  title,
  weight,
  elements: elements.length ? elements : ["nav-home", "nav-contact"],
});

const base = (id: string, name: string, domain: string, timezone: string, currency: string): Profile["project"] => ({
  id,
  name,
  domain,
  timezone,
  currency,
  allowedOrigins: [`https://${domain}`, `https://www.${domain}`],
  plan: "free",
  retentionDays: 395,
});

export const PROFILES: Profile[] = [
  {
    project: base("northwind", "Northwind Store", "northwind.example", "Africa/Lagos", "NGN"),
    dailySessions: 150,
    growth: 0.6,
    weekend: 1.15,
    pages: [
      page("/", "Home", 34, "hero-shop-now", "nav-products", "newsletter-signup", "nav-cart"),
      page("/products", "All products", 22, "filter-category", "sort-price", "product-card"),
      page("/products/canvas-tote", "Canvas tote", 12, "add-to-cart", "size-guide", "gallery-next"),
      page("/products/field-jacket", "Field jacket", 9, "add-to-cart", "size-guide", "gallery-next"),
      page("/cart", "Cart", 4, "checkout-button", "remove-item"),
      page("/checkout", "Checkout", 2, "pay-button", "apply-coupon"),
      page("/checkout/success", "Order confirmed", 0, "continue-shopping"),
      page("/about", "About", 5),
      page("/contact", "Contact", 4, "send-message"),
    ],
    intent: 0.36,
    journey: [
      { page: "/products/canvas-tote", keep: 1 },
      { event: "add_to_cart", keep: 0.42 },
      { page: "/cart", keep: 0.78 },
      { page: "/checkout", keep: 0.66 },
      { event: "purchase", keep: 0.58, value: [6500, 48000] },
      { page: "/checkout/success", keep: 1 },
    ],
    channels: [
      ["Direct", 24],
      ["Organic search", 31],
      ["Social", 21],
      ["Referral", 9],
      ["Email", 7],
      ["Paid", 7],
      ["Unassigned", 1],
    ],
    countries: [
      ["Nigeria", 58],
      ["Ghana", 11],
      ["United Kingdom", 10],
      ["United States", 9],
      ["Kenya", 6],
      ["South Africa", 4],
      ["Germany", 2],
    ],
    campaigns: [
      { campaign: "holiday-sale", source: "instagram", medium: "paid_social", channel: "Paid", daysAgo: 12 },
      { campaign: "weekly-digest", source: "newsletter", medium: "email", channel: "Email", daysAgo: 40 },
      { campaign: "brand-search", source: "google", medium: "cpc", channel: "Paid", daysAgo: 120 },
    ],
    referrers: ["styleblog.example", "marketplace.example", "citypress.example"],
    searchTerms: ["canvas tote bag", "field jacket lagos", "northwind store"],
    siteSearches: ["tote", "jacket", "gift card", "returns"],
    outbound: ["instagram.com/northwind", "tracking.courier.example"],
    downloads: ["/files/size-guide.pdf", "/files/catalogue.pdf"],
    forms: ["contact", "newsletter"],
    errors: [
      { message: "TypeError: Cannot read properties of undefined (reading 'price')", source: "/assets/cart.js:212:18" },
      { message: "Error: Payment widget failed to load", source: "/assets/checkout.js:88:5" },
      { message: "ReferenceError: gtag is not defined", source: "/assets/app.js:14:3" },
    ],
    plans: [],
  },
  {
    project: base("atlas", "Atlas Docs", "atlasdocs.example", "Europe/London", "USD"),
    dailySessions: 95,
    growth: 0.9,
    weekend: 0.55,
    pages: [
      page("/", "Home", 24, "hero-get-started", "nav-docs", "nav-pricing"),
      page("/docs/getting-started", "Getting started", 26, "copy-snippet", "next-page"),
      page("/docs/api-reference", "API reference", 19, "copy-snippet", "toc-link"),
      page("/docs/webhooks", "Webhooks", 8, "copy-snippet", "toc-link"),
      page("/pricing", "Pricing", 9, "choose-plan", "faq-toggle"),
      page("/signup", "Create account", 3, "signup-button"),
      page("/welcome", "Welcome", 0, "open-dashboard"),
      page("/changelog", "Changelog", 6, "toc-link"),
      page("/blog/rate-limits", "Designing rate limits", 7, "toc-link"),
    ],
    intent: 0.2,
    journey: [
      { page: "/pricing", keep: 1 },
      { page: "/signup", keep: 0.48 },
      { event: "signup", keep: 0.52, value: [20, 20] },
      { page: "/welcome", keep: 1 },
    ],
    channels: [
      ["Direct", 27],
      ["Organic search", 44],
      ["Referral", 17],
      ["Social", 8],
      ["Email", 3],
      ["Unassigned", 1],
    ],
    countries: [
      ["United States", 34],
      ["India", 17],
      ["United Kingdom", 12],
      ["Germany", 10],
      ["Nigeria", 9],
      ["Canada", 7],
      ["Brazil", 6],
      ["Netherlands", 5],
    ],
    campaigns: [
      { campaign: "v2-launch", source: "newsletter", medium: "email", channel: "Email", daysAgo: 21 },
      { campaign: "dev-community", source: "devforum", medium: "social", channel: "Social", daysAgo: 70 },
    ],
    referrers: ["github.com", "devforum.example", "weeklyeng.example"],
    searchTerms: ["webhook retries", "atlas api docs", "idempotency keys"],
    siteSearches: ["webhooks", "pagination", "rate limit", "sdk"],
    outbound: ["github.com/atlas-docs", "status.atlasdocs.example"],
    downloads: ["/files/openapi.json", "/files/security-overview.pdf"],
    forms: ["signup", "feedback"],
    errors: [
      { message: "SyntaxError: Unexpected token '<' in JSON", source: "/assets/search.js:41:27" },
      { message: "TypeError: navigator.clipboard is undefined", source: "/assets/snippet.js:9:12" },
    ],
    plans: ["starter", "team"],
  },
  {
    project: base("harbor", "Harbor Clinic", "harborclinic.example", "Africa/Lagos", "NGN"),
    dailySessions: 48,
    growth: 0.25,
    weekend: 0.7,
    pages: [
      page("/", "Home", 38, "book-appointment", "call-now", "nav-services"),
      page("/services", "Services", 22, "service-card", "book-appointment"),
      page("/doctors", "Our doctors", 14, "doctor-profile"),
      page("/book", "Book an appointment", 8, "pick-time", "confirm-booking"),
      page("/book/confirmed", "Booking confirmed", 0, "add-to-calendar"),
      page("/insurance", "Insurance", 9, "call-now"),
      page("/contact", "Contact", 9, "send-message", "open-map"),
    ],
    intent: 0.24,
    journey: [
      { page: "/services", keep: 1 },
      { page: "/book", keep: 0.55 },
      { event: "appointment_booked", keep: 0.47, value: [15000, 15000] },
      { page: "/book/confirmed", keep: 1 },
    ],
    channels: [
      ["Direct", 30],
      ["Organic search", 49],
      ["Social", 11],
      ["Referral", 8],
      ["Email", 1],
      ["Unassigned", 1],
    ],
    countries: [
      ["Nigeria", 93],
      ["United Kingdom", 4],
      ["United States", 3],
    ],
    campaigns: [{ campaign: "flu-shots", source: "facebook", medium: "paid_social", channel: "Paid", daysAgo: 30 }],
    referrers: ["healthlisting.example", "citypress.example"],
    searchTerms: ["clinic near me", "harbor clinic", "paediatrician lekki"],
    siteSearches: ["vaccines", "insurance", "opening hours"],
    outbound: ["maps.google.com", "insurer.example"],
    downloads: ["/files/patient-form.pdf"],
    forms: ["appointment", "contact"],
    errors: [{ message: "Error: Time slot request timed out", source: "/assets/booking.js:130:9" }],
    plans: [],
  },
  {
    project: base("sandbox", "Sandbox", "sandbox.example", "UTC", "USD"),
    dailySessions: 7,
    growth: 0.1,
    weekend: 1.3,
    pages: [
      page("/", "Home", 50, "try-demo", "nav-about"),
      page("/demo", "Demo", 25, "run-demo", "reset-demo"),
      page("/demo/result", "Demo result", 0, "share-result"),
      page("/about", "About", 15),
    ],
    intent: 0.3,
    journey: [
      { page: "/demo", keep: 1 },
      { event: "demo_started", keep: 0.6 },
      { page: "/demo/result", keep: 0.7 },
    ],
    channels: [
      ["Direct", 55],
      ["Social", 25],
      ["Referral", 15],
      ["Organic search", 5],
    ],
    countries: [
      ["Nigeria", 50],
      ["United States", 30],
      ["India", 20],
    ],
    campaigns: [],
    referrers: ["github.com", "devforum.example"],
    searchTerms: ["sandbox demo"],
    siteSearches: ["export"],
    outbound: ["github.com/sandbox"],
    downloads: ["/files/sample.csv"],
    forms: ["feedback"],
    errors: [{ message: "RangeError: Maximum call stack size exceeded", source: "/assets/demo.js:57:2" }],
    plans: [],
  },
];
