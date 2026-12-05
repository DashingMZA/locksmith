// Turns the notification email (src/notification.ts) into a template the Rust API fills in, so the API sends the
// react-email design without running Node. `buildTemplate` renders the component once per tone with placeholders
// and cuts the result into parts; `buildSamples` renders real emails with react-email, and the API's tests check
// that filling the template gives exactly those. scripts/templates.ts writes both files.
import { LOGO_IMAGES } from "./brand.js";
import { NOTIFICATION_TONES, renderNotificationEmail, type NotificationEmailProps } from "./notification.js";

/** Placeholders the API replaces. Plain ASCII, so HTML escaping leaves them as they are. */
export const SLOT = {
  workspace: "@@LS_WORKSPACE@@",
  product: "@@LS_PRODUCT@@",
  title: "@@LS_TITLE@@",
  body: "@@LS_BODY@@",
  preview: "@@LS_PREVIEW@@",
  /** The invisible padding react-email puts after a short preview line. */
  previewPad: "@@LS_PREVIEW_PAD@@",
  label: "@@LS_LABEL@@",
  value: "@@LS_VALUE@@",
  href: "@@LS_HREF@@",
  footer: "@@LS_FOOTER@@",
} as const;

/** react-email's `Preview` cuts the line at this many characters and pads a shorter one up to it. */
const PREVIEW_MAX = 150;

interface ToneTemplate {
  /** Everything before the first details row. */
  head: string;
  /** One details row. */
  row: string;
  /** Between the last row and the button. */
  middle: string;
  /** The button; left out when there is no link. */
  action: string;
  /** Everything after the button. */
  tail: string;
}

export interface EmailTemplate {
  note: string;
  preview: { max: number; pad_open: string; pad_unit: string; pad_close: string };
  tones: Record<string, ToneTemplate>;
  inline: { filename: string; content_type: string; content: string; content_id: string }[];
}

const fail = (what: string): never => {
  throw new Error(`email template: ${what}. react-email's markup changed: update src/template.ts`);
};

/** Cuts `whole` where `part` is, once. */
function around(whole: string, part: string): [string, string] {
  const at = whole.indexOf(part);
  if (at < 0 || whole.indexOf(part, at + 1) >= 0) fail(`expected one "${part.slice(0, 40)}"`);
  return [whole.slice(0, at), whole.slice(at + part.length)];
}

export async function buildTemplate(): Promise<EmailTemplate> {
  const tones: Record<string, ToneTemplate> = {};
  let preview: EmailTemplate["preview"] | undefined;
  for (const tone of NOTIFICATION_TONES) {
    const base: NotificationEmailProps = {
      workspace: SLOT.workspace,
      product: SLOT.product,
      tone,
      title: SLOT.title,
      // The body is drawn twice, as the paragraph and as the preview line: told apart by rendering it as the
      // preview's placeholder and renaming the paragraph's copy below.
      body: SLOT.preview,
      rows: [[SLOT.label, SLOT.value]],
      href: SLOT.href,
      footer: SLOT.footer,
    };
    const one = await renderNotificationEmail(base);
    const two = await renderNotificationEmail({ ...base, rows: [...base.rows, ["@@LS_L2@@", "@@LS_V2@@"]] });
    const bare = await renderNotificationEmail({ ...base, href: null });

    // The second row is what `two` has and `one` does not.
    const start = two.lastIndexOf("<tr", two.indexOf("@@LS_L2@@"));
    const second = two.slice(start, start + two.length - one.length);
    if (two.slice(0, start) + two.slice(start + second.length) !== one) fail("the details rows are not contiguous");
    const row = second.replace("@@LS_L2@@", SLOT.label).replace("@@LS_V2@@", SLOT.value);
    const [beforeRow, afterRow] = around(one, row);

    // The button is what `one` has and `bare` does not.
    let at = 0;
    while (at < bare.length && one[at] === bare[at]) at += 1;
    const action = one.slice(at, at + one.length - bare.length);
    if (one.slice(0, at) + one.slice(at + action.length) !== bare || !action.includes(SLOT.href))
      fail("the button is not one piece");
    const [middle, tail] = around(afterRow, action);

    // The preview line comes first; the paragraph's copy of the body is the second occurrence.
    const first = beforeRow.indexOf(SLOT.preview);
    const [open, close] = ["<div>", "</div>"];
    const padStart = first + SLOT.preview.length;
    const padEnd = beforeRow.indexOf(close, padStart);
    if (first < 0 || !beforeRow.startsWith(open, padStart) || padEnd < 0) fail("the preview padding moved");
    const pad = beforeRow.slice(padStart + open.length, padEnd);
    const count = PREVIEW_MAX - SLOT.preview.length;
    const unit = pad.slice(0, pad.length / count);
    if (unit.length === 0 || unit.repeat(count) !== pad) fail("the preview padding is not a repeated unit");
    const rest = beforeRow.slice(padEnd + close.length);
    const [toBody, fromBody] = around(rest, SLOT.preview);
    const head = beforeRow.slice(0, padStart) + SLOT.previewPad + toBody + SLOT.body + fromBody;

    preview ??= { max: PREVIEW_MAX, pad_open: open, pad_unit: unit, pad_close: close };
    if (preview.pad_unit !== unit) fail("the preview padding differs between tones");
    tones[tone] = { head, row, middle, action, tail };
  }
  return {
    note: "Generated by packages/emails (npm run templates -w @locksmith/emails) from src/notification.ts: do not edit by hand.",
    preview: preview!,
    tones,
    inline: LOGO_IMAGES.map((i) => ({
      filename: i.filename,
      content_type: i.contentType,
      content: i.content,
      content_id: i.contentId,
    })),
  };
}

export interface EmailSample {
  input: NotificationEmailProps;
  html: string;
}

const FOOTER = "You get this email because you own this workspace in Locksmith.";
/** Inputs that cover every part: each tone, with and without a button, 2 to 4 rows, escaping, long preview lines. */
const SAMPLES: NotificationEmailProps[] = [
  {
    workspace: "Acme",
    product: "Agent Gateway",
    tone: "urgent",
    title: "All agents are paused",
    body: "dana@acme.test paused every agent in this workspace.",
    rows: [
      ["Workspace", "Acme"],
      ["By", "dana@acme.test"],
      ["When", "Thu, 03 Dec 2026 10:00:00 GMT"],
    ],
    href: "https://console.example.test/#/access/agents",
    footer: FOOTER,
  },
  {
    workspace: `Tom & Jerry's <b>"lab"</b>`,
    product: "Agent Gateway",
    tone: "warning",
    title: `A session of <script>alert('x')</script> was revoked`,
    body: `o'neil+tag@acme.test ended one live session of <script>alert('x')</script> & "more". ${"Long ".repeat(40)}`,
    rows: [
      ["Workspace", `Tom & Jerry's <b>"lab"</b>`],
      ["By", "o'neil+tag@acme.test"],
      ["Agent", `<script>alert('x')</script>`],
      ["When", "Thu, 03 Dec 2026 10:00:00 GMT"],
    ],
    href: "https://console.example.test/#/access/sessions?a=1&b='2'",
    footer: FOOTER,
  },
  {
    workspace: "Ünïcödé 工作区 🔐",
    product: "Organization",
    tone: "brand",
    title: "Email alerts work",
    // Exactly at, and one under, react-email's preview length are both covered by the two samples below.
    body: "é".repeat(150),
    rows: [
      ["Workspace", "Ünïcödé 工作区 🔐"],
      ["When", "Thu, 03 Dec 2026 10:00:00 GMT"],
    ],
    href: null,
    footer: FOOTER,
  },
  {
    workspace: "@@LS_TITLE@@",
    product: "Security",
    tone: "urgent",
    title: "A honey token was used",
    body: "x".repeat(149),
    rows: [
      ["Workspace", "@@LS_TITLE@@"],
      ["Secret", "@@LS_VALUE@@ @@LS_BODY@@"],
      ["When", "Thu, 03 Dec 2026 10:00:00 GMT"],
    ],
    href: null,
    footer: FOOTER,
  },
];

export async function buildSamples(): Promise<EmailSample[]> {
  return Promise.all(SAMPLES.map(async (input) => ({ input, html: await renderNotificationEmail(input) })));
}

/** The two generated files, as the script writes them. */
export const TEMPLATE_FILE = "services/control-plane/src/notify/email_template.json";
export const SAMPLES_FILE = "services/control-plane/src/notify/email_samples.json";
export const fileText = (v: unknown): string => `${JSON.stringify(v, null, 1)}\n`;
