import { $createParagraphNode, $getRoot } from "lexical";

/** Keep the Lexical Root structurally valid after destructive table edits. */
export function ensureLegalRoot(): void {
  const root = $getRoot();
  if (root.isEmpty()) {
    const paragraph = $createParagraphNode();
    root.append(paragraph);
    paragraph.selectStart();
  }
}
