import type { DmarcPolicy, DnsFacts, SpfPolicy } from "./types";

// What a company's public DNS records say about its email. Pure: the lookups
// are in dns.ts.

type Known = { match: RegExp; name: string };

/** Mail services that hold the mailboxes, by the name of their mail servers or SPF include. */
const MAILBOXES: Known[] = [
  { match: /(^|\.)(protection\.outlook\.com|mx\.microsoft|olc\.protection\.outlook\.com)$/, name: "Microsoft 365" },
  { match: /(^|\.)(google\.com|googlemail\.com)$/, name: "Google Workspace" },
  { match: /(^|\.)zoho\.(com|eu|in)$/, name: "Zoho Mail" },
  { match: /(^|\.)(protonmail\.ch|proton\.me)$/, name: "Proton Mail" },
  { match: /(^|\.)messagingengine\.com$/, name: "Fastmail" },
  { match: /(^|\.)(emailsrvr\.com)$/, name: "Rackspace Email" },
  { match: /(^|\.)(secureserver\.net)$/, name: "GoDaddy" },
  { match: /(^|\.)(ionos\.(com|co\.uk)|kundenserver\.de|1and1\.(com|co\.uk))$/, name: "IONOS" },
  { match: /(^|\.)(123-reg\.co\.uk)$/, name: "123 Reg" },
  { match: /(^|\.)(livemail\.co\.uk|fasthosts\.co\.uk)$/, name: "Fasthosts" },
  { match: /(^|\.)(mail\.icloud\.com)$/, name: "iCloud Mail" },
  { match: /(^|\.)(ovh\.net)$/, name: "OVHcloud" },
  { match: /(^|\.)(gandi\.net)$/, name: "Gandi" },
  { match: /(^|\.)(mx\.cloudflare\.net)$/, name: "Cloudflare Email Routing" },
  { match: /(^|\.)(awsapps\.com|amazonaws\.com)$/, name: "Amazon" },
];

/** Services that check mail on its way in. */
const FILTERS: Known[] = [
  { match: /(^|\.)mimecast(-offshore)?\.(com|co\.za)$/, name: "Mimecast" },
  { match: /(^|\.)(pphosted|ppe-hosted)\.com$/, name: "Proofpoint" },
  { match: /(^|\.)barracudanetworks\.com$/, name: "Barracuda" },
  { match: /(^|\.)messagelabs\.com$/, name: "Symantec Email Security" },
  { match: /(^|\.)iphmx\.com$/, name: "Cisco Secure Email" },
  { match: /(^|\.)(trendmicro\.(com|eu)|tmes\.trendmicro\.(com|eu))$/, name: "Trend Micro" },
  { match: /(^|\.)mailcontrol\.com$/, name: "Forcepoint" },
  { match: /(^|\.)hydra\.sophos\.com$/, name: "Sophos Email" },
  { match: /(^|\.)(hornetsecurity\.com|antispameurope\.com)$/, name: "Hornetsecurity" },
  { match: /(^|\.)(mailspamprotection\.com|antispamcloud\.com)$/, name: "SpamExperts" },
  { match: /(^|\.)(fusemail\.net|electric\.net)$/, name: "VIPRE Email Security" },
  { match: /(^|\.)(mailprotector\.(com|net)|emailservice\.(io|co|cc))$/, name: "Mailprotector" },
  { match: /(^|\.)topsec\.com$/, name: "Topsec" },
];

/** Products that leave a record to prove the domain is theirs, or send mail for it. */
const TOOLS: { match: RegExp; name: string; kind: "security" | "other" }[] = [
  { match: /^knowbe4-site-verification=/i, name: "KnowBe4", kind: "security" },
  { match: /^mimecast/i, name: "Mimecast", kind: "security" },
  { match: /^(proofpoint|ppe)-?\S*=/i, name: "Proofpoint", kind: "security" },
  { match: /^sophos-domain-verification=/i, name: "Sophos", kind: "security" },
  { match: /^cisco-(ci|umbrella)?-?domain-verification=/i, name: "Cisco", kind: "security" },
  { match: /^duo_sso_verification=/i, name: "Duo", kind: "security" },
  { match: /^okta-verification=/i, name: "Okta", kind: "security" },
  { match: /^onelogin/i, name: "OneLogin", kind: "security" },
  { match: /^1password-site-verification=/i, name: "1Password", kind: "security" },
  { match: /^keeper-/i, name: "Keeper", kind: "security" },
  { match: /^have-i-been-pwned-verification=/i, name: "Have I Been Pwned alerts", kind: "security" },
  { match: /^onetrust-domain-verification=/i, name: "OneTrust", kind: "security" },
  { match: /^jamf-site-verification=/i, name: "Jamf", kind: "security" },
  { match: /^(cloudflare|cf)[-_]/i, name: "Cloudflare", kind: "security" },
  { match: /^docusign=/i, name: "DocuSign", kind: "other" },
  { match: /^atlassian-domain-verification=/i, name: "Atlassian", kind: "other" },
  { match: /^adobe-(idp|sign)-(site-)?verification=/i, name: "Adobe", kind: "other" },
  { match: /^apple-domain-verification=/i, name: "Apple Business Manager", kind: "other" },
  { match: /^zoom(_verify_|-domain-verification)/i, name: "Zoom", kind: "other" },
  { match: /^webex/i, name: "Webex", kind: "other" },
  { match: /^slack-domain-verification=/i, name: "Slack", kind: "other" },
  { match: /^dropbox-domain-verification=/i, name: "Dropbox", kind: "other" },
  { match: /^hubspot-/i, name: "HubSpot", kind: "other" },
  { match: /^stripe-verification=/i, name: "Stripe", kind: "other" },
  { match: /^teamviewer-sso-verification=/i, name: "TeamViewer", kind: "other" },
  { match: /^miro-verification=/i, name: "Miro", kind: "other" },
  { match: /^canva-site-verification=/i, name: "Canva", kind: "other" },
  { match: /^notion-domain-verification=/i, name: "Notion", kind: "other" },
  { match: /^openai-domain-verification=/i, name: "ChatGPT for business", kind: "other" },
  { match: /^citrix-verification-code=/i, name: "Citrix", kind: "other" },
];

const SPF_SENDERS: { match: RegExp; name: string; kind: "security" | "other" }[] = [
  { match: /(^|\.)(mcsv\.net|mandrillapp\.com)$/, name: "Mailchimp", kind: "other" },
  { match: /(^|\.)salesforce\.com$/, name: "Salesforce", kind: "other" },
  { match: /(^|\.)(hubspotemail\.net|hubspot\.com)$/, name: "HubSpot", kind: "other" },
  { match: /(^|\.)sendgrid\.net$/, name: "SendGrid", kind: "other" },
  { match: /(^|\.)mailgun\.org$/, name: "Mailgun", kind: "other" },
  { match: /(^|\.)(sendinblue|brevo)\.com$/, name: "Brevo", kind: "other" },
  { match: /(^|\.)zendesk\.com$/, name: "Zendesk", kind: "other" },
  { match: /(^|\.)(freshdesk\.com|freshemail\.io|freshservice\.com)$/, name: "Freshworks", kind: "other" },
  { match: /(^|\.)exclaimer\.net$/, name: "Exclaimer", kind: "other" },
  { match: /(^|\.)xero\.com$/, name: "Xero", kind: "other" },
  { match: /(^|\.)autotask\.net$/, name: "Autotask", kind: "other" },
  { match: /(^|\.)psa\.connectwise\.com|(^|\.)myconnectwise\.net$/, name: "ConnectWise", kind: "other" },
];

/** Who DMARC reports go to, which shows somebody is already looking after it. */
const DMARC_SERVICES: Known[] = [
  { match: /dmarcian/, name: "dmarcian" },
  { match: /ondmarc|redsift/, name: "Red Sift OnDMARC" },
  { match: /easydmarc/, name: "EasyDMARC" },
  { match: /valimail/, name: "Valimail" },
  { match: /agari|dmarc\.fortra/, name: "Agari" },
  { match: /mimecast|dmarcanalyzer/, name: "Mimecast DMARC Analyzer" },
  { match: /postmarkapp/, name: "Postmark DMARC" },
  { match: /emaildefense|proofpoint/, name: "Proofpoint" },
  { match: /powerdmarc/, name: "PowerDMARC" },
  { match: /cloudflare/, name: "Cloudflare" },
  { match: /barracuda/, name: "Barracuda" },
  { match: /mxtoolbox/, name: "MxToolbox" },
  { match: /mailcheck\.service\.ncsc\.gov\.uk/, name: "NCSC Mail Check" },
];

const known = (list: Known[], host: string) => list.find((k) => k.match.test(host))?.name ?? null;

export type DnsAnswers = {
  domain: string;
  mx: { exchange: string; priority: number }[];
  /** Each record's strings already joined. */
  txt: string[];
  /** The TXT records at _dmarc, from the domain or the one above it. */
  dmarc: string[];
  /** The record an SPF "redirect=" points at, if there was one. */
  spfRedirect?: string[];
};

export function readDns({ domain, mx, txt, dmarc, spfRedirect }: DnsAnswers): DnsFacts {
  const servers = [...mx].sort((a, b) => a.priority - b.priority).map((r) => hostOf(r.exchange));
  // A single "." is how a domain says it takes no mail at all.
  const real = servers.filter(Boolean);
  const spfText = spfRecords(spfRedirect ?? txt)[0] ?? spfRecords(txt)[0] ?? "";
  const includes = [...spfText.matchAll(/\b(?:include|redirect)[:=](\S+)/gi)].map((m) => hostOf(m[1]));

  const filter = real.map((h) => known(FILTERS, h)).find(Boolean) ?? null;
  const direct = real.map((h) => known(MAILBOXES, h)).find(Boolean) ?? null;
  // Behind a filter the mail servers are the filter's, and SPF gives away who is behind it.
  const behind =
    includes.map((h) => known(MAILBOXES, h)).find((n) => n === "Microsoft 365" || n === "Google Workspace") ??
    (txt.some((t) => /^MS=ms\d+/i.test(t)) ? "Microsoft 365" : null);

  const tools = new Map<string, "security" | "other">();
  const add = (tool?: { name: string; kind: "security" | "other" }) => {
    if (tool && tool.name !== filter && !tools.has(tool.name)) tools.set(tool.name, tool.kind);
  };
  for (const record of txt) add(TOOLS.find((t) => t.match.test(record)));
  for (const host of includes) {
    add(SPF_SENDERS.find((s) => s.match.test(host)));
    const sender = known(FILTERS, host);
    if (sender) add({ name: sender, kind: "security" });
  }
  const policy = readDmarc(dmarc);
  const reports = known(DMARC_SERVICES, policy.reports);
  if (reports) add({ name: reports, kind: "security" });

  return {
    domain,
    emailHost: real.length === 0 ? null : (direct ?? (filter ? behind : ownServer(real[0], domain))),
    emailFilter: filter,
    acceptsEmail: real.length > 0,
    spf: readSpf(txt, spfRedirect),
    dmarc: policy.policy,
    dmarcPercent: policy.percent,
    tools: [...tools].map(([name, kind]) => ({ name, kind })).sort((a, b) => b.kind.localeCompare(a.kind)),
  };
}

const hostOf = (name: string) => name.trim().toLowerCase().replace(/\.$/, "");

const ownServer = (host: string, domain: string) => (host === domain || host.endsWith(`.${domain}`) ? "Their own server" : host);

const spfRecords = (txt: string[]) => txt.filter((t) => /^v=spf1(\s|$)/i.test(t.trim()));

/** Where SPF sends the reader on to, if it has no "all" of its own. */
export function spfRedirectOf(txt: string[]): string | null {
  const [record] = spfRecords(txt);
  if (!record || /(^|\s)[-~?+]?all(\s|$)/i.test(record)) return null;
  return hostOf(/\bredirect=(\S+)/i.exec(record)?.[1] ?? "") || null;
}

export function readSpf(txt: string[], redirect?: string[]): SpfPolicy {
  const records = spfRecords(txt);
  if (records.length === 0) return "missing";
  // The standard says two records is an error, and receivers treat it as none.
  if (records.length > 1) return "broken";
  const all = /(?:^|\s)([-~?+]?)all(?=\s|$)/i.exec(records[0]);
  if (!all) return redirect ? readSpf(redirect) : "neutral";
  return ({ "-": "strict", "~": "soft", "?": "neutral" } as const)[all[1] as "-"] ?? "open";
}

export function readDmarc(records: string[]): { policy: DmarcPolicy; percent: number | null; reports: string } {
  const found = records.filter((r) => /^v\s*=\s*DMARC1\s*(;|$)/i.test(r.trim()));
  if (found.length === 0) return { policy: "missing", percent: null, reports: "" };
  const tags = new Map(
    found[0].split(";").map((part) => {
      const [key, ...value] = part.split("=");
      return [key.trim().toLowerCase(), value.join("=").trim().toLowerCase()] as const;
    }),
  );
  const policy = tags.get("p");
  const percent = Number(tags.get("pct") ?? 100);
  return {
    policy: found.length > 1 || !policy || !["none", "quarantine", "reject"].includes(policy) ? "broken" : (policy as DmarcPolicy),
    percent: Number.isInteger(percent) && percent >= 0 && percent < 100 ? percent : null,
    reports: tags.get("rua") ?? "",
  };
}

export type EmailSafety = { tone: "ok" | "warn" | "crit"; line: string };

/** What the two policies add up to, in a sentence a salesperson can say aloud. */
export function emailSafety({ spf, dmarc, dmarcPercent }: DnsFacts): EmailSafety {
  const some = dmarcPercent !== null ? `, but only for ${dmarcPercent}% of it` : "";
  if (dmarc === "reject") {
    return { tone: some ? "warn" : "ok", line: `Other mail systems are told to refuse fake email in their name${some}.` };
  }
  if (dmarc === "quarantine") {
    return { tone: some ? "warn" : "ok", line: `Other mail systems are told to put fake email in their name in junk${some}.` };
  }
  const gap = {
    none: "Fake email in their name is still delivered: DMARC only reports it.",
    broken: "Their DMARC record has a mistake in it, so it does nothing.",
    missing: "Nothing tells other mail systems to stop fake email in their name.",
  }[dmarc];
  const spfGap = {
    strict: "",
    soft: "",
    neutral: " SPF does not say what to do with mail from elsewhere.",
    open: " SPF lets anybody send as them.",
    broken: " SPF is set up wrongly and is ignored.",
    missing: " There is no SPF record either.",
  }[spf];
  return { tone: dmarc === "none" && !spfGap ? "warn" : "crit", line: `${gap}${spfGap}` };
}
