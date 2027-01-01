#!/usr/bin/env node
// Fills a LOCAL database with a made-up workspace that exercises every screen:
// three people, a dozen companies, a pipeline, email, campaigns, licences and
// invoices. Dates are relative to now. Safe to run again: it starts over.
//
//   DATABASE_URL=postgresql://... node scripts/dev/seed.mjs
//
// Sign in as alex@zarco.test, sam@zarco.test or priya@zarco.test with the
// password "password123". The companies match the licensing portal's own demo
// data, so the two can be run side by side.
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
if (!["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname)) {
  throw new Error("Refusing to seed a database that is not on this machine");
}
const sql = postgres(url, { max: 1, onnotice: () => {} });

const DAY = 86_400_000;
const now = Date.now();
const ago = (days, hours = 0) => new Date(now - days * DAY - hours * 3_600_000);
const ahead = (days) => new Date(now + days * DAY);
const day = (date) => date.toISOString().slice(0, 10);
const json = (value) => sql.json(value);
const pounds = (n) => n * 100;

// Same numbers every run.
let state = 42;
const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (list) => list[Math.floor(random() * list.length)];

async function insert(table, rows) {
  const list = (Array.isArray(rows) ? rows : [rows]).map((r) => ({ id: randomUUID(), ...r }));
  for (const row of list) await sql`insert into ${sql(table)} ${sql(row)}`;
  return Array.isArray(rows) ? list : list[0];
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

await sql.begin(async (tx) => {
  const tables = await tx`
    select tablename from pg_tables where schemaname = 'public'`;
  await tx.unsafe(
    `truncate ${tables.map((t) => `public."${t.tablename}"`).join(", ")} restart identity cascade`,
  );
  await tx`delete from auth.users`;
});

// --- People ---------------------------------------------------------------
const [alex, sam, priya] = await insert(
  "auth.users",
  ["alex.reed", "sam.okoro", "priya.nair"].map((name) => ({
    email: `${name.split(".")[0]}@zarco.test`,
    encrypted_password: hashPassword("password123"),
  })),
);
const people = [alex, sam, priya];
const ws = await insert("workspaces", { name: "Zarco", slug: "zarco-dev", type: "real", owner_id: alex.id, quote_counter: 6 });
for (const [i, p] of people.entries()) {
  await sql`insert into workspace_members ${sql({ workspace_id: ws.id, user_id: p.id, role: i === 0 ? "owner" : i === 1 ? "admin" : "member" })}`;
}
const inWs = (row) => ({ workspace_id: ws.id, ...row });

// --- Companies ------------------------------------------------------------
const companies = [
  ["Northbridge Cyber MSP", "northbridgecyber.co.uk", "partner", "IT services", 85, "Leeds", "partner"],
  ["Meridian Legal LLP", "meridianlegal.co.uk", "customer", "Legal", 240, "Manchester", "partner"],
  ["Harbour FinTech Ltd", "harbourfintech.io", "customer", "Financial services", 130, "London", "partner"],
  ["Aldgate Clearing Bank", "aldgateclearing.co.uk", "customer", "Banking", 620, "London", "referral"],
  ["Kestrel Logistics Group", "kestrellogistics.co.uk", "customer", "Logistics", 410, "Birmingham", "event"],
  ["Vertex Health AI", "vertexhealth.ai", "prospect", "Healthcare", 48, "Cambridge", "website"],
  ["Cobalt Freight Systems", "cobaltfreight.com", "customer", "Logistics", 190, "Southampton", "outbound"],
  ["Thornfield Academies", "thornfield-trust.example", "prospect", "Education", 900, "Derby", "event"],
  ["Ridley & Vane Architects", "ridleyvane.example", "prospect", "Architecture", 64, "Bristol", "referral"],
  ["Solent Marine Insurance", "solentmarine.example", "prospect", "Insurance", 310, "Southampton", "linkedin"],
  ["Brackenridge Foods", "brackenridge.example", "prospect", "Food and drink", 1200, "Hull", "outbound"],
  ["Pennine Water Services", "penninewater.example", "former", "Utilities", 780, "Halifax", "inbound"],
];
const orgs = await insert(
  "organizations",
  companies.map(([name, domain, kind, industry, employees, city, source], i) =>
    inWs({
      name, domain, kind, industry, city,
      website: `https://www.${domain}`,
      employee_count: employees,
      country: "United Kingdom",
      lead_source: source,
      tags: kind === "partner" ? ["msp"] : industry === "Banking" ? ["fca", "enterprise"] : [],
      owner_id: people[i % 3].id,
      last_contacted_at: ago(1 + i * 3),
      created_at: ago(300 - i * 20),
      updated_at: ago(i),
    }),
  ),
);
const org = (name) => orgs.find((o) => o.name.startsWith(name));
await sql`update organizations set parent_id = ${org("Northbridge").id} where id in ${sql([org("Meridian").id, org("Harbour").id])}`;

// --- Contacts -------------------------------------------------------------
const roster = {
  Northbridge: [["Hannah Reid", "Managing Director"], ["Owen Pryce", "Head of Service Delivery"]],
  Meridian: [["Tom Gallagher", "IT Manager"], ["Louise Farrow", "Practice Director"]],
  Harbour: [["Priya Shah", "Head of Security"], ["Daniel Cho", "CTO"]],
  Aldgate: [["David Okafor", "Procurement Lead"], ["Ruth Hensley", "CISO"], ["Imran Qureshi", "Security Architect"]],
  Kestrel: [["Claire Bennett", "IT Security Manager"], ["Gareth Lloyd", "Finance Director"]],
  Vertex: [["Samira Patel", "CTO"]],
  Cobalt: [["Marcus Vance", "Finance Manager"], ["Ella Norris", "Operations Director"]],
  Thornfield: [["Judith Carrow", "Trust Business Manager"], ["Ben Ashworth", "Network Manager"]],
  Ridley: [["Nadia Ferreira", "Studio Manager"]],
  Solent: [["Callum Dray", "Head of IT"], ["Beatrice Wynn", "Risk Officer"]],
  Brackenridge: [["Stephen Moyo", "Group IT Director"], ["Karen Lister", "IT Buyer"]],
  Pennine: [["Alan Whitlock", "Infrastructure Lead"]],
};
const contacts = [];
for (const [prefix, list] of Object.entries(roster)) {
  const o = org(prefix);
  for (const [i, [name, title]] of list.entries()) {
    const [first, last] = name.split(" ");
    contacts.push(
      await insert("contacts", inWs({
        first_name: first, last_name: last, title,
        email: `${first}.${last}@${o.domain}`.toLowerCase(),
        phone: `+44 7700 900${String(100 + contacts.length).padStart(3, "0")}`,
        organization_id: o.id,
        lifecycle_stage: { customer: "customer", partner: "customer", former: "former" }[o.kind] ?? (i === 0 ? "opportunity" : "lead"),
        lead_source: o.lead_source,
        location: o.city,
        tags: title.includes("Security") || title === "CISO" ? ["security"] : [],
        score: Math.floor(20 + random() * 75),
        owner_id: o.owner_id,
        last_contacted_at: o.last_contacted_at,
        last_reply_at: i === 0 ? o.last_contacted_at : null,
        created_at: ago(280 - contacts.length * 8),
        updated_at: ago(contacts.length / 2),
      })),
    );
  }
}
const contact = (name) => contacts.find((c) => `${c.first_name} ${c.last_name}` === name);
// Two the importer would flag: a duplicate address, and a person with no company.
await insert("contacts", [
  inWs({ first_name: "T", last_name: "Gallagher", email: "Tom.Gallagher@meridianlegal.co.uk", lifecycle_stage: "lead", owner_id: sam.id }),
  inWs({ first_name: "Freya", last_name: "Holt", email: "freya@holtconsulting.example", title: "Independent consultant", lifecycle_stage: "other", lead_source: "referral", owner_id: priya.id }),
]);

// --- Deals ----------------------------------------------------------------
const pipeline = [
  ["Aldgate: 2027 enterprise renewal", "Aldgate", "David Okafor", "negotiation", 68000, 21, "Send revised order form", 2, 80],
  ["Kestrel: pentest bundle renewal", "Kestrel", "Claire Bennett", "proposal", 25000, 30, "Call Claire about the 10-run bundle", 0, null],
  ["Vertex Health: convert trial", "Vertex", "Samira Patel", "qualified", 12500, 12, "Walk through first pentest report", 1, null],
  ["Thornfield: Orla for 900 staff", "Thornfield", "Judith Carrow", "proposal", 42000, 45, "Chase trust board date", -3, null],
  ["Ridley & Vane: first pentest", "Ridley", "Nadia Ferreira", "lead", 2500, 40, null, null, null],
  ["Solent Marine: Orla 250 + pentests", "Solent", "Callum Dray", "qualified", 30500, 60, "Security questionnaire back to Beatrice", 5, null],
  ["Brackenridge: group rollout", "Brackenridge", "Stephen Moyo", "lead", 86000, 110, "Discovery call", 7, 15],
  ["Northbridge: second pentest pool", "Northbridge", "Hannah Reid", "negotiation", 54000, 9, "Agree pool size for spring", 3, null],
  ["Harbour: quarterly pentests", "Harbour", "Priya Shah", "won", 12500, -18, null, null, null],
  ["Meridian: Orla Growth 250", "Meridian", "Tom Gallagher", "won", 18000, -75, null, null, null],
  ["Cobalt: Orla Growth 250", "Cobalt", "Ella Norris", "won", 18000, -140, null, null, null],
  ["Pennine: managed testing", "Pennine", "Alan Whitlock", "lost", 22000, -50, null, null, null],
  ["Solent Marine: one-off audit", "Solent", "Beatrice Wynn", "lost", 6000, -20, null, null, null],
];
const deals = await insert("deals", pipeline.map(([name, o, c, stage, value, close, step, stepIn, probability], i) =>
  inWs({
    name, stage, type: i % 4 === 3 ? "project" : "sale",
    value_pence: pounds(value), currency: "GBP",
    close_date: day(close >= 0 ? ahead(close) : ago(-close)),
    lost_reason: stage === "lost" ? (i % 2 ? "Went with their incumbent" : "No budget this year") : null,
    next_step: step, next_step_date: stepIn === null ? null : day(stepIn >= 0 ? ahead(stepIn) : ago(-stepIn)),
    probability, lead_source: org(o).lead_source,
    organization_id: org(o).id, primary_contact_id: contact(c).id,
    owner_id: people[i % 3].id,
    stage_changed_at: ago(close < 0 ? -close : 3 + i * 4),
    last_activity_at: ago(i * 2),
    created_at: ago(close < 0 ? -close + 60 : 20 + i * 9), updated_at: ago(i),
  })));
const deal = (prefix) => deals.find((d) => d.name.startsWith(prefix));
for (const [d, c, role] of [["Aldgate", "David Okafor", "finance"], ["Aldgate", "Ruth Hensley", "decision_maker"], ["Aldgate", "Imran Qureshi", "technical"], ["Kestrel", "Gareth Lloyd", "finance"], ["Thornfield", "Ben Ashworth", "technical"], ["Solent Marine: Orla", "Beatrice Wynn", "legal"]]) {
  await sql`insert into deal_contacts ${sql(inWs({ deal_id: deal(d).id, contact_id: contact(c).id, role }))}`;
}

// --- Timeline, tasks ------------------------------------------------------
const notes = [
  ["call", "Discovery call", "They run testing once a year and want it to be continuous."],
  ["meeting", "Demo with the security team", "Showed the findings view. Liked the evidence on each finding."],
  ["note", "Budget holder is the finance director", null],
  ["email", "Sent pricing", "Annual price with the option of a monthly plan."],
  ["call", "Chased for a decision", "Board meets at the end of the month."],
];
for (const [i, d] of deals.entries()) {
  for (let n = 0; n < 2 + (i % 3); n++) {
    const [type, subject, body] = notes[(i + n) % notes.length];
    await insert("activities", inWs({ type, subject, body, source: "manual", subject_type: "deal", subject_id: d.id, occurred_at: ago(n * 6 + i, 3), created_by: d.owner_id }));
  }
  if (d.stage === "won" || d.stage === "lost") {
    await insert("activities", inWs({ type: "status_change", subject: `negotiation → ${d.stage}`, body: `Deal "${d.name}" moved from negotiation to ${d.stage}`, source: "manual", subject_type: "deal", subject_id: d.id, metadata: json({ fromStage: "negotiation", toStage: d.stage }), occurred_at: d.stage_changed_at, created_by: d.owner_id }));
  }
}
await insert("tasks", [
  ["Send Aldgate the revised order form", "high", 0, alex, "deal", deal("Aldgate").id],
  ["Call Claire about the 10-run bundle", "normal", 0, alex, "deal", deal("Kestrel").id],
  ["Chase Thornfield board date", "urgent", -3, alex, "deal", deal("Thornfield").id],
  ["Write up the Vertex pentest walkthrough", "normal", 1, sam, "deal", deal("Vertex").id],
  ["Send Solent the security questionnaire", "high", 5, priya, "deal", deal("Solent").id],
  ["Ask Cobalt when INV-2025-0912 will be paid", "high", -1, sam, "organization", org("Cobalt").id],
  ["Book quarterly review with Meridian", "low", 14, priya, "organization", org("Meridian").id],
].map(([title, priority, due, who, type, id]) => inWs({ title, priority, due_at: due >= 0 ? ahead(due) : ago(-due), assigned_to: who.id, created_by: alex.id, subject_type: type, subject_id: id })));
await insert("tasks", inWs({ title: "Set up the Harbour workspace", status: "done", assigned_to: sam.id, created_by: sam.id, completed_at: ago(10), subject_type: "organization", subject_id: org("Harbour").id }));

// --- Quotes, contracts, a project ----------------------------------------
const quoteRows = [
  ["Aldgate", "David Okafor", "sent", [["Enterprise Unified Security, 12 months", 1, 68000]]],
  ["Kestrel", "Claire Bennett", "viewed", [["Pentest runs, annual bundle of 10", 10, 2300], ["Retest support", 1, 2000]]],
  ["Thornfield", "Judith Carrow", "draft", [["Orla, per device per year", 900, 42], ["Rollout support", 1, 4200]]],
  ["Harbour", "Priya Shah", "accepted", [["Zarco Pentest Annual 5", 1, 12500]]],
  ["Meridian", "Tom Gallagher", "accepted", [["Orla Growth 250", 1, 18000]]],
  ["Pennine", "Alan Whitlock", "declined", [["Managed testing", 1, 22000]]],
];
for (const [i, [o, c, status, lines]] of quoteRows.entries()) {
  const subtotal = lines.reduce((sum, [, q, p]) => sum + pounds(q * p), 0);
  const q = await insert("quotes", inWs({
    quote_number: `Q-${String(i + 1).padStart(4, "0")}`, deal_id: deal(o).id, organization_id: org(o).id, contact_id: contact(c).id,
    status, subtotal_pence: subtotal, tax_rate: "0.2", total_pence: Math.round(subtotal * 1.2), valid_until: day(ahead(21 - i)),
    sent_at: status === "draft" ? null : ago(12 + i), viewed_at: ["viewed", "accepted", "declined"].includes(status) ? ago(10 + i) : null,
    accepted_at: status === "accepted" ? ago(8 + i) : null, created_by: people[i % 3].id, created_at: ago(14 + i * 5),
  }));
  await insert("quote_line_items", lines.map(([description, quantity, price], n) => inWs({ quote_id: q.id, description, quantity, unit_price_pence: pounds(price), total_pence: pounds(quantity * price), sort_order: n })));
}
await insert("contracts", [
  ["Aldgate enterprise licence", "Aldgate", 68000, "annual", 24, false],
  ["Kestrel pentest bundle", "Kestrel", 12500, "annual", 41, false],
  ["Meridian Orla Growth 250", "Meridian", 18000, "annual", 290, true],
  ["Harbour quarterly pentests", "Harbour", 12500, "annual", 347, true],
  ["Northbridge Orla seats", "Northbridge", 3900, "monthly", 75, true],
  ["Cobalt Orla Growth 250", "Cobalt", 18000, "annual", -6, false],
].map(([name, o, value, period, ends, auto]) => inWs({ name, organization_id: org(o).id, value_pence: pounds(value), billing_period: period, start_date: day(ago(365 - ends)), end_date: day(ends >= 0 ? ahead(ends) : ago(-ends)), auto_renew: auto, owner_id: pick(people).id })));
const project = await insert("projects", inWs({ name: "Harbour onboarding", organization_id: org("Harbour").id, deal_id: deal("Harbour").id, status: "in_progress", start_date: day(ago(15)), end_date: day(ahead(30)), owner_id: sam.id, description: "Get Harbour live on quarterly pentests." }));
const phases = await insert("project_phases", ["Discovery", "Build", "Go-Live"].map((name, sort_order) => inWs({ project_id: project.id, name, sort_order })));
await sql`update projects set current_phase_id = ${phases[1].id} where id = ${project.id}`;
await insert("project_milestones", [inWs({ project_id: project.id, phase_id: phases[0].id, name: "Scope signed off", due_date: day(ago(5)), completed_at: ago(6) }), inWs({ project_id: project.id, phase_id: phases[2].id, name: "First run complete", due_date: day(ahead(20)) })]);
await insert("tasks", ["Verify domain ownership", "Agree test window", "Connect ticketing"].map((title, i) => inWs({ title, status: i === 0 ? "done" : "todo", completed_at: i === 0 ? ago(4) : null, due_at: ahead(i * 4), assigned_to: sam.id, created_by: sam.id, subject_type: "project", subject_id: project.id, project_phase_id: phases[1].id })));

// --- Email ----------------------------------------------------------------
const mailboxes = await insert("mailboxes", [alex, sam].map((p) => inWs({ user_id: p.id, email: p.email, display_name: p.email.split("@")[0], tokens_enc: "development", token_expires_at: ahead(1), status: "active", last_synced_at: ago(0, 1), signature_html: "<p>Zarco</p>" })));
const conversations = [
  ["Claire Bennett", "Kestrel", "Renewal and more runs", 0, [["in", "Hi Alex,\n\nWe have used all five runs already. What would ten a year look like?\n\nThanks,\nClaire"], ["out", "Hi Claire,\n\nTen runs is the annual bundle. I have put it in quote Q-0002.\n\nAlex"], ["in", "Thanks, that works for us. Can you add retest support as a line?\n\nClaire"]], true],
  ["Ruth Hensley", "Aldgate", "Order form questions", 1, [["in", "Two questions on the data residency clause before we sign. Is everything kept in London?"], ["out", "Yes, your instance is on dedicated infrastructure in London and nothing leaves it."]], false],
  ["Samira Patel", "Vertex", "Trial pentest report", 0, [["out", "Your first report is ready. Do you have half an hour this week to go through it?"], ["in", "Yes please, Thursday afternoon is good. Our CEO will join too."]], true],
  ["Marcus Vance", "Cobalt", "INV-2025-0912", 2, [["out", "Our records show INV-2025-0912 is still outstanding. Could you tell me when to expect it?"]], false],
  ["Judith Carrow", "Thornfield", "Trust board paper", 4, [["in", "The board meets on the last Tuesday. I will need a one-page summary by the Friday before."]], false],
];
for (const [i, [who, o, subject, daysAgo, messages, unread]] of conversations.entries()) {
  const c = contact(who);
  const box = mailboxes[i % 2];
  const last = messages.at(-1);
  const thread = await insert("email_threads", inWs({ mailbox_id: box.id, provider_thread_id: `dev-thread-${i}`, subject, snippet: last[1].slice(0, 120), contact_id: c.id, organization_id: org(o).id, deal_id: deal(o).id, message_count: messages.length, last_message_at: ago(daysAgo, 1), last_direction: last[0], is_unread: unread }));
  for (const [n, [direction, text]] of messages.entries()) {
    const us = { email: box.email, name: box.display_name };
    const them = { email: c.email, name: who };
    const from = direction === "in" ? them : us;
    await insert("email_messages", inWs({ mailbox_id: box.id, thread_id: thread.id, provider_message_id: `dev-message-${i}-${n}`, internet_message_id: `<dev-${i}-${n}@zarco.test>`, direction, from_email: from.email, from_name: from.name, to_recipients: json([direction === "in" ? us : them]), subject: n ? `Re: ${subject}` : subject, snippet: text.slice(0, 120), body_text: text, body_html: text.split("\n\n").map((p) => `<p>${p.replaceAll("\n", "<br>")}</p>`).join(""), is_read: !(unread && n === messages.length - 1), sent_at: ago(daysAgo + (messages.length - 1 - n), 1) }));
  }
}
await insert("suggested_contacts", [["tobias.fenn@aldgateclearing.co.uk", "Tobias Fenn", 6, "Firewall change window"], ["accounts@kestrellogistics.co.uk", "Kestrel Accounts", 2, "Remittance advice"], ["jo@harrowdene.example", "Jo Harrowdene", 1, "Saw your talk"]].map(([email, name, count, last_subject], i) => inWs({ mailbox_id: mailboxes[0].id, email, name, message_count: count, last_subject, last_seen_at: ago(i) })));
await insert("email_templates", [["Introduction", "Continuous testing for {{company}}", "<p>Hi {{first_name}},</p><p>I work with security teams that want to know about problems before an attacker does.</p>"], ["Renewal reminder", "Your Zarco renewal", "<p>Hi {{first_name}},</p><p>Your contract is up for renewal soon. Shall we talk it through?</p>"]].map(([name, subject, body_html]) => inWs({ name, subject, body_html, created_by: alex.id })));

// --- Marketing ------------------------------------------------------------
const list = await insert("mailing_lists", inWs({ name: "Product news", description: "Customers and partners who want release notes", kind: "static", created_by: alex.id }));
for (const c of contacts.slice(0, 14)) await sql`insert into mailing_list_members ${sql(inWs({ list_id: list.id, contact_id: c.id, added_by: alex.id }))}`;
await insert("mailing_lists", inWs({ name: "Security leads", description: "Everyone tagged security", kind: "dynamic", filters: json({ tags: ["security"] }), created_by: sam.id }));
await insert("suppressions", [inWs({ email: contact("Gareth Lloyd").email, reason: "unsubscribed", detail: "Unsubscribed from Winter release notes" }), inWs({ email: "old.address@penninewater.example", reason: "bounced" })]);
const campaign = await insert("email_campaigns", inWs({ name: "Winter release notes", subject: "What's new in Zarco this winter", body_html: "<p>Hi {{first_name}},</p><p>Findings now carry their evidence with them.</p>", status: "sent", from_email: "news@zarco.test", from_name: "Zarco", list_id: list.id, sent_at: ago(9), created_by: alex.id, created_at: ago(11) }));
await insert("email_campaigns", inWs({ name: "Spring webinar invite", subject: "Join us: testing without the wait", body_html: "<p>Hi {{first_name}},</p><p>Save your seat.</p>", status: "draft", from_email: "news@zarco.test", from_name: "Zarco", list_id: list.id, created_by: priya.id }));
for (const [i, c] of contacts.slice(0, 14).entries()) {
  const opened = i % 3 !== 2;
  const clicked = i % 4 === 0;
  const bounced = i === 11;
  const send = await insert("email_sends", inWs({ campaign_id: campaign.id, contact_id: c.id, kind: "campaign", to_email: c.email, subject: campaign.subject, body_html: campaign.body_html, status: bounced ? "bounced" : clicked ? "clicked" : opened ? "opened" : "delivered", tracking_token: randomBytes(18).toString("base64url"), track_opens: true, track_clicks: true, open_count: opened && !bounced ? 1 + (i % 3) : 0, click_count: clicked ? 1 : 0, sent_at: ago(9), delivered_at: bounced ? null : ago(9), opened_at: opened && !bounced ? ago(8) : null, last_opened_at: opened && !bounced ? ago(7) : null, clicked_at: clicked ? ago(8) : null, last_clicked_at: clicked ? ago(8) : null, bounced_at: bounced ? ago(9) : null, sent_by: alex.id }));
  if (opened && !bounced) await insert("email_events", inWs({ send_id: send.id, type: "open", occurred_at: ago(8) }));
  if (clicked) await insert("email_events", inWs({ send_id: send.id, type: "click", url: "https://www.zarcohq.com/", occurred_at: ago(8) }));
}
const sequence = await insert("sequences", inWs({ name: "New prospect", description: "Three emails over two weeks", status: "active", created_by: sam.id }));
await insert("sequence_steps", [[0, "email", 0, "Testing at {{company}}", "<p>Hi {{first_name}},</p><p>How often do you test today?</p>", null], [1, "email", 4, "Re: Testing at {{company}}", "<p>Hi {{first_name}},</p><p>Worth a short call?</p>", null], [2, "task", 5, null, null, "Call {{first_name}}"]].map(([position, kind, delay_days, subject, body_html, task_title]) => inWs({ sequence_id: sequence.id, position, kind, delay_days, subject, body_html, task_title })));
await insert("sequence_enrollments", [["Nadia Ferreira", "active", 1, ahead(2)], ["Karen Lister", "active", 2, ahead(4)], ["Callum Dray", "replied", 1, null]].map(([who, status, next_step, next_run_at]) => inWs({ sequence_id: sequence.id, contact_id: contact(who).id, mailbox_id: mailboxes[1].id, enrolled_by: sam.id, status, next_step, next_run_at, finished_at: status === "replied" ? ago(2) : null })));

// --- Licences and invoices ------------------------------------------------
await insert("integrations", inWs({ provider: "licensing", config: json({ url: "http://127.0.0.1:3100" }), status: "connected", last_synced_at: ago(0, 1), created_by: alex.id }));
const orla = (limit, used, s = "ok") => ({ product: "orla", metric: "active_devices", limit, used, state: s, trialEndsAt: null, blocked: false });
const pentest = (limit, used, s = "ok", trialEndsAt = null) => ({ product: "zarco", metric: "pentest_runs", limit, used, state: s, trialEndsAt, blocked: false });
const plan = (name, price, interval, ends, status = "active") => ({ plan: name, status, interval, pricePence: pounds(price), periodStart: ago(200).toISOString(), periodEnd: (ends >= 0 ? ahead(ends) : ago(-ends)).toISOString() });
const licences = await insert("licence_accounts", [
  ["Northbridge", "northbridge-msp", "msp", "active", [orla(1000, 742), pentest(30, 17)], [plan("Orla MSP 1000", 3900, "monthly", 28), plan("Zarco Partner Pool 30", 54000, "annual", 180)], "ok", 100800, 14, null],
  ["Meridian", "meridian-legal", "direct", "active", [orla(250, 261, "grace"), pentest(6, 2)], [], "grace", 0, 6, "northbridge-msp"],
  ["Harbour", "harbour-fintech", "direct", "active", [orla(150, 118), pentest(4, 1)], [], "ok", 0, 9, "northbridge-msp"],
  ["Aldgate", "aldgate-clearing", "direct", "active", [orla(500, 431, "warning"), pentest(12, 7)], [plan("Enterprise Unified Security (Dedicated AWS)", 68000, "annual", 24)], "warning", 68000, 22, null],
  ["Kestrel", "kestrel-logistics", "direct", "active", [pentest(5, 5, "exceeded")], [plan("Zarco Pentest Annual 5", 12500, "annual", 41)], "exceeded", 12500, 4, null],
  ["Vertex", "vertex-health-ai", "direct", "trial", [pentest(1, 1, "ok", ahead(9).toISOString())], [plan("Zarco Evaluation Trial", 0, "monthly", 9, "trialing")], "ok", 0, 2, null],
  ["Cobalt", "cobalt-freight", "direct", "suspended", [orla(250, 0)], [plan("Orla Growth 250", 18000, "annual", 120, "past_due")], "ok", 18000, 5, null],
].map(([o, slug, account_type, status, products, subscriptions, usage_state, arr, user_count, parent]) => inWs({
  external_id: slug, organization_id: org(o).id, slug, name: org(o).name, account_type, parent_external_id: parent, status,
  status_reason: status === "suspended" ? "Invoice INV-2025-0912 overdue by more than 45 days" : null,
  billing_email: `billing@${org(o).domain}`, region: "eu-west-2", products: json(products), subscriptions: json(subscriptions),
  deployments: json(o === "Aldgate" ? [{ product: "orla", name: "Aldgate Orla", url: "https://aldgate.example", topology: "dedicated", status: "healthy", lastHeartbeatAt: ago(0, 1).toISOString() }] : []),
  user_count, last_user_seen_at: ago(1), usage_state, arr_pence: pounds(arr),
  renews_at: subscriptions.length ? subscriptions.at(-1).periodEnd : null, external_created_at: ago(260),
})));
const licence = (prefix) => licences.find((l) => l.name.startsWith(prefix));
await insert("licence_alerts", [
  ["Meridian", "warning", "usage", "Meridian Legal is over its Orla limit", "261 of 250 devices. Inside the 10% grace allowance.", 2],
  ["Kestrel", "critical", "usage", "Kestrel Logistics has used every pentest run", "5 of 5 used. New runs are blocked until renewal.", 6],
  ["Cobalt", "critical", "billing", "Cobalt Freight is suspended", "Invoice INV-2025-0912 is overdue.", 3],
].map(([o, severity, category, title, detail, raised], i) => inWs({ external_id: `alert-${i}`, licence_account_id: licence(o).id, severity, category, title, detail, raised_at: ago(raised) })));
await insert("invoices", [
  ["INV-2026-0188", "Aldgate", "paid", 68000, 200, 170], ["INV-2026-0104", "Kestrel", "paid", 12500, 310, 280],
  ["INV-2025-0912", "Cobalt", "overdue", 18000, 80, 50], ["INV-2026-0142", "Northbridge", "issued", 3900, 5, -25],
  ["INV-2026-0143", "Northbridge", "partially_paid", 54000, 20, -10], ["INV-2026-0190", "Harbour", "paid", 12500, 17, -13],
  ["INV-2026-0131", "Northbridge", "paid", 3900, 35, 5], ["INV-2026-0196", "Meridian", "draft", 1800, 0, -30],
].map(([number, o, status, net, issued, due]) => {
  const subtotal = pounds(net), vat = Math.round(subtotal * 0.2), total = subtotal + vat;
  const paid = status === "paid" ? total : status === "partially_paid" ? Math.round(total / 2) : 0;
  const paidOn = ago(Math.max(due, 1));
  return inWs({ source: "licensing", external_id: number, number, organization_id: org(o).id, licence_account_id: licence(o).id, customer_name: org(o).name, status, issue_date: day(ago(issued)), due_date: day(due >= 0 ? ago(due) : ahead(-due)), subtotal_pence: subtotal, vat_pence: vat, total_pence: total, paid_pence: paid, paid_at: status === "paid" ? paidOn : null, lines: json([{ description: "Licences", quantity: 1, unitPricePence: subtotal, totalPence: subtotal }]), payments: json(paid ? [{ amountPence: paid, method: "bank_transfer", reference: number, receivedAt: paidOn.toISOString() }] : []) });
}));

// --- Inbox items and the bell --------------------------------------------
await insert("inbox_items", [
  inWs({ type: "transcript", source: "granola", title: "Call with Callum Dray, Solent Marine", body: "Callum wants 250 devices covered and two pentests a year. Beatrice needs the security questionnaire first.", received_at: ago(1) }),
  inWs({ type: "mcp_suggestion", source: "mcp", title: "Add Tobias Fenn at Aldgate Clearing Bank", body: "Copied on six emails about the firewall change.", received_at: ago(2) }),
]);
await insert("notifications", [
  ["email_replied", "Claire Bennett replied", "Thanks, that works for us.", "/inbox", 0],
  ["licence_alert", "Kestrel has used every pentest run", "5 of 5 used.", `/organizations/${org("Kestrel").id}`, 6],
  ["invoice_overdue", "INV-2025-0912 is overdue", "Cobalt Freight Systems owes £21,600.", "/invoices", 50],
].map(([kind, title, body, href, d], i) => inWs({ user_id: alex.id, kind, title, body, href, created_at: ago(d, 1), read_at: i === 2 ? ago(40) : null, dedupe_key: `dev-${i}` })));

const [{ n }] = await sql`select count(*)::int as n from organizations`;
console.log(`Seeded ${n} companies, ${contacts.length + 2} contacts and ${deals.length} deals. Sign in as alex@zarco.test / password123`);
await sql.end();
