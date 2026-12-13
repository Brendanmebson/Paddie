/** Where each company publishes its own icon. Only these addresses are ever fetched. */
export const LOGO_SOURCES = {
  google: "https://www.google.com/favicon.ico",
  chrome: "https://www.google.com/chrome/static/images/favicons/favicon-32x32.png",
  android: "https://www.android.com/favicon.ico",
  x: "https://x.com/favicon.ico",
  instagram: "https://www.instagram.com/favicon.ico",
  facebook: "https://www.facebook.com/favicon.ico",
  linkedin: "https://static.licdn.com/aero-v1/sc/h/al2o9zrvru7aqj8e1x2rzsrca",
  youtube: "https://youtube.com/favicon.ico",
  bing: "https://www.bing.com/favicon.ico",
  duckduckgo: "https://duckduckgo.com/favicon.ico",
  github: "https://github.com/favicon.ico",
  firefox: "https://www.firefox.com/favicon.ico",
  apple: "https://www.apple.com/favicon.ico",
  microsoft: "https://www.microsoft.com/favicon.ico",
  edge: "https://edgestatic.azureedge.net/welcome/static/favicon.png",
} as const;

export type LogoId = keyof typeof LOGO_SOURCES;

/** Referrers, campaign sources, browsers and operating systems that belong to a company. */
const NAMES: Record<string, LogoId> = {
  "google.com": "google",
  google: "google",
  "x.com": "x",
  "instagram.com": "instagram",
  instagram: "instagram",
  "facebook.com": "facebook",
  facebook: "facebook",
  "linkedin.com": "linkedin",
  linkedin: "linkedin",
  "youtube.com": "youtube",
  "bing.com": "bing",
  "duckduckgo.com": "duckduckgo",
  "github.com": "github",
  chrome: "chrome",
  safari: "apple",
  firefox: "firefox",
  edge: "edge",
  windows: "microsoft",
  macos: "apple",
  ios: "apple",
  ipados: "apple",
  android: "android",
};

export const logoFor = (name: string): LogoId | undefined => NAMES[name.toLowerCase()];
export const isLogoId = (id: string): id is LogoId => Object.hasOwn(LOGO_SOURCES, id);
