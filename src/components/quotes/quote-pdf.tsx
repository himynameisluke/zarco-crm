import type { ComponentProps, ReactNode } from "react";
import { Circle, Document, G, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";

import { MARK } from "@/components/brand/sun-mark";
import { formatDateShort, formatMoneyExact } from "@/lib/format";
import type { QuoteDocument } from "@/lib/quotes/document";
import { fitText, type Face } from "@/lib/quotes/pdf-fonts";
import { formatQuantity, vatLabel } from "@/lib/quotes/totals";

// The colours in app/globals.css, which a PDF cannot read.
const INK = "#2b1b0e";
const INK_2 = "#4d3a2a";
const INK_3 = "#6a5644";
const LINE = "#e3ddd7";
const LINE_2 = "#c9c1b9";

// In points. A4 is 595 wide.
const SIZE = 9.5;
const MARGIN = 48;
const WIDTH = 595.28 - 2 * MARGIN;
const QUANTITY = 54;
const PRICE = 84;
const AMOUNT = 88;
const GAP = 14;
const TITLE = 200;
const DESCRIPTION = WIDTH - QUANTITY - PRICE - AMOUNT - GAP;
const ISSUER = WIDTH - TITLE - 24 - 34 - 10;

const s = StyleSheet.create({
  page: { paddingTop: 44, paddingBottom: 70, paddingHorizontal: MARGIN, fontSize: SIZE, color: INK },
  header: { flexDirection: "row", justifyContent: "space-between", gap: 24 },
  issuer: { flexDirection: "row", gap: 10 },
  issuerText: { width: ISSUER },
  quiet: { color: INK_3 },
  heading: { width: TITLE, alignItems: "flex-end" },
  title: { textAlign: "right" },
  dates: { marginTop: 8, width: 138 },
  date: { flexDirection: "row", justifyContent: "space-between" },
  bold: { fontWeight: 700 },
  customer: { marginTop: 26 },
  label: { fontSize: 8.5, fontWeight: 700, color: INK_3 },
  table: { marginTop: 22 },
  head: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: LINE_2, paddingBottom: 5, paddingTop: 2 },
  row: { flexDirection: "row", borderBottomWidth: 0.75, borderBottomColor: LINE, paddingVertical: 6 },
  description: { width: DESCRIPTION + GAP },
  quantity: { width: QUANTITY, textAlign: "right", paddingRight: 10 },
  price: { width: PRICE, textAlign: "right", paddingRight: 10 },
  amount: { width: AMOUNT, textAlign: "right" },
  totals: { marginTop: 10, marginLeft: "auto", width: 230 },
  total: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  grandTotal: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: LINE_2,
    marginTop: 4,
    paddingTop: 7,
  },
  words: { marginTop: 18 },
  footer: {
    position: "absolute",
    left: 48,
    right: 48,
    bottom: 26,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 20,
    borderTopWidth: 0.75,
    borderTopColor: LINE,
    paddingTop: 7,
    fontSize: 8,
    color: INK_3,
  },
  footerText: { flex: 1 },
});

type Style = Exclude<ComponentProps<typeof View>["style"], unknown[] | undefined>;

/**
 * Words of our own. The size and line height are set here and not once for the
 * page: inherited, they make the renderer lose the footer.
 */
type PlainProps = { style?: Style | Style[]; children?: ReactNode; minPresenceAhead?: number };
function Plain({ style = {}, ...props }: PlainProps) {
  return <Text {...props} style={[{ fontSize: SIZE, lineHeight: 1.45 }, ...[style].flat()]} />;
}

/** Text somebody typed, in whatever alphabet, `width` points wide. */
function Typed({
  children,
  width = WIDTH,
  size = SIZE,
  face = "regular",
  style,
}: {
  children: string;
  width?: number;
  size?: number;
  face?: Face;
  style?: Style;
}) {
  const { text, fontFamily } = fitText(children, { width, size, face });
  const font = {
    // `fontFamily` takes a list; the renderer's types have not caught up.
    fontFamily: fontFamily as unknown as string,
    fontSize: size,
    fontWeight: face === "bold" ? 700 : 400,
    lineHeight: 1.45,
  };
  return <Text style={[font, style ?? {}]}>{text}</Text>;
}

/**
 * A quote as a PDF. The same words and figures as quote-sheet.tsx, from the
 * same document. Call loadPdfFonts first.
 */
export function QuotePdf({ document: quote }: { document: QuoteDocument }) {
  const { issuer, customer } = quote;
  const money = (pence: number) => formatMoneyExact(pence, quote.currency);
  const footer = [
    issuer.name,
    issuer.companyNumber && `Company number ${issuer.companyNumber}`,
    issuer.vatNumber && `VAT number ${issuer.vatNumber}`,
  ].filter(Boolean);

  return (
    <Document
      title={`Quote ${quote.number}`}
      author={issuer.name}
      subject={`Quote for ${customer.company}`}
      creator={issuer.name}
      producer={issuer.name}
      language="en-GB"
    >
      <Page size="A4" style={[s.page, { fontFamily: "Figtree" }]}>
        <View style={s.header}>
          <View style={s.issuer}>
            <Mark size={34} />
            <View style={s.issuerText}>
              <Typed size={12} face="bold" width={ISSUER}>
                {issuer.name}
              </Typed>
              {issuer.address ? (
                <Typed style={s.quiet} width={ISSUER}>
                  {issuer.address}
                </Typed>
              ) : null}
              {issuer.website ? (
                <Typed style={s.quiet} width={ISSUER}>{issuer.website.replace(/^https?:\/\/|\/$/g, "")}</Typed>
              ) : null}
            </View>
          </View>
          <View style={s.heading}>
            <Typed style={s.title} size={20} face="title" width={TITLE}>
              {`Quote ${quote.number}`}
            </Typed>
            <View style={s.dates}>
              <View style={s.date}>
                <Plain style={s.quiet}>Date</Plain>
                <Plain>{formatDateShort(quote.date)}</Plain>
              </View>
              {quote.validUntil ? (
                <View style={s.date}>
                  <Plain style={s.quiet}>Valid until</Plain>
                  <Plain style={s.bold}>{formatDateShort(quote.validUntil)}</Plain>
                </View>
              ) : null}
            </View>
          </View>
        </View>

        <View style={s.customer}>
          <Plain style={s.label}>Prepared for</Plain>
          <Typed size={12} face="bold">
            {customer.company}
          </Typed>
          {customer.contact ? <Typed>{customer.contact}</Typed> : null}
        </View>

        <View style={s.table}>
          {/* `fixed` repeats the headings at the top of every page the lines run on to. */}
          <View style={s.head} fixed>
            <Plain style={[s.label, s.description]}>Description</Plain>
            <Plain style={[s.label, s.quantity]}>Quantity</Plain>
            <Plain style={[s.label, s.price]}>Unit price</Plain>
            <Plain style={[s.label, s.amount]}>Amount</Plain>
          </View>
          {quote.lines.map((line, i) => (
            // A line stays on one page unless it is a long piece of writing.
            <View key={i} style={s.row} wrap={line.description.length > 600}>
              <Typed style={s.description} width={DESCRIPTION}>
                {line.description}
              </Typed>
              <Plain style={s.quantity}>{formatQuantity(line.quantity)}</Plain>
              <Plain style={s.price}>{money(line.unitPricePence)}</Plain>
              <Plain style={[s.amount, s.bold]}>{money(line.totalPence)}</Plain>
            </View>
          ))}
        </View>

        <View style={s.totals} wrap={false}>
          <Total label="Subtotal">{money(quote.subtotalPence)}</Total>
          <Total label={vatLabel(quote.taxRate)}>{money(quote.taxPence)}</Total>
          <View style={s.grandTotal}>
            <Plain style={{ fontSize: 11, fontWeight: 700 }}>Total</Plain>
            <Plain style={{ fontSize: 15, fontWeight: 700 }}>{money(quote.totalPence)}</Plain>
          </View>
        </View>

        {quote.notes ? <Words title="Notes">{quote.notes}</Words> : null}
        {quote.terms ? <Words title="Terms">{quote.terms}</Words> : null}

        <View style={s.footer} fixed>
          <Typed style={s.footerText} size={8} width={WIDTH - 130}>
            {footer.join("  ·  ")}
          </Typed>
          <Text
            render={({ pageNumber, totalPages }) => `Quote ${quote.number}, page ${pageNumber} of ${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  );
}

function Total({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={s.total}>
      <Plain style={s.quiet}>{label}</Plain>
      <Plain>{children}</Plain>
    </View>
  );
}

function Words({ title, children }: { title: string; children: string }) {
  return (
    <View style={s.words}>
      <Plain style={s.label} minPresenceAhead={30}>
        {title}
      </Plain>
      <Typed style={{ color: INK_2 }}>{children}</Typed>
    </View>
  );
}

/** SunMark, in the PDF renderer's own elements. */
function Mark({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      {[15, 0].map((turn) => (
        <G key={turn} fill={turn ? MARK.backPetals : MARK.frontPetals}>
          {MARK.turns.map((deg) => (
            <Path key={deg} d={MARK.petal} transform={`rotate(${deg + turn} 16 16)`} />
          ))}
        </G>
      ))}
      <Circle cx={16} cy={16} r={6.5} fill={MARK.face} />
      {MARK.seeds.map(([x, y]) => (
        <Circle key={`${x}-${y}`} cx={Number(x)} cy={Number(y)} r={0.95} fill={MARK.seed} />
      ))}
    </Svg>
  );
}
