import { z } from "zod";
import { ANALYTICS_ROLES, formatCsvRow } from "./analytics";

export const LOCALIZATION_ROLES = ANALYTICS_ROLES;
export const LOCALIZATION_ANALYSIS_BASIS =
  "STRUCTURAL_LOCALE_HEURISTIC" as const;
export const LOCALIZATION_METHODOLOGY_NOTICE =
  "Evaluates persisted workspace settings (timezone, Brand Brain market/languages/voice/humor/CTA), non-expired workspace seasonal/audience research records, and lexical signals in saved drafts (currency symbols, foreign timezone tokens, idiom/terminology mismatches, script coverage, CTA phrasing). Automated native idiomatic translation and live regional trend verification remain open for human cultural review.";

export const TARGET_LOCALES = [
  "IN_EN_HINGLISH",
  "IN_HI",
  "US_EN",
  "UK_EN",
  "UAE_EN",
  "SG_EN",
  "EU_DE",
  "JP_JA",
] as const;

export type TargetLocale = (typeof TARGET_LOCALES)[number];

export interface LocaleMarketProfile {
  code: TargetLocale;
  label: string;
  countryOrRegion: string;
  primaryLanguage: string;
  secondaryRegister: string;
  scriptHint: "LATIN" | "DEVANAGARI_OR_ROMAN" | "JAPANESE";
  currencyCode: "INR" | "USD" | "GBP" | "AED" | "SGD" | "EUR" | "JPY";
  currencySymbol: string;
  primaryTimezones: string[];
  timezoneDisplayLabel: string;
  culturalGuidance: string;
  humorGuidance: string;
  examplesGuidance: string;
  ctaGuidance: string;
  localTerminologyExamples: string[];
  seasonalMilestones: string[];
  foreignCurrencyPatterns: Array<{ code: string; regex: RegExp }>;
  foreignTimezoneRegex: RegExp;
  mismatchedTerminology: Array<{
    term: string;
    suggestion: string;
    regex: RegExp;
  }>;
}

export const LOCALE_PROFILES: Record<TargetLocale, LocaleMarketProfile> = {
  IN_EN_HINGLISH: {
    code: "IN_EN_HINGLISH",
    label: "India (English / Hinglish)",
    countryOrRegion: "India",
    primaryLanguage: "English + conversational Hinglish",
    secondaryRegister: "Natural everyday urban/tier-2 relatable mix",
    scriptHint: "LATIN",
    currencyCode: "INR",
    currencySymbol: "₹",
    primaryTimezones: ["Asia/Kolkata", "Asia/Calcutta"],
    timezoneDisplayLabel: "IST (Asia/Kolkata)",
    culturalGuidance:
      "Ground examples in everyday Indian buyer realities (UPI speed, cricket/IPL moments, family decisions, festival gifting, kirana/D2C comparison).",
    humorGuidance:
      "Use warm observational banter and Hinglish punchlines sparingly; avoid US-centric sarcasm or obscure Western pop idioms.",
    examplesGuidance:
      "Anchor numbers in INR (₹499, ₹1,999, lakh/crore where financial) rather than dollars or miles.",
    ctaGuidance:
      "Actionable low-friction CTAs work best (e.g., DM keyword, WhatsApp/link-in-bio, UPI/COD mention where relevant).",
    localTerminologyExamples: [
      "UPI",
      "COD",
      "EMI",
      "lakh / crore",
      "tiered pin-codes",
      "chai-break routine",
      "festive combo",
    ],
    seasonalMilestones: [
      "Republic Day / Winter clearance",
      "Holi & Financial Year-End (Mar)",
      "IPL Season (Mar-May)",
      "Monsoon Care & Back-to-Campus",
      "Independence Day Sales (Aug)",
      "Ganesh Chaturthi / Onam / Navratri-Durga Puja",
      "Diwali & Wedding Season (Oct-Dec)",
    ],
    foreignCurrencyPatterns: [
      { code: "USD ($)", regex: /(?:^|[\s(])\$\s*\d|\bUSD\b/i },
      { code: "EUR (€)", regex: /€\s*\d|\bEUR\b/i },
      { code: "GBP (£)", regex: /£\s*\d|\bGBP\b/i },
    ],
    foreignTimezoneRegex: /\b(?:PST|PDT|EST|EDT|CST|CET|CEST|BST|GMT|JST)\b/i,
    mismatchedTerminology: [
      {
        term: "zip code",
        suggestion: "PIN code",
        regex: /\bzip\s*code\b/i,
      },
      {
        term: "sales tax",
        suggestion: "GST",
        regex: /\bsales\s+tax\b/i,
      },
      {
        term: "401k",
        suggestion: "NPS / PPF / mutual fund SIP",
        regex: /\b401k\b/i,
      },
      {
        term: "Black Friday",
        suggestion: "Diwali / Festive Season Sale (unless global brand sale)",
        regex: /\bthanksgiving\b/i,
      },
      {
        term: "bucks",
        suggestion: "rupees / ₹",
        regex: /\b\d+\s+bucks\b/i,
      },
    ],
  },
  IN_HI: {
    code: "IN_HI",
    label: "India (Hindi / Devanagari)",
    countryOrRegion: "India",
    primaryLanguage: "Hindi (Devanagari)",
    secondaryRegister:
      "Accessible spoken Hindi; avoid overly Sanskritized phrasing",
    scriptHint: "DEVANAGARI_OR_ROMAN",
    currencyCode: "INR",
    currencySymbol: "₹",
    primaryTimezones: ["Asia/Kolkata", "Asia/Calcutta"],
    timezoneDisplayLabel: "IST (Asia/Kolkata)",
    culturalGuidance:
      "Write natural Hindi hooks and family/community relatable analogies; keep English product technical nouns readable.",
    humorGuidance:
      "Relatable situational wit resonates better than literal English pun translations.",
    examplesGuidance:
      "Express prices in ₹ and local household/workplace contexts familiar in Hindi-speaking markets.",
    ctaGuidance:
      "Clear direct Hindi CTA ('नीचे कमेंट करें', 'लिंक बायो में देखें', 'WhatsApp पर जुड़ें').",
    localTerminologyExamples: [
      "यूपीआई (UPI)",
      "बचत / ऑफर",
      "कमेंट करें",
      "होम डिलीवरी",
    ],
    seasonalMilestones: [
      "होली / नवरात्रि",
      "रक्षाबंधन / स्वतंत्रता दिवस",
      "दिवाली व शादी का सीज़न",
      "साल के अंत की सेल",
    ],
    foreignCurrencyPatterns: [
      { code: "USD ($)", regex: /(?:^|[\s(])\$\s*\d|\bUSD\b/i },
      { code: "EUR (€)", regex: /€\s*\d|\bEUR\b/i },
      { code: "GBP (£)", regex: /£\s*\d|\bGBP\b/i },
    ],
    foreignTimezoneRegex: /\b(?:PST|PDT|EST|EDT|CST|CET|BST|JST)\b/i,
    mismatchedTerminology: [
      {
        term: "zip code",
        suggestion: "पिन कोड (PIN code)",
        regex: /\bzip\s*code\b/i,
      },
      {
        term: "sales tax",
        suggestion: "जीएसटी (GST)",
        regex: /\bsales\s+tax\b/i,
      },
    ],
  },
  US_EN: {
    code: "US_EN",
    label: "United States (English)",
    countryOrRegion: "United States",
    primaryLanguage: "US English",
    secondaryRegister: "Direct outcome-first hook + tight proof",
    scriptHint: "LATIN",
    currencyCode: "USD",
    currencySymbol: "$",
    primaryTimezones: [
      "America/New_York",
      "America/Chicago",
      "America/Denver",
      "America/Los_Angeles",
    ],
    timezoneDisplayLabel: "US ET / PT",
    culturalGuidance:
      "Lead quickly with personal ROI, speed, and concrete social proof tailored to US buyer habits.",
    humorGuidance:
      "Self-aware brevity, dry wit, and crisp pattern interrupts outperform slow setups.",
    examplesGuidance:
      "Use USD ($), miles/ounces/lbs where physical, US ZIP codes.",
    ctaGuidance:
      "Concise verb-first CTA ('Comment GUIDE', 'Grab the checklist', 'Link in bio').",
    localTerminologyExamples: [
      "ZIP code",
      "free shipping",
      "SMS waitlist",
      "ROI breakdown",
    ],
    seasonalMilestones: [
      "Super Bowl / Tax Season",
      "Memorial Day & Summer Kickoff",
      "Back to School (Aug)",
      "Labor Day & Q4 BFCM / Thanksgiving",
      "Holiday Gift Guides (Dec)",
    ],
    foreignCurrencyPatterns: [
      { code: "INR (₹)", regex: /₹\s*\d|\bINR\b|\blakh\b|\bcrore\b/i },
      { code: "GBP (£)", regex: /£\s*\d|\bGBP\b/i },
      { code: "EUR (€)", regex: /€\s*\d|\bEUR\b/i },
    ],
    foreignTimezoneRegex: /\b(?:IST|BST|CET|JST|AEST)\b/i,
    mismatchedTerminology: [
      { term: "PIN code", suggestion: "ZIP code", regex: /\bpin\s*code\b/i },
      {
        term: "GST / VAT",
        suggestion: "sales tax (where applicable)",
        regex: /\b(?:GST|VAT)\b/i,
      },
      {
        term: "lakh / crore",
        suggestion: "hundred thousand / ten million",
        regex: /\b(?:lakh|crore)\b/i,
      },
    ],
  },
  UK_EN: {
    code: "UK_EN",
    label: "United Kingdom (English)",
    countryOrRegion: "United Kingdom",
    primaryLanguage: "UK English",
    secondaryRegister: "Conversational clarity with restrained hype",
    scriptHint: "LATIN",
    currencyCode: "GBP",
    currencySymbol: "£",
    primaryTimezones: ["Europe/London"],
    timezoneDisplayLabel: "GMT / BST (Europe/London)",
    culturalGuidance:
      "Prefer British spelling (colour, favour, organise) and avoid over-hyped exclamation-heavy phrasing.",
    humorGuidance:
      "Dry understatement and pragmatic irony tend to land better than loud US infomercial hype.",
    examplesGuidance:
      "Price in GBP (£), quote UK postcodes and Bank Holiday weekends.",
    ctaGuidance:
      "Polite direct prompt ('Have a look via the link', 'Drop a question below').",
    localTerminologyExamples: [
      "postcode",
      "VAT included",
      "Bank Holiday",
      "queue",
      "fortnight",
    ],
    seasonalMilestones: [
      "January Reset",
      "Easter Bank Holidays",
      "Summer Holidays / Glastonbury",
      "Back to School (Sep)",
      "Black Friday & Boxing Day",
    ],
    foreignCurrencyPatterns: [
      { code: "INR (₹)", regex: /₹\s*\d|\bINR\b|\blakh\b/i },
      { code: "USD ($)", regex: /(?:^|[\s(])\$\s*\d|\bUSD\b/i },
      { code: "EUR (€)", regex: /€\s*\d|\bEUR\b/i },
    ],
    foreignTimezoneRegex: /\b(?:PST|PDT|EST|EDT|IST|JST)\b/i,
    mismatchedTerminology: [
      { term: "zip code", suggestion: "postcode", regex: /\bzip\s*code\b/i },
      {
        term: "color / optimize",
        suggestion: "Consider UK spelling (colour / optimise)",
        regex: /\b(?:color|favor)\b/i,
      },
    ],
  },
  UAE_EN: {
    code: "UAE_EN",
    label: "UAE & GCC (English)",
    countryOrRegion: "UAE / MENA",
    primaryLanguage: "International English (Gulf context)",
    secondaryRegister: "Aspirational, hospitable, multicultural",
    scriptHint: "LATIN",
    currencyCode: "AED",
    currencySymbol: "AED ",
    primaryTimezones: ["Asia/Dubai"],
    timezoneDisplayLabel: "GST (Asia/Dubai)",
    culturalGuidance:
      "Reflect multicultural Gulf audiences cleanly, align hospitality/gifting cues respectfully around Ramadan and Eid.",
    humorGuidance:
      "Clean, inclusive relatable humor; avoid culturally insensitive alcohol/holiday assumptions.",
    examplesGuidance:
      "Use AED pricing and UAE/GCC delivery timelines (same-day Dubai/Abu Dhabi).",
    ctaGuidance:
      "WhatsApp / Concierge / Link-in-bio hospitality-oriented CTAs perform reliably.",
    localTerminologyExamples: [
      "AED",
      "GCC delivery",
      "UAE residents",
      "WhatsApp concierge",
      "Eid gifting",
    ],
    seasonalMilestones: [
      "Dubai Shopping Festival (Jan)",
      "Ramadan Preparation & Suhoor/Iftar",
      "Eid al-Fitr & Eid al-Adha",
      "Back to School (Late Aug)",
      "UAE National Day (Dec 2)",
    ],
    foreignCurrencyPatterns: [
      { code: "INR (₹)", regex: /₹\s*\d|\bINR\b|\blakh\b/i },
      { code: "GBP (£)", regex: /£\s*\d|\bGBP\b/i },
    ],
    foreignTimezoneRegex: /\b(?:PST|PDT|EST|EDT|JST)\b/i,
    mismatchedTerminology: [
      {
        term: "Thanksgiving",
        suggestion: "UAE National Day / Festive Season",
        regex: /\bthanksgiving\b/i,
      },
    ],
  },
  SG_EN: {
    code: "SG_EN",
    label: "Singapore (English)",
    countryOrRegion: "Singapore / APAC",
    primaryLanguage: "Singapore / International English",
    secondaryRegister: "Fast, pragmatic, value-dense",
    scriptHint: "LATIN",
    currencyCode: "SGD",
    currencySymbol: "S$",
    primaryTimezones: ["Asia/Singapore"],
    timezoneDisplayLabel: "SGT (Asia/Singapore)",
    culturalGuidance:
      "Keep claims crisp, data-backed, and time-efficient for urban commuters and SMB teams.",
    humorGuidance:
      "Light workplace/commute wit works well; avoid forced Singlish unless brand-authentic.",
    examplesGuidance:
      "Show S$ / SGD pricing, PayNow / Grab / MRT-commute time references.",
    ctaGuidance:
      "Direct utility CTAs ('Save this breakdown', 'Book a 10-min slot').",
    localTerminologyExamples: [
      "S$",
      "PayNow",
      "GST",
      "National Day",
      "APAC team",
    ],
    seasonalMilestones: [
      "Chinese New Year (Jan-Feb)",
      "Hari Raya Aidilfitri / Vesak Day",
      "Great Singapore Sale & National Day (Aug)",
      "9.9 / 11.11 / 12.12 Double-Day Sales",
    ],
    foreignCurrencyPatterns: [
      { code: "INR (₹)", regex: /₹\s*\d|\bINR\b/i },
      { code: "GBP (£)", regex: /£\s*\d|\bGBP\b/i },
    ],
    foreignTimezoneRegex: /\b(?:PST|PDT|EST|EDT|CET)\b/i,
    mismatchedTerminology: [
      { term: "zip code", suggestion: "postal code", regex: /\bzip\s*code\b/i },
    ],
  },
  EU_DE: {
    code: "EU_DE",
    label: "Germany / DACH (German)",
    countryOrRegion: "Germany / DACH",
    primaryLanguage: "German (Deutsch)",
    secondaryRegister: "Structured, trustworthy, privacy-conscious",
    scriptHint: "LATIN",
    currencyCode: "EUR",
    currencySymbol: "€",
    primaryTimezones: ["Europe/Berlin", "Europe/Zurich", "Europe/Vienna"],
    timezoneDisplayLabel: "CET / CEST (Europe/Berlin)",
    culturalGuidance:
      "Lead with verifiable facts, clear Datenschutz/GDPR respect, and avoid exaggerated claims.",
    humorGuidance:
      "Clever wordplay or understated irony; avoid overly familiarity-presuming slang.",
    examplesGuidance:
      "Price in EUR (€) incl. MwSt disclosures where pricing appears; DACH postal codes (PLZ).",
    ctaGuidance:
      "Informative, low-pressure CTAs ('Mehr erfahren', 'Checkliste herunterladen').",
    localTerminologyExamples: [
      "inkl. MwSt.",
      "DSGVO-konform",
      "PLZ",
      "Link in der Bio",
    ],
    seasonalMilestones: [
      "Frühjahrsstart / Ostern",
      "Sommerpause & Back-to-Work (Sep)",
      "Black Week (Nov)",
      "Adventszeit & Weihnachten (Dec)",
    ],
    foreignCurrencyPatterns: [
      { code: "USD ($)", regex: /(?:^|[\s(])\$\s*\d|\bUSD\b/i },
      { code: "INR (₹)", regex: /₹\s*\d|\bINR\b/i },
      { code: "GBP (£)", regex: /£\s*\d|\bGBP\b/i },
    ],
    foreignTimezoneRegex: /\b(?:PST|EST|IST|JST)\b/i,
    mismatchedTerminology: [
      {
        term: "zip code",
        suggestion: "Postleitzahl (PLZ)",
        regex: /\bzip\s*code\b/i,
      },
    ],
  },
  JP_JA: {
    code: "JP_JA",
    label: "Japan (Japanese)",
    countryOrRegion: "Japan",
    primaryLanguage: "Japanese (日本語)",
    secondaryRegister: "Polite Desu/Masu baseline; seasonal courtesy",
    scriptHint: "JAPANESE",
    currencyCode: "JPY",
    currencySymbol: "¥",
    primaryTimezones: ["Asia/Tokyo"],
    timezoneDisplayLabel: "JST (Asia/Tokyo)",
    culturalGuidance:
      "Respect seasonal greetings, clean visual hierarchy, and thorough specification clarity.",
    humorGuidance:
      "Subtle observational humor and visual storytelling over aggressive confrontation.",
    examplesGuidance: "Use ¥ (tax-included 税込 vs 税抜 clarity) cleanly.",
    ctaGuidance:
      "Respectful invitation CTAs ('詳細はプロフィールのリンクからご覧ください').",
    localTerminologyExamples: [
      "税込 (tax-included)",
      "保存する",
      "プロフィールリンク",
    ],
    seasonalMilestones: [
      "Shogatsu / New Year (Jan)",
      "Sakura / New Fiscal & School Year (Apr)",
      "Golden Week (Late Apr-May)",
      "Obon / Summer Gift Season (Aug)",
      "Year-end / Nenmatsu (Dec)",
    ],
    foreignCurrencyPatterns: [
      { code: "USD ($)", regex: /(?:^|[\s(])\$\s*\d|\bUSD\b/i },
      { code: "INR (₹)", regex: /₹\s*\d|\bINR\b/i },
    ],
    foreignTimezoneRegex: /\b(?:PST|EST|IST|GMT|CET)\b/i,
    mismatchedTerminology: [
      {
        term: "zip code",
        suggestion: "郵便番号 (postal code)",
        regex: /\bzip\s*code\b/i,
      },
    ],
  },
};

export function inferDefaultTargetLocale(timezone: string): TargetLocale {
  const tz = timezone.trim();
  for (const profile of Object.values(LOCALE_PROFILES)) {
    if (profile.primaryTimezones.includes(tz)) return profile.code;
  }
  if (tz.startsWith("America/")) return "US_EN";
  if (tz.startsWith("Europe/London")) return "UK_EN";
  if (tz.startsWith("Europe/")) return "EU_DE";
  if (tz.startsWith("Asia/Tokyo")) return "JP_JA";
  if (tz.startsWith("Asia/Dubai")) return "UAE_EN";
  if (tz.startsWith("Asia/Singapore")) return "SG_EN";
  return "IN_EN_HINGLISH";
}

export const localizationAuditQuerySchema = z
  .object({
    targetLocale: z.enum(TARGET_LOCALES).optional(),
    skip: z.coerce.number().int().min(0).max(10000).default(0),
    take: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const localizationCheckInputSchema = z
  .object({
    targetLocale: z.enum(TARGET_LOCALES),
    platform: z.string().trim().min(1).max(40).default("Instagram"),
    title: z.string().trim().min(1).max(200),
    hook: z.string().trim().max(1000).default(""),
    body: z.string().trim().max(10000).default(""),
    cta: z.string().trim().max(1000).default(""),
  })
  .strict();

export const localizationExportQuerySchema = z
  .object({
    format: z.enum(["csv", "json"]).default("csv"),
    targetLocale: z.enum(TARGET_LOCALES).optional(),
    skip: z.coerce.number().int().min(0).max(10000).default(0),
    take: z.coerce.number().int().min(1).max(100).default(100),
  })
  .strict();

export type LocalizationAuditQuery = z.output<
  typeof localizationAuditQuerySchema
>;
export type LocalizationCheckInput = z.output<
  typeof localizationCheckInputSchema
>;
export type LocalizationExportQuery = z.output<
  typeof localizationExportQuerySchema
>;

export interface LocalizationContentInput {
  id: string;
  title: string;
  platform: string;
  format: string;
  status: string;
  hook: string;
  body: string;
  cta: string;
  updatedAt: Date;
}

export interface LocalizationResearchInput {
  id: string;
  title: string;
  category: string;
  market: string;
  language: string;
  summary: string;
  observedAt: Date | null;
}

export interface LocalizationIssue {
  dimension:
    | "LANGUAGE"
    | "CURRENCY"
    | "TIMEZONE"
    | "TERMINOLOGY"
    | "CTA"
    | "CULTURAL_REFERENCES"
    | "SEASONAL_EVENTS";
  severity: "WARNING" | "INFO";
  message: string;
  suggestion: string;
}

export interface ContentLocalizationEvaluation {
  contentId: string;
  title: string;
  platform: string;
  format: string;
  status: string;
  targetLocale: TargetLocale;
  readinessScore: number;
  readinessTier:
    "READY_FOR_NATIVE_REVIEW" | "NEEDS_ADAPTATION" | "HIGH_FRICTION";
  detectedForeignCurrencies: string[];
  detectedForeignTimezones: string[];
  detectedTerminologyFlags: string[];
  hasCta: boolean;
  seasonalCueMatched: boolean;
  issues: LocalizationIssue[];
  recommendations: string[];
  updatedAt: string;
}

export function evaluateTextLocalization(input: {
  contentId: string;
  title: string;
  platform: string;
  format: string;
  status: string;
  hook: string;
  body: string;
  cta: string;
  updatedAt?: Date;
  workspaceTimezone: string;
  profile: LocaleMarketProfile;
  matchingSeasonalTitles: string[];
}): ContentLocalizationEvaluation {
  const combined = `${input.title}\n${input.hook}\n${input.body}\n${input.cta}`;
  const issues: LocalizationIssue[] = [];
  const recommendations: string[] = [];

  // 1. Script / language check
  if (input.profile.code === "IN_HI") {
    const hasDevanagari = /[\u0900-\u097F]/.test(combined);
    if (!hasDevanagari) {
      issues.push({
        dimension: "LANGUAGE",
        severity: "WARNING",
        message: "No Devanagari script detected for Hindi (IN_HI) target.",
        suggestion:
          "Rewrite customer-facing hooks, captions, and CTAs in natural Devanagari Hindi (keeping only familiar product terms in Latin if needed).",
      });
    }
  } else if (input.profile.code === "JP_JA") {
    const hasJapanese = /[\u3040-\u30FF\u4E00-\u9FAF]/.test(combined);
    if (!hasJapanese) {
      issues.push({
        dimension: "LANGUAGE",
        severity: "WARNING",
        message:
          "No Japanese kana/kanji script detected for Japan (JP_JA) target.",
        suggestion:
          "Adapt headline, captions, and respectful closing CTA into natural Japanese before production.",
      });
    }
  }

  // 2. Currency check
  const detectedForeignCurrencies: string[] = [];
  for (const pat of input.profile.foreignCurrencyPatterns) {
    if (pat.regex.test(combined)) {
      detectedForeignCurrencies.push(pat.code);
      issues.push({
        dimension: "CURRENCY",
        severity: "WARNING",
        message: `Contains ${pat.code} pricing/currency while targeting ${input.profile.currencyCode} (${input.profile.currencySymbol}).`,
        suggestion: `Convert examples and offers into ${input.profile.currencyCode} (${input.profile.currencySymbol}) using authentic local price points.`,
      });
    }
  }

  // 3. Timezone & scheduling alignment check
  const tzMatches = combined.match(
    new RegExp(input.profile.foreignTimezoneRegex.source, "gi"),
  );
  const detectedForeignTimezones = tzMatches ? [...new Set(tzMatches)] : [];
  if (detectedForeignTimezones.length > 0) {
    issues.push({
      dimension: "TIMEZONE",
      severity: "WARNING",
      message: `References external timezone(s) (${detectedForeignTimezones.join(", ")}) for ${input.profile.timezoneDisplayLabel} audience.`,
      suggestion: `Convert webinar/live timestamps or deadlines to ${input.profile.timezoneDisplayLabel}.`,
    });
  }
  if (!input.profile.primaryTimezones.includes(input.workspaceTimezone)) {
    recommendations.push(
      `Workspace timezone (${input.workspaceTimezone}) differs from ${input.profile.timezoneDisplayLabel}; verify publish slots align with local viewer peak hours.`,
    );
  }

  // 4. Local terminology & cultural idioms check
  const detectedTerminologyFlags: string[] = [];
  for (const rule of input.profile.mismatchedTerminology) {
    if (rule.regex.test(combined)) {
      detectedTerminologyFlags.push(rule.term);
      issues.push({
        dimension: "TERMINOLOGY",
        severity: "WARNING",
        message: `Detected "${rule.term}" which can feel foreign in ${input.profile.countryOrRegion}.`,
        suggestion: `Consider replacing "${rule.term}" with ${rule.suggestion}.`,
      });
    }
  }

  // 5. CTA check
  const hasCta = input.cta.trim().length >= 3;
  if (!hasCta) {
    issues.push({
      dimension: "CTA",
      severity: "WARNING",
      message: "Missing explicit CTA for localized conversion.",
      suggestion: input.profile.ctaGuidance,
    });
  }

  // 6. Seasonal events check
  const lower = combined.toLowerCase();
  const seasonalTokens = [
    ...input.profile.seasonalMilestones.flatMap((m) =>
      m
        .toLowerCase()
        .split(/[^a-z0-9\u0900-\u097f]+/)
        .filter((w) => w.length >= 4),
    ),
    ...input.matchingSeasonalTitles.flatMap((t) =>
      t
        .toLowerCase()
        .split(/[^a-z0-9\u0900-\u097f]+/)
        .filter((w) => w.length >= 4),
    ),
  ];
  const seasonalCueMatched = seasonalTokens.some((tok) => lower.includes(tok));
  if (!seasonalCueMatched && input.matchingSeasonalTitles.length > 0) {
    recommendations.push(
      `Workspace has active seasonal research (${input.matchingSeasonalTitles.slice(0, 2).join("; ")}); consider weaving a timely reference where relevant.`,
    );
  }

  if (recommendations.length === 0 && issues.length === 0) {
    recommendations.push(
      `Passes structural ${input.profile.label} checks; confirm natural humor, examples, and tone with a native reviewer before final approval.`,
    );
  } else {
    recommendations.push(input.profile.humorGuidance);
  }

  let penalty = 0;
  for (const issue of issues) {
    penalty += issue.severity === "WARNING" ? 20 : 8;
  }
  const readinessScore = Math.max(0, 100 - penalty);
  const readinessTier =
    readinessScore >= 80
      ? "READY_FOR_NATIVE_REVIEW"
      : readinessScore >= 50
        ? "NEEDS_ADAPTATION"
        : "HIGH_FRICTION";

  return {
    contentId: input.contentId,
    title: input.title,
    platform: input.platform,
    format: input.format,
    status: input.status,
    targetLocale: input.profile.code,
    readinessScore,
    readinessTier,
    detectedForeignCurrencies,
    detectedForeignTimezones,
    detectedTerminologyFlags,
    hasCta,
    seasonalCueMatched,
    issues,
    recommendations,
    updatedAt: (input.updatedAt ?? new Date()).toISOString(),
  };
}

export interface LocalizationCoverage {
  complete: boolean;
  contentsComplete: boolean;
  seasonalComplete: boolean;
  evaluatedContents: number;
  totalTenantContents: number;
  evaluatedSeasonal: number;
  totalTenantSeasonal: number;
  disclosure: string | null;
}

export interface LocalizationAuditReport {
  readOnly: true;
  organizationId: string;
  organizationName: string;
  workspaceTimezone: string;
  settingsRevision?: number;
  targetLocale: TargetLocale;
  availableLocales: Array<{
    code: TargetLocale;
    label: string;
    currencyCode: string;
    timezoneDisplayLabel: string;
  }>;
  analysisBasis: typeof LOCALIZATION_ANALYSIS_BASIS;
  methodologyNotice: string;
  generatedAt: string;
  coverage: LocalizationCoverage;
  brandContext: {
    hasBrandBrain: boolean;
    declaredMarket: string;
    declaredLanguages: string;
    brandHumorTone: string;
    brandCtaStyle: string;
    avoidListPresent: boolean;
  };
  profileGuide: {
    code: TargetLocale;
    label: string;
    countryOrRegion: string;
    primaryLanguage: string;
    secondaryRegister: string;
    currencyCode: string;
    currencySymbol: string;
    timezoneDisplayLabel: string;
    timezoneMatchesWorkspace: boolean;
    culturalGuidance: string;
    humorGuidance: string;
    examplesGuidance: string;
    ctaGuidance: string;
    localTerminologyExamples: string[];
    seasonalMilestones: string[];
  };
  workspaceSeasonalResearch: Array<{
    id: string;
    title: string;
    category: string;
    market: string;
    language: string;
    observedAt: string | null;
  }>;
  summary: {
    auditedDraftCount: number;
    avgReadinessScore: number | null;
    readyForNativeReviewCount: number;
    needsAdaptationCount: number;
    highFrictionCount: number;
    currencyMismatchCount: number;
    timezoneMismatchCount: number;
    terminologyFlagCount: number;
    missingCtaCount: number;
    matchingSeasonalRecordsCount: number;
  };
  pagination: {
    totalCount: number;
    skip: number;
    take: number;
    hasMore: boolean;
    truncated: boolean;
  };
  items: ContentLocalizationEvaluation[];
}

export function buildLocalizationAuditReport(input: {
  organizationId: string;
  organizationName: string;
  workspaceTimezone: string;
  settingsRevision?: number;
  brandProfile: Record<string, unknown> | null;
  creativeDna: Record<string, unknown> | null;
  contents: LocalizationContentInput[];
  seasonalResearch: LocalizationResearchInput[];
  query: LocalizationAuditQuery;
  now?: Date;
  coverage?: LocalizationCoverage;
}): LocalizationAuditReport {
  const targetLocale =
    input.query.targetLocale ??
    inferDefaultTargetLocale(input.workspaceTimezone);
  const profile = LOCALE_PROFILES[targetLocale];

  const bp = input.brandProfile ?? {};
  const dna = input.creativeDna ?? {};
  const declaredMarket = typeof bp.market === "string" ? bp.market : "";
  const declaredLanguages =
    typeof bp.languages === "string" ? bp.languages : "";
  const brandHumorTone = typeof dna.humor === "string" ? dna.humor : "";
  const brandCtaStyle = typeof dna.ctaStyle === "string" ? dna.ctaStyle : "";
  const avoidListPresent =
    typeof dna.avoid === "string" && dna.avoid.trim().length > 0;

  const regionToken = profile.countryOrRegion
    .toLowerCase()
    .split("/")[0]!
    .trim();
  const matchingSeasonal = input.seasonalResearch.filter((r) => {
    const m = r.market.toLowerCase();
    return !m || m.includes(regionToken) || m.includes("global");
  });
  const matchingTitles = matchingSeasonal.map((r) => r.title);

  const evaluations = input.contents.map((c) =>
    evaluateTextLocalization({
      contentId: c.id,
      title: c.title,
      platform: c.platform,
      format: c.format,
      status: c.status,
      hook: c.hook,
      body: c.body,
      cta: c.cta,
      updatedAt: c.updatedAt,
      workspaceTimezone: input.workspaceTimezone,
      profile,
      matchingSeasonalTitles: matchingTitles,
    }),
  );

  let readyCount = 0;
  let adaptCount = 0;
  let frictionCount = 0;
  let currencyCount = 0;
  let tzCount = 0;
  let termCount = 0;
  let missingCtaCount = 0;
  let scoreSum = 0;

  for (const ev of evaluations) {
    scoreSum += ev.readinessScore;
    if (ev.readinessTier === "READY_FOR_NATIVE_REVIEW") readyCount += 1;
    else if (ev.readinessTier === "NEEDS_ADAPTATION") adaptCount += 1;
    else frictionCount += 1;
    if (ev.detectedForeignCurrencies.length > 0) currencyCount += 1;
    if (ev.detectedForeignTimezones.length > 0) tzCount += 1;
    if (ev.detectedTerminologyFlags.length > 0) termCount += 1;
    if (!ev.hasCta) missingCtaCount += 1;
  }

  const paged = evaluations.slice(
    input.query.skip,
    input.query.skip + input.query.take,
  );
  const coverage: LocalizationCoverage = input.coverage ?? {
    complete: true,
    contentsComplete: true,
    seasonalComplete: true,
    evaluatedContents: input.contents.length,
    totalTenantContents: input.contents.length,
    evaluatedSeasonal: input.seasonalResearch.length,
    totalTenantSeasonal: input.seasonalResearch.length,
    disclosure: null,
  };

  return {
    readOnly: true,
    organizationId: input.organizationId,
    organizationName: input.organizationName,
    workspaceTimezone: input.workspaceTimezone,
    ...(typeof input.settingsRevision === "number"
      ? { settingsRevision: input.settingsRevision }
      : {}),
    targetLocale,
    availableLocales: TARGET_LOCALES.map((code) => ({
      code,
      label: LOCALE_PROFILES[code].label,
      currencyCode: LOCALE_PROFILES[code].currencyCode,
      timezoneDisplayLabel: LOCALE_PROFILES[code].timezoneDisplayLabel,
    })),
    analysisBasis: LOCALIZATION_ANALYSIS_BASIS,
    methodologyNotice: coverage.disclosure
      ? `${LOCALIZATION_METHODOLOGY_NOTICE} ${coverage.disclosure}`
      : LOCALIZATION_METHODOLOGY_NOTICE,
    generatedAt: (input.now ?? new Date()).toISOString(),
    coverage,
    brandContext: {
      hasBrandBrain: Boolean(input.brandProfile || input.creativeDna),
      declaredMarket,
      declaredLanguages,
      brandHumorTone,
      brandCtaStyle,
      avoidListPresent,
    },
    profileGuide: {
      code: profile.code,
      label: profile.label,
      countryOrRegion: profile.countryOrRegion,
      primaryLanguage: profile.primaryLanguage,
      secondaryRegister: profile.secondaryRegister,
      currencyCode: profile.currencyCode,
      currencySymbol: profile.currencySymbol,
      timezoneDisplayLabel: profile.timezoneDisplayLabel,
      timezoneMatchesWorkspace: profile.primaryTimezones.includes(
        input.workspaceTimezone,
      ),
      culturalGuidance: profile.culturalGuidance,
      humorGuidance: profile.humorGuidance,
      examplesGuidance: profile.examplesGuidance,
      ctaGuidance: profile.ctaGuidance,
      localTerminologyExamples: profile.localTerminologyExamples,
      seasonalMilestones: profile.seasonalMilestones,
    },
    workspaceSeasonalResearch: matchingSeasonal.slice(0, 20).map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      market: r.market,
      language: r.language,
      observedAt: r.observedAt ? r.observedAt.toISOString() : null,
    })),
    summary: {
      auditedDraftCount: evaluations.length,
      avgReadinessScore:
        evaluations.length > 0
          ? Math.round(scoreSum / evaluations.length)
          : null,
      readyForNativeReviewCount: readyCount,
      needsAdaptationCount: adaptCount,
      highFrictionCount: frictionCount,
      currencyMismatchCount: currencyCount,
      timezoneMismatchCount: tzCount,
      terminologyFlagCount: termCount,
      missingCtaCount,
      matchingSeasonalRecordsCount: matchingSeasonal.length,
    },
    pagination: {
      totalCount: evaluations.length,
      skip: input.query.skip,
      take: input.query.take,
      hasMore: input.query.skip + paged.length < evaluations.length,
      truncated:
        !coverage.complete ||
        evaluations.length > paged.length ||
        input.query.skip + paged.length < evaluations.length,
    },
    items: paged,
  };
}

const FORBIDDEN_LOCALIZATION_KEYS = new Set([
  "passwordhash",
  "objectkey",
  "runtoken",
  "providerrequestid",
  "accesstokenciphertext",
  "refreshtokenciphertext",
  "tokenhash",
  "routingmetadata",
]);

export function findForbiddenLocalizationFields(
  value: unknown,
  path = "$",
): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value.flatMap((entry, idx) =>
      findForbiddenLocalizationFields(entry, `${path}[${idx}]`),
    );
  }
  const hits: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const next = `${path}.${key}`;
    if (FORBIDDEN_LOCALIZATION_KEYS.has(key.toLowerCase())) hits.push(next);
    if (child && typeof child === "object") {
      hits.push(...findForbiddenLocalizationFields(child, next));
    }
  }
  return hits;
}

export const LOCALIZATION_CSV_HEADERS = [
  "record_type",
  "id",
  "title",
  "platform",
  "locale",
  "score",
  "tier",
  "currency_flags",
  "timezone_flags",
  "terminology_flags",
  "notes",
] as const;

export function serializeLocalizationAuditCsv(
  report: LocalizationAuditReport,
): string {
  const forbidden = findForbiddenLocalizationFields(report);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing localization CSV export with forbidden fields: ${forbidden.join(", ")}`,
    );
  }

  const rows: string[] = [formatCsvRow([...LOCALIZATION_CSV_HEADERS])];
  rows.push(
    formatCsvRow([
      "metadata",
      report.organizationId,
      report.organizationName,
      report.workspaceTimezone,
      report.targetLocale,
      report.summary.avgReadinessScore ?? "None",
      report.analysisBasis,
      `currency_mismatches=${report.summary.currencyMismatchCount}`,
      `tz_mismatches=${report.summary.timezoneMismatchCount}`,
      `term_flags=${report.summary.terminologyFlagCount}`,
      `showing=${report.items.length}/${report.pagination.totalCount} (truncated=${report.pagination.truncated}; coverage_complete=${report.coverage.complete}; evaluated=${report.coverage.evaluatedContents}/${report.coverage.totalTenantContents}); ${report.methodologyNotice}`,
    ]),
  );

  for (const item of report.items) {
    rows.push(
      formatCsvRow([
        "content_audit",
        item.contentId,
        item.title,
        `${item.platform}/${item.format}`,
        item.targetLocale,
        item.readinessScore,
        item.readinessTier,
        item.detectedForeignCurrencies.join("; "),
        item.detectedForeignTimezones.join("; "),
        item.detectedTerminologyFlags.join("; "),
        item.issues.map((i) => i.message).join(" | ") ||
          "No structural locale friction detected",
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
