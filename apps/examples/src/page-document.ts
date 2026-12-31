import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  configExtension,
} from "lexical";
import { $createHeadingNode } from "@lexical/rich-text";
import { type CreateEditorOptions } from "@soeditor/core";
import { $createImageNode, ImageExtension } from "@soeditor/image";
import { ImageResizePluginExtension } from "@soeditor/image/plugins/resize";
import { OutlineExtension } from "@soeditor/outline";
import {
  $createPageFieldNode,
  $createPageSectionNode,
  $getPageFooter,
  $getPageHeader,
  PAGE_MARGIN_PRESETS,
  PagesExtension,
} from "@soeditor/pages";
import { RulerExtension } from "@soeditor/ruler";
import { text } from "./language.js";
import coast from "./coast.svg?no-inline";

export const pageExtensions: NonNullable<CreateEditorOptions["extensions"]> = [
  configExtension(PagesExtension, {
    pageGap: 22,
    surfaceEdgeGap: 20,
    showCropMarks: false,
    showSectionMarkers: false,
    ...(document.documentElement.lang === "en"
      ? {
          labels: {
            header: "Header",
            footer: "Footer",
            pageBreak: "Page break",
            closeRegion: "Close",
            emptyRegion: "(empty)",
            editHeaderHint: "Double-click to edit the header",
            editFooterHint: "Double-click to edit the footer",
            editBodyHint: "Double-click to edit the body",
            sectionNumber: (n: number) => `Section ${n}`,
            fields: { "page-number": "Page", "total-pages": "Pages" },
          },
        }
      : {}),
  }),
  RulerExtension,
  ImageExtension,
  ImageResizePluginExtension,
  OutlineExtension,
];

function paragraph(zh: string, en: string) {
  return $createParagraphNode().append($createTextNode(text(zh, en)));
}
function heading(zh: string, en: string, tag: "h1" | "h2" = "h2") {
  return $createHeadingNode(tag).append($createTextNode(text(zh, en)));
}
export function $createExampleSection(
  header = text("行旅笔记     /     海岸线", "FIELD NOTES     /     THE COAST"),
) {
  const node = $createPageSectionNode({
    format: {
      size: "A4",
      margins: PAGE_MARGIN_PRESETS.moderate,
      headerDistance: 32,
      footerDistance: 32,
    },
  });
  $getPageHeader(node)
    .clear()
    .append($createParagraphNode().append($createTextNode(header)));
  $getPageFooter(node)
    .clear()
    .append(
      $createParagraphNode()
        .setFormat("right")
        .append(
          $createPageFieldNode({ kind: "page-number", reservedDigits: 2 }),
          $createTextNode("  /  "),
          $createPageFieldNode({ kind: "total-pages", reservedDigits: 2 }),
        ),
    );
  return node.clear();
}

export function $insertPagedDocument() {
  const title = heading("沿着海岸，走到灯塔", "A walk to the lighthouse", "h1");
  const first = $createExampleSection().append(
    title,
    paragraph(
      "十月的第一个周末，我们从旧码头出发，沿着海湾向北。",
      "On the first weekend of October we left the old quay and followed the bay north.",
    ),
    $createParagraphNode()
      .setFormat("center")
      .append(
        $createImageNode({
          src: coast,
          alt: text(
            "海湾、白帆与灯塔",
            "A sailboat and a lighthouse in the bay",
          ),
          width: 100,
          widthUnit: "percent",
          height: (436 / 1440) * 100,
          fit: "cover",
          naturalWidth: 1440,
          naturalHeight: 436,
          preserveAspectRatio: true,
          borderRadius: 4,
        }),
      ),
    heading("清晨的渡口", "The morning ferry"),
    paragraph(
      "六点半，第一班渡船靠岸。等船的人把自行车排成一列，车筐里放着面包和一束还带着水珠的花。售票员把小小的蓝色船票递过来，在背面画了两条线。",
      "At half past six the first ferry docked. Bicycles lined the quay, baskets full of bread and fresh flowers. The clerk drew two lines on the back of our blue tickets.",
    ),
    paragraph(
      "“走下面那条，能听见海。”他说。",
      "“Take the lower trail,” he said. “You can hear the sea from there.”",
    ),
    heading("松林里的小路", "Through the pines"),
    paragraph(
      "石阶从岸边一直伸进松林。走到岔路口，海面从树枝之间露了出来，远处的灯塔只剩下白色的一小点。",
      "Stone steps led from the shore into a pine grove. At the fork we saw the water between the branches and a tiny white lighthouse in the distance.",
    ),
  );
  const next = $createExampleSection().append(
    heading("灯塔下的午后", "An afternoon at the light", "h1"),
    paragraph(
      "绕过最后一块岩石，塔顶的红色屋檐忽然出现在眼前。塔身比在对岸看起来高得多，门边挂着一本用棉线装订的访客簿。",
      "Beyond the last rock the red roof came into view. The tower was much taller than it looked from the other shore. A guest book stitched with cotton thread hung beside the door.",
    ),
    heading("一张手绘地图", "A hand-drawn map"),
    paragraph(
      "守塔人把潮汐和风向记在地图的空白处。我们借来一支铅笔，沿着走过的小路描了一遍，在松林旁边画上坐下吃午餐的长椅。",
      "The keeper recorded tides and wind directions in the margins of a map. We borrowed a pencil, traced our route and drew the bench where we stopped for lunch.",
    ),
    heading("回程", "The way home"),
    paragraph(
      "傍晚，渡船回到旧码头。我们回过头，看见第一束灯光掠过水面。蓝色船票夹在笔记本里，两条路线之间多了一枚小小的灯塔邮戳。",
      "At dusk the ferry returned to the old quay. We turned to see the first beam sweep across the water. The blue ticket lay in our notebook with a lighthouse stamp between the two routes.",
    ),
  );
  $getRoot().clear().append(first, next);
  title.selectStart();
}
