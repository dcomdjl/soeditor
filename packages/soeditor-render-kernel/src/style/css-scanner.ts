/**
 * Split a controlled CSS-like value without breaking functions, strings or
 * escaped delimiters. This is intentionally a scanner, not a stylesheet
 * parser or selector engine.
 */
export function splitCssTopLevel(
  input: string,
  delimiter: string,
): readonly string[] {
  if (delimiter.length !== 1) {
    throw new TypeError("CSS scanner delimiter must be one character");
  }
  const parts: string[] = [];
  let start = 0;
  scanCss(input, (index, depth) => {
    if (depth === 0 && input[index] === delimiter) {
      parts.push(input.slice(start, index));
      start = index + 1;
    }
  });
  parts.push(input.slice(start));
  return Object.freeze(parts);
}

export function splitCssTopLevelWhitespace(input: string): readonly string[] {
  const parts: string[] = [];
  let start = -1;
  scanCss(input, (index, depth) => {
    const whitespace = depth === 0 && /\s/u.test(input[index]!);
    if (whitespace && start >= 0) {
      parts.push(input.slice(start, index));
      start = -1;
    } else if (!whitespace && start < 0) {
      start = index;
    }
  });
  if (start >= 0) {
    parts.push(input.slice(start));
  }
  return Object.freeze(parts);
}

export function findCssTopLevel(input: string, token: string): number {
  if (token.length !== 1) {
    throw new TypeError("CSS scanner token must be one character");
  }
  let result = -1;
  scanCss(input, (index, depth) => {
    if (result < 0 && depth === 0 && input[index] === token) {
      result = index;
    }
  });
  return result;
}

function scanCss(
  input: string,
  visit: (index: number, depth: number) => void,
): void {
  const stack: string[] = [];
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\") {
      visit(index, stack.length);
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === "'" || character === '"') {
      visit(index, stack.length);
      quote = character;
      continue;
    }
    if (character === "(" || character === "[" || character === "{") {
      visit(index, stack.length);
      stack.push(character);
      continue;
    }
    if (character === ")" || character === "]" || character === "}") {
      const expected = character === ")" ? "(" : character === "]" ? "[" : "{";
      if (stack.pop() !== expected) {
        throw new SyntaxError("Unbalanced CSS-like value");
      }
      continue;
    }
    visit(index, stack.length);
  }
  if (escaped || quote !== null || stack.length > 0) {
    throw new SyntaxError("Unbalanced CSS-like value");
  }
}
