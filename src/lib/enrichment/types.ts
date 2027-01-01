// The shape of organizations.enrichment. It is JSON written by an older or
// newer version of this code as easily as by this one, so read it through
// readEnrichment() and treat every source as possibly missing.

/** What one source said, and when. Sources succeed and fail on their own. */
export type Finding<T> = {
  /** When it last answered. Null if it never has. */
  at: string | null;
  /** Null when it answered and had nothing. */
  data: T | null;
  /** Why the latest try failed. `data` is then from an earlier one. */
  problem?: string;
};

export type PostalAddress = {
  addressLine: string | null;
  city: string | null;
  postcode: string | null;
  country: string | null;
};

export type SocialLink = { network: string; url: string };

export type WebsiteFacts = {
  url: string;
  name: string | null;
  description: string | null;
  logoUrl: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  socials: SocialLink[];
  address: PostalAddress | null;
  /** The registration number UK companies have to print on their website. */
  companyNumber: string | null;
  /** "parked" or "placeholder": there is an address but no real site at it. */
  state: "live" | "parked" | "placeholder";
  /** The site answered, but browsers would warn about its certificate. */
  badCertificate: boolean;
};

export type SpfPolicy = "strict" | "soft" | "neutral" | "open" | "broken" | "missing";
export type DmarcPolicy = "reject" | "quarantine" | "none" | "broken" | "missing";

export type DnsFacts = {
  domain: string;
  /** Who runs their mail: "Microsoft 365", or a server name we do not recognise. */
  emailHost: string | null;
  /** A filtering service that mail passes through first. */
  emailFilter: string | null;
  acceptsEmail: boolean;
  spf: SpfPolicy;
  dmarc: DmarcPolicy;
  /** The share of mail the DMARC policy applies to, when it is not all of it. */
  dmarcPercent: number | null;
  tools: { name: string; kind: "security" | "other" }[];
};

export type RegistrationFacts = {
  domain: string;
  registeredOn: string | null;
  expiresOn: string | null;
  registrar: string | null;
};

export type CompaniesHouseProfile = {
  number: string;
  name: string;
  status: string;
  /** Anything short of trading normally, such as a proposal to strike it off. */
  statusNote: string | null;
  incorporatedOn: string | null;
  ceasedOn: string | null;
  address: PostalAddress | null;
  activities: { code: string; label: string }[];
  industry: string | null;
  accounts: { dueOn: string | null; overdue: boolean } | null;
  confirmationStatement: { dueOn: string | null; overdue: boolean } | null;
  officers: { name: string; role: string; appointedOn: string | null }[];
  /** How many serving officers there are, when that is more than are listed. */
  officerCount: number;
};

export type CompanyCandidate = {
  number: string;
  name: string;
  status: string;
  incorporatedOn: string | null;
  address: string | null;
};

export type CompaniesHouseFacts =
  | { match: "matched"; how: "number" | "website"; profile: CompaniesHouseProfile }
  /** Someone has to say which of these it is. */
  | { match: "unsure"; candidates: CompanyCandidate[] };

export type NewsItem = { title: string; url: string; source: string; publishedAt: string | null };
export type NewsFacts = { items: NewsItem[] };

export type Enrichment = {
  /** The domain it was looked up by. If the company's has changed since, this is about somebody else. */
  domain?: string | null;
  website?: Finding<WebsiteFacts>;
  dns?: Finding<DnsFacts>;
  registration?: Finding<RegistrationFacts>;
  companiesHouse?: Finding<CompaniesHouseFacts>;
  news?: Finding<NewsFacts>;
  /** What we put in blank fields, so the page can say so. */
  filled?: Partial<Record<FillField, string>>;
  /** Suggestions somebody turned down, as "field:value". They do not come back. */
  dismissed?: string[];
};

export type SourceId = "website" | "dns" | "registration" | "companiesHouse" | "news";

export type FillField =
  | "website"
  | "industry"
  | "phone"
  | "address"
  | "linkedinUrl"
  | "description"
  | "logoUrl"
  | "companyNumber";

export function readEnrichment(stored: unknown): Enrichment {
  return stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Enrichment) : {};
}
