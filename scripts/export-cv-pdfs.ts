/**
 * Exports the three CV PDFs to disk with the same generator the site uses,
 * so layout changes can be checked without a browser.
 *
 * Usage: npm run export:cv-pdfs [-- <output-dir>]   (default: cv-pdfs/)
 */
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import type { CVData, PDFFormat } from "../src/types/cv";
import { buildPDF } from "../src/utils/pdf-generator";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(process.argv[2] ?? join(root, "cv-pdfs"));
const cvData = JSON.parse(
  readFileSync(join(root, "src", "content", "cv", "cv-data.json"), "utf-8"),
) as CVData;
const formats: PDFFormat[] = ["full", "resume", "summary"];

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  for (const format of formats) {
    const { pdf, filename, pages } = await buildPDF(cvData, format);
    writeFileSync(join(outDir, filename), Buffer.from(pdf.output("arraybuffer")));
    console.log(`${format.padEnd(8)} ${pages} page(s)  ${join(outDir, filename)}`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
