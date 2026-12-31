import { isPositiveFinite } from "../model/numeric.js";
import type { TableClipboardSnapshot } from "./model.js";
import type { TableBorderStyle } from "../document/border-style.js";
import { parseTableColor } from "../model/color.js";

/**
 * Encode the external HTML fallback without a browser DOM dependency.
 *
 * The lossless editor-to-editor representation remains Lexical JSON. This
 * codec intentionally emits a conservative interoperable table subset and
 * escapes every data-bearing token before it enters markup.
 */
export function encodeTableClipboardHtml(
  snapshot: TableClipboardSnapshot,
): string {
  const columns =
    snapshot.columnWidths === undefined
      ? ""
      : `<colgroup>${snapshot.columnWidths
          .map((width) =>
            isPositiveFinite(width)
              ? `<col style="width:${formatFiniteNumber(width)}px">`
              : "<col>",
          )
          .join("")}</colgroup>`;
  const rows = Array.from({ length: snapshot.rowCount }, (_, row) => {
    const cells = snapshot.cells
      .filter((candidate) => candidate.row === row)
      .sort((left, right) => left.column - right.column)
      .map((cell) => {
        const attributes: string[] = [];
        if (cell.rowSpan > 1) {
          attributes.push(`rowspan="${cell.rowSpan}"`);
        }
        if (cell.columnSpan > 1) {
          attributes.push(`colspan="${cell.columnSpan}"`);
        }
        const styles = ["white-space:pre-wrap"];
        const border = cell.border ?? snapshot.border;
        const borderCss = encodeBorderCss(border);
        if (borderCss !== null) styles.unshift(`border:${borderCss}`);
        // Lexical's own HTML import may store any CSS background; only shared
        // color tokens are safe to emit into markup.
        const background = parseTableColor(cell.backgroundColor);
        if (background !== null) {
          styles.unshift(`background-color:${background}`);
        }
        const verticalAlign = normalizeVerticalAlign(cell.verticalAlign);
        if (verticalAlign !== null) {
          styles.unshift(`vertical-align:${verticalAlign}`);
        }
        attributes.push(`style="${styles.join(";")}"`);
        const borderAttributes = encodeBorderAttributes(cell.border);
        if (borderAttributes !== "") attributes.push(borderAttributes);
        return `<${cell.tag} ${attributes.join(" ")}>${escapeHtmlText(
          snapshot.rowProperties[row]!.visible
            ? cell.visibleTextContent
            : cell.textContent,
        )}</${cell.tag}>`;
      })
      .join("");
    const properties = snapshot.rowProperties[row]!;
    const attributes = `data-soeditor-table-row-name="${escapeHtmlText(properties.name).replaceAll('"', "&quot;")}" data-soeditor-table-row-visible="${properties.visible}"`;
    return `<tr ${attributes}${properties.visible ? "" : ' style="display:none"'}>${cells}</tr>`;
  }).join("");
  const tableBorder = encodeBorderAttributes(snapshot.border);
  const tableStyle = encodeBorderCss(snapshot.border);
  return `<table${tableBorder === "" ? "" : ` ${tableBorder}`}${tableStyle === null ? "" : ` style="border:${tableStyle}"`}>${columns}<tbody>${rows}</tbody></table>`;
}

/** Stored borders are already validated by their NodeState parser. */
function encodeBorderCss(border: TableBorderStyle | null): string | null {
  return border === null
    ? null
    : `${formatFiniteNumber(border.width)}px solid ${border.color}`;
}

function encodeBorderAttributes(border: TableBorderStyle | null): string {
  if (border === null) return "";
  return `data-soeditor-table-border-color="${border.color}" data-soeditor-table-border-width="${formatFiniteNumber(border.width)}"`;
}

function formatFiniteNumber(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : String(Number(value.toFixed(6)));
}

function normalizeVerticalAlign(value: string | undefined): string | null {
  return value === "top" ||
    value === "middle" ||
    value === "bottom" ||
    value === "baseline"
    ? value
    : null;
}

function escapeHtmlText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
