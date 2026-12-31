import bold from "@fontsource/roboto/files/roboto-latin-700-normal.woff2?url";
import italic from "@fontsource/roboto/files/roboto-latin-400-italic.woff2?url";
import boldItalic from "@fontsource/roboto/files/roboto-latin-700-italic.woff2?url";
import chineseBold from "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-700-normal.woff2?url";
import symbols from "@fontsource/noto-sans-symbols-2/files/noto-sans-symbols-2-symbols-400-normal.woff2?url";

export const richFonts = [
  ["Roboto", bold, 700, "upright"],
  ["Roboto", italic, 400, "italic"],
  ["Roboto", boldItalic, 700, "italic"],
  ["Noto Sans SC", chineseBold, 700, "upright"],
  ["Noto Sans Symbols 2", symbols, 400, "upright"],
] as const;
