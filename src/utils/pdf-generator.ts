/**
 * CV PDF export with jsPDF (client-side; also runs in Node for local checks).
 *
 * Three formats: the full CV, a 2-page resume and a 1-page summary.
 * The resumes have a page budget: they are laid out at decreasing densities
 * (fewer bullets, tighter spacing) until they fit it. Nothing is truncated
 * mid-sentence; every block checks for a page break before it is drawn.
 */
import type { jsPDF } from "jspdf";
import type {
  CVData,
  Education,
  Experience,
  PDFFormat,
  Skills,
} from "../types/cv";
import { formatDate } from "./date-formatter";
import { toPdfText } from "./text-sanitizer";

type RGB = [number, number, number];
type FontStyle = "normal" | "bold" | "italic";

const COLORS: Record<"accent" | "text" | "muted" | "rule", RGB> = {
  accent: [0, 102, 204],
  text: [33, 33, 33],
  muted: [96, 96, 96],
  rule: [205, 205, 205],
};

const PAGE = {
  width: 210,
  height: 297,
  margin: 18,
  firstTop: 18,
  continuationTop: 22,
  bottom: 280,
  footerY: 289,
};
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;
const PT_TO_MM = 0.3528;
const BULLET_INDENT = 4;

const SIZE = {
  name: 21,
  title: 12.5,
  contact: 8.8,
  section: 11,
  entryTitle: 10.4,
  entrySubtitle: 9.4,
  body: 9.2,
  small: 8.4,
};

interface Layout {
  /** Font-size multiplier. */
  scale: number;
  /** Vertical-spacing multiplier. */
  space: number;
  /** Max bullets for each main role, by position; the last value repeats. */
  bullets: number[];
}

const PAGE_BUDGET: Partial<Record<PDFFormat, number>> = {
  resume: 2,
  summary: 1,
};

const LAYOUTS: Record<PDFFormat, Layout[]> = {
  full: [{ scale: 1, space: 1, bullets: [Infinity] }],
  resume: [
    { scale: 1, space: 1, bullets: [5, 4, 3] },
    { scale: 1, space: 0.85, bullets: [4, 4, 3] },
    { scale: 0.97, space: 0.8, bullets: [4, 3, 2] },
    { scale: 0.94, space: 0.7, bullets: [3, 3, 2] },
  ],
  summary: [
    { scale: 0.97, space: 0.85, bullets: [4, 2, 1] },
    { scale: 0.95, space: 0.75, bullets: [3, 2, 1] },
    { scale: 0.92, space: 0.7, bullets: [3, 1, 1] },
    { scale: 0.9, space: 0.6, bullets: [2, 1, 1] },
  ],
};

const MAIN_ROLES_IN_RESUMES = 3;

// ============ Writer: cursor, fonts, wrapping, page breaks ============

class PdfWriter {
  y = PAGE.firstTop;

  constructor(
    readonly pdf: jsPDF,
    readonly layout: Layout,
    private readonly drawRunningHeader: () => void,
  ) {}

  size(base: number): number {
    return base * this.layout.scale;
  }

  gap(mm: number): number {
    return mm * this.layout.space;
  }

  /** Line height in mm for a base font size. */
  lineHeight(base: number): number {
    return this.size(base) * PT_TO_MM * (1.25 + 0.15 * this.layout.space);
  }

  font(style: FontStyle, base: number, color: RGB = COLORS.text): void {
    this.pdf.setFont("helvetica", style);
    this.pdf.setFontSize(this.size(base));
    this.pdf.setTextColor(...color);
  }

  width(text: string): number {
    return this.pdf.getTextWidth(text);
  }

  /** Greedy word wrap with the current font; the first line may be narrower. */
  wrap(text: string, width: number, firstWidth = width): string[] {
    const lines: string[] = [];
    let current = "";
    for (const word of toPdfText(text).split(" ")) {
      const limit = lines.length === 0 ? firstWidth : width;
      const candidate = current ? `${current} ${word}` : word;
      if (current && this.width(candidate) > limit) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  /** Starts a new page when `height` does not fit; returns true if it did. */
  ensure(height: number): boolean {
    if (this.y + height <= PAGE.bottom) return false;
    this.pdf.addPage();
    this.y = PAGE.continuationTop;
    this.drawRunningHeader();
    return true;
  }

  rule(color: RGB = COLORS.rule, lineWidth = 0.2): void {
    this.pdf.setDrawColor(...color);
    this.pdf.setLineWidth(lineWidth);
    this.pdf.line(PAGE.margin, this.y, PAGE.width - PAGE.margin, this.y);
  }
}

// ============ Building blocks ============

function bulletHeight(w: PdfWriter, text: string, base = SIZE.body): number {
  w.font("normal", base);
  const lines = w.wrap(text, CONTENT_WIDTH - BULLET_INDENT);
  return lines.length * w.lineHeight(base) + w.gap(1.2);
}

function bullet(w: PdfWriter, text: string, base = SIZE.body): void {
  w.ensure(bulletHeight(w, text, base));
  w.font("normal", base);
  const lineHt = w.lineHeight(base);
  const lines = w.wrap(text, CONTENT_WIDTH - BULLET_INDENT);
  const dotY = w.y - w.size(base) * PT_TO_MM * 0.32;
  w.pdf.setFillColor(...COLORS.accent);
  w.pdf.circle(PAGE.margin + 1.3, dotY, 0.65, "F");
  lines.forEach((line, i) =>
    w.pdf.text(line, PAGE.margin + BULLET_INDENT, w.y + i * lineHt),
  );
  w.y += lines.length * lineHt + w.gap(1.2);
}

function paragraphHeight(
  w: PdfWriter,
  text: string,
  base = SIZE.body,
  style: FontStyle = "normal",
): number {
  w.font(style, base);
  return w.wrap(text, CONTENT_WIDTH).length * w.lineHeight(base) + w.gap(1.5);
}

function paragraph(
  w: PdfWriter,
  text: string,
  base = SIZE.body,
  style: FontStyle = "normal",
): void {
  w.font(style, base);
  const lineHt = w.lineHeight(base);
  for (const line of w.wrap(text, CONTENT_WIDTH)) {
    if (w.ensure(lineHt)) w.font(style, base);
    w.pdf.text(line, PAGE.margin, w.y);
    w.y += lineHt;
  }
  w.y += w.gap(1.5);
}

/** "Label: value…" on one wrapped paragraph with a bold label. */
function labeledLine(
  w: PdfWriter,
  label: string,
  value: string,
  base = SIZE.body,
): void {
  const head = `${toPdfText(label)}: `;
  w.font("bold", base);
  const headWidth = w.width(head);
  w.font("normal", base);
  const lineHt = w.lineHeight(base);
  const lines = w.wrap(value, CONTENT_WIDTH, CONTENT_WIDTH - headWidth);
  w.ensure(lines.length * lineHt);
  w.font("bold", base);
  w.pdf.text(head, PAGE.margin, w.y);
  w.font("normal", base);
  lines.forEach((line, i) =>
    w.pdf.text(line, PAGE.margin + (i === 0 ? headWidth : 0), w.y + i * lineHt),
  );
  w.y += lines.length * lineHt + w.gap(1.2);
}

const SECTION_HEIGHT = 9;

function section(w: PdfWriter, title: string, keepWithNext = 10): void {
  w.ensure(w.gap(SECTION_HEIGHT) + keepWithNext);
  w.y += w.gap(2);
  w.font("bold", SIZE.section, COLORS.accent);
  w.pdf.text(title.toUpperCase(), PAGE.margin, w.y);
  w.y += 1.6;
  w.rule(COLORS.accent, 0.4);
  w.y += w.gap(5);
}

interface EntryHeader {
  title: string;
  subtitle: string;
  dates: string;
}

function entryHeaderHeight(w: PdfWriter): number {
  return w.lineHeight(SIZE.entryTitle) + w.lineHeight(SIZE.entrySubtitle);
}

/** Bold title with right-aligned dates, then an accent subtitle line. */
function entryHeader(w: PdfWriter, entry: EntryHeader, keepWithNext = 0): void {
  w.ensure(entryHeaderHeight(w) + keepWithNext);
  w.font("normal", SIZE.small, COLORS.muted);
  const dates = toPdfText(entry.dates);
  const datesWidth = w.width(dates);
  w.pdf.text(dates, PAGE.width - PAGE.margin - datesWidth, w.y);
  w.font("bold", SIZE.entryTitle);
  const titleLines = w.wrap(entry.title, CONTENT_WIDTH - datesWidth - 4);
  const titleHt = w.lineHeight(SIZE.entryTitle);
  titleLines.forEach((line, i) => w.pdf.text(line, PAGE.margin, w.y + i * titleHt));
  w.y += titleLines.length * titleHt;
  w.font("italic", SIZE.entrySubtitle, COLORS.accent);
  for (const line of w.wrap(entry.subtitle, CONTENT_WIDTH)) {
    w.pdf.text(line, PAGE.margin, w.y);
    w.y += w.lineHeight(SIZE.entrySubtitle);
  }
  w.y += w.gap(0.6);
}

// ============ Data helpers ============

const visibleInPdf = <T extends { showInPdf?: boolean }>(items: T[] = []): T[] =>
  items.filter((item) => item.showInPdf !== false);

function dateRange(start?: string | null, end?: string | null): string {
  return `${formatDate(start)} – ${formatDate(end)}`;
}

function yearRange(job: Experience): string {
  const start = formatDate(job.startDate, true);
  const end = formatDate(job.endDate, true);
  return start === end ? start : `${start}–${end}`;
}

function topHighlights(job: Experience, max: number): string[] {
  return job.highlights
    .map((h, index) => ({ ...h, index }))
    .sort((a, b) => (a.priority ?? a.index + 1) - (b.priority ?? b.index + 1))
    .slice(0, max)
    .map((h) => h.text);
}

function bulletsFor(layout: Layout, position: number): number {
  const { bullets } = layout;
  return bullets[Math.min(position, bullets.length - 1)];
}

function skillRows(skills: Skills): [string, string[]][] {
  const data = [
    ...(skills.bigData ?? []),
    ...(skills.databases?.relational ?? []),
    ...(skills.databases?.nosql ?? []),
  ];
  const rows: [string, string[] | undefined][] = [
    ["Generative AI & Agents", skills.genAI],
    ["Machine Learning", skills.machineLearning],
    ["Cloud & MLOps", skills.cloudAndMLOps],
    ["Languages", skills.languages],
    ["Data", data],
    ["Visualization", skills.visualization],
    ["Tools", skills.tools],
  ];
  return rows.filter((row): row is [string, string[]] => !!row[1]?.length);
}

function displayUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
}

// ============ Sections ============

function drawHeader(w: PdfWriter, cv: CVData): void {
  const { personal } = cv;
  const { contact } = personal;
  w.font("bold", SIZE.name);
  w.pdf.text(toPdfText(personal.name.full), PAGE.margin, w.y + 2);
  w.y += w.gap(9) + 1;
  w.font("normal", SIZE.title, COLORS.accent);
  w.pdf.text(toPdfText(personal.title), PAGE.margin, w.y);
  w.y += w.gap(6);

  const sep = "  •  ";
  w.font("normal", SIZE.contact, COLORS.muted);
  const lineOne =
    [personal.location, contact.phone]
      .filter((part): part is string => !!part)
      .map(toPdfText)
      .join(sep) + sep;
  w.pdf.text(lineOne, PAGE.margin, w.y);
  const emailX = PAGE.margin + w.width(lineOne);
  w.pdf.textWithLink(contact.email, emailX, w.y, { url: `mailto:${contact.email}` });
  w.y += w.lineHeight(SIZE.contact);

  const links = [contact.website, contact.linkedin, contact.github].filter(
    (url): url is string => !!url,
  );
  let x = PAGE.margin;
  links.forEach((url, i) => {
    const label = displayUrl(url);
    w.font("normal", SIZE.contact, COLORS.accent);
    w.pdf.textWithLink(label, x, w.y, { url });
    x += w.width(label);
    if (i < links.length - 1) {
      w.font("normal", SIZE.contact, COLORS.muted);
      w.pdf.text(sep, x, w.y);
      x += w.width(sep);
    }
  });
  w.y += w.gap(3.5);
  w.rule();
  w.y += w.gap(3);
}

function summaryParagraphs(cv: CVData, format: PDFFormat): string[] {
  const s = cv.personal.summary;
  const pitch = s.resume ?? s.brief;
  const paragraphs = format === "full" ? [pitch, s.full, s.connection] : [pitch];
  return paragraphs.filter((p): p is string => !!p);
}

function drawSummary(w: PdfWriter, cv: CVData, format: PDFFormat): void {
  section(w, "Professional Summary");
  summaryParagraphs(cv, format).forEach((p) => paragraph(w, p));
}

function drawJob(w: PdfWriter, job: Experience, maxBullets: number): void {
  const highlights = topHighlights(job, maxBullets);
  const subtitle = [job.company, job.location].filter(Boolean).join("  ·  ");
  const firstBullet = highlights[0] ? bulletHeight(w, highlights[0]) : 0;
  entryHeader(
    w,
    { title: job.title, subtitle, dates: dateRange(job.startDate, job.endDate) },
    firstBullet,
  );
  highlights.forEach((text) => bullet(w, text));
  w.y += w.gap(2.5);
}

function drawExperience(w: PdfWriter, cv: CVData, format: PDFFormat): void {
  const mainRoles = cv.experience.filter((job) => !job.earlyCareer);
  const shown =
    format === "full" ? mainRoles : mainRoles.slice(0, MAIN_ROLES_IN_RESUMES);
  section(w, "Professional Experience", entryHeaderHeight(w) + 10);
  shown.forEach((job, i) => drawJob(w, job, bulletsFor(w.layout, i)));

  if (format === "full") return;
  const earlier = mainRoles.slice(MAIN_ROLES_IN_RESUMES);
  if (!earlier.length) return;
  const summary = earlier
    .map((job) => `${job.title}, ${job.company} (${yearRange(job)})`)
    .join("; ");
  labeledLine(w, "Earlier roles", summary, SIZE.small);
}

function drawEarlyCareer(w: PdfWriter, cv: CVData): void {
  const early = cv.experience.filter((job) => job.earlyCareer);
  if (!early.length) return;
  section(w, "Earlier Experience");
  early.forEach((job) =>
    bullet(w, `${job.title} — ${job.company} (${yearRange(job)})`, SIZE.small),
  );
}

function educationSubtitle(edu: Education): string {
  return [edu.institution, edu.gpa ? `GPA ${edu.gpa}` : ""]
    .filter(Boolean)
    .join("  ·  ");
}

function drawEducation(w: PdfWriter, cv: CVData, format: PDFFormat): void {
  const items = visibleInPdf(cv.education);
  if (!items.length) return;
  const noteFor = (edu: Education) => (format !== "summary" ? edu.achievement : null);
  const noteHeight = (edu: Education) => {
    const note = noteFor(edu);
    return note ? paragraphHeight(w, note, SIZE.small, "italic") : 0;
  };
  section(w, "Education", entryHeaderHeight(w) + noteHeight(items[0]));
  items.forEach((edu) => {
    const note = noteFor(edu);
    entryHeader(
      w,
      {
        title: edu.degree,
        subtitle: educationSubtitle(edu),
        dates: dateRange(edu.startDate, edu.endDate ?? edu.expectedEndDate),
      },
      noteHeight(edu),
    );
    if (note) paragraph(w, note, SIZE.small, "italic");
    w.y += w.gap(1);
  });
}

function drawSkills(w: PdfWriter, cv: CVData, format: PDFFormat): void {
  const rows = skillRows(cv.skills);
  const shown = format === "summary" ? rows.slice(0, 5) : rows;
  section(w, "Technical Skills");
  shown.forEach(([label, items]) => labeledLine(w, label, items.join(", ")));
}

function publicationText(pub: NonNullable<CVData["publications"]>[number]): string {
  const venue = pub.journal ?? pub.institution;
  const kind = pub.type ? ` (${pub.type.toLowerCase()})` : "";
  return `${pub.title}${venue ? ` — ${venue}` : ""}, ${pub.year}${kind}`;
}

function leadershipText(role: NonNullable<CVData["leadership"]>[number]): string {
  const period = role.period.replace(/\b\d{4}-\d{2}\b/g, (d) => formatDate(d));
  return `${role.role}, ${role.organization} (${period})`;
}

function languagesText(cv: CVData): string {
  return (cv.languages ?? []).map((l) => `${l.name} — ${l.level}`).join("  ·  ");
}

function drawList(w: PdfWriter, title: string, items: string[]): void {
  if (!items.length) return;
  section(w, title, bulletHeight(w, items[0]));
  items.forEach((text) => bullet(w, text));
}

function drawSupporting(w: PdfWriter, cv: CVData): void {
  drawList(w, "Publications", (cv.publications ?? []).map(publicationText));
  drawList(w, "Leadership", visibleInPdf(cv.leadership).map(leadershipText));
  drawList(
    w,
    "Awards",
    visibleInPdf(cv.awards).map((a) => `${a.title} (${a.year})`),
  );
  drawList(
    w,
    "Certifications",
    visibleInPdf(cv.certifications).map(
      (c) => `${c.name}${c.issuer ? ` — ${c.issuer}` : ""} (${formatDate(c.date)})`,
    ),
  );
  if (cv.languages?.length) {
    section(w, "Languages");
    paragraph(w, languagesText(cv));
  }
}

/** One-page format: the supporting sections as single labeled lines. */
function drawAdditional(w: PdfWriter, cv: CVData): void {
  const publication = cv.publications?.[0];
  const leadership = visibleInPdf(cv.leadership)[0];
  section(w, "Additional");
  if (publication) labeledLine(w, "Publication", publicationText(publication));
  if (leadership) labeledLine(w, "Leadership", leadershipText(leadership));
  if (cv.languages?.length) labeledLine(w, "Languages", languagesText(cv));
}

// ============ Page furniture ============

function runningHeader(pdf: jsPDF, cv: CVData): () => void {
  return () => {
    const { personal } = cv;
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    pdf.setTextColor(...COLORS.accent);
    pdf.text(toPdfText(personal.name.full), PAGE.margin, 12);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    pdf.setTextColor(...COLORS.muted);
    const right = toPdfText(`${personal.title}  •  ${personal.contact.email}`);
    pdf.text(right, PAGE.width - PAGE.margin, 12, { align: "right" });
    pdf.setDrawColor(...COLORS.rule);
    pdf.setLineWidth(0.2);
    pdf.line(PAGE.margin, 14, PAGE.width - PAGE.margin, 14);
  };
}

function drawFooters(pdf: jsPDF, cv: CVData, format: PDFFormat): void {
  const total = pdf.getNumberOfPages();
  const website = cv.personal.contact.website;
  const fullCv = website ? `Full CV: ${displayUrl(website)}/cv` : "";
  for (let i = 1; i <= total; i++) {
    pdf.setPage(i);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.5);
    pdf.setTextColor(...COLORS.muted);
    const pageLabel = total > 1 ? `Page ${i} of ${total}` : "";
    const parts =
      format !== "full" && i === total ? [fullCv, pageLabel] : [pageLabel];
    const footer = parts.filter(Boolean).join("   •   ");
    if (footer) {
      pdf.text(footer, PAGE.width / 2, PAGE.footerY, { align: "center" });
    }
  }
}

function drawBody(w: PdfWriter, cv: CVData, format: PDFFormat): void {
  drawHeader(w, cv);
  drawSummary(w, cv, format);
  drawExperience(w, cv, format);
  if (format === "full") drawEarlyCareer(w, cv);
  drawEducation(w, cv, format);
  drawSkills(w, cv, format);
  if (format === "summary") drawAdditional(w, cv);
  else drawSupporting(w, cv);
}

// ============ Entry points ============

function filenameFor(cv: CVData, format: PDFFormat): string {
  const first = cv.personal.name.first.replace(/\s+/g, "_");
  const last = cv.personal.name.last.split(" ")[0];
  const suffix = { full: "CV_Full", resume: "Resume_2pg", summary: "Resume_1pg" };
  return toPdfText(`${first}_${last}_${suffix[format]}.pdf`);
}

async function render(cv: CVData, format: PDFFormat, layout: Layout): Promise<jsPDF> {
  const { jsPDF: JsPDF } = await import("jspdf");
  const pdf = new JsPDF({ orientation: "p", unit: "mm", format: "a4" });
  const writer = new PdfWriter(pdf, layout, runningHeader(pdf, cv));
  drawBody(writer, cv, format);
  drawFooters(pdf, cv, format);
  const skills = [...(cv.skills.genAI ?? []), ...(cv.skills.machineLearning ?? [])];
  pdf.setProperties({
    title: `${cv.personal.name.full} — ${cv.personal.title}`,
    subject: "Curriculum Vitae",
    author: cv.personal.name.full,
    keywords: skills.slice(0, 10).join(", "),
    creator: "Artemio Padilla CV Generator",
  });
  return pdf;
}

export interface BuiltPDF {
  pdf: jsPDF;
  filename: string;
  pages: number;
}

/** Renders at decreasing densities until the format's page budget is met. */
export async function buildPDF(
  cvData: CVData,
  format: PDFFormat = "full",
): Promise<BuiltPDF> {
  const budget = PAGE_BUDGET[format] ?? Infinity;
  let pdf: jsPDF | undefined;
  for (const layout of LAYOUTS[format]) {
    pdf = await render(cvData, format, layout);
    if (pdf.getNumberOfPages() <= budget) break;
  }
  if (!pdf) throw new Error(`No layout defined for format "${format}"`);
  return {
    pdf,
    filename: filenameFor(cvData, format),
    pages: pdf.getNumberOfPages(),
  };
}

export async function generatePDF(
  cvData: CVData,
  format: PDFFormat = "full",
): Promise<void> {
  const { pdf, filename } = await buildPDF(cvData, format);
  pdf.save(filename);
}
