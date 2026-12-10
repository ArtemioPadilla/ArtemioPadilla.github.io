/**
 * Text helpers for the jsPDF exports.
 *
 * jsPDF's built-in Helvetica uses WinAnsi (cp1252) encoding: it renders
 * accents, en/em dashes, bullets and curly quotes, but nothing outside that
 * set. toPdfText keeps every character WinAnsi can show and rewrites only
 * the rest, so "Tecnológico" and "systems—designing" survive intact.
 */

const WIN_ANSI_EXTRAS = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁻": "-",
};

function isWinAnsi(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return (
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0xa0 && code <= 0xff) ||
    WIN_ANSI_EXTRAS.has(ch)
  );
}

/** Falls back to the unaccented base letter, or drops the character. */
function toWinAnsi(ch: string): string {
  if (isWinAnsi(ch)) return ch;
  const base = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  return [...base].filter(isWinAnsi).join("");
}

/** "10⁻⁹" → "10^-9": superscripts are outside WinAnsi. */
function flattenSuperscripts(text: string): string {
  return text.replace(
    /(\d)([⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+)/g,
    (_match, digit: string, sup: string) =>
      `${digit}^${[...sup].map((c) => SUPERSCRIPT_DIGITS[c]).join("")}`,
  );
}

export function toPdfText(text: string | null | undefined): string {
  if (!text) return "";
  const normalized = flattenSuperscripts(text.normalize("NFC"))
    .replace(/[‐-‒−]/g, "-")
    .replace(/―/g, "—")
    .replace(/[​-‍⁠﻿]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...normalized].map(toWinAnsi).join("");
}
