import {
  blurEditorSurface,
  createEditor,
  focusEditorSurface,
  getEditorSurfaceSource,
  hasMountedEditorSurface,
  isEditorComposing,
  SurfaceBridgeExtension,
  SurfaceDisposedError,
  type EditorSurface,
  type EditorSurfaceSnapshot,
  type EditorSurfaceSource,
  type SurfaceFailureStage,
} from "@soeditor/core";
import {
  attachCanvasSurface,
  type CanvasGraphicsProvider,
  type CanvasImageLoader,
  type CanvasImageLoadRequest,
  type CanvasSurface,
  type CanvasSurfaceCapabilities,
  type ResolvedCanvasImage,
} from "@soeditor/surface-canvas";
import { attachDomSurface, type DomSurface } from "@soeditor/surface-dom";
import {
  createCanvasKitGraphicsProvider,
  type CanvasKitGraphicsProviderOptions,
  type FontAssetInput,
} from "@soeditor/canvaskit";

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <
    Value,
  >() => Value extends Right ? 1 : 2
    ? true
    : false;
type Assert<Condition extends true> = Condition;

declare const container: HTMLElement;
declare const root: HTMLElement;
declare const fontBytes: ArrayBuffer;
declare const imageSource: CanvasImageSource;

const editor = createEditor({ namespace: "public-api-contract" });
void SurfaceBridgeExtension;
const surfaceSource: EditorSurfaceSource = getEditorSurfaceSource(editor);
const surfaceSnapshot: EditorSurfaceSnapshot = surfaceSource.getSnapshot();
const mountedFlag: boolean = hasMountedEditorSurface(editor);
const composingFlag: boolean = isEditorComposing(editor);
const focusedFlag: boolean = focusEditorSurface(editor);
const blurredFlag: boolean = blurEditorSurface(editor);
void [surfaceSnapshot, mountedFlag, composingFlag, focusedFlag, blurredFlag];
type EditorDisposeResult = Assert<
  Equal<ReturnType<typeof editor.dispose>, void>
>;
editor.update(() => undefined, { discrete: true });

const font: FontAssetInput = {
  id: "public-api-contract-regular",
  family: "Public API Contract",
  bytes: fontBytes,
  style: {
    weight: 400,
    width: "normal",
    slant: "upright",
  },
};
const graphicsOptions: CanvasKitGraphicsProviderOptions = {
  fonts: [font],
  locateFile: (file) => `/assets/${file}`,
};
const graphicsProviderPromise: Promise<CanvasGraphicsProvider> =
  createCanvasKitGraphicsProvider(graphicsOptions);
void graphicsProviderPromise;

declare const graphicsProvider: CanvasGraphicsProvider;
const imageLoader: CanvasImageLoader = async (
  request: CanvasImageLoadRequest,
): Promise<ResolvedCanvasImage> => {
  void request.src;
  void request.signal.aborted;
  return {
    source: imageSource,
    naturalWidth: 1,
    naturalHeight: 1,
    release: () => undefined,
  };
};
const imageReleaseErrors: unknown[] = [];
const canvas = attachCanvasSurface(editor, {
  mode: "canvas",
  container,
  options: {
    graphicsProvider,
    textStyle: {
      fontFamilies: ["Public API Contract"],
      fontSize: 16,
      fontWeight: 400,
      color: { red: 0, green: 0, blue: 0, alpha: 1 },
      heightMultiplier: 1.5,
    },
    imageLoader,
    onImageReleaseError(error) {
      imageReleaseErrors.push(error);
    },
    maxActiveRasterBytes: 128 * 1024 * 1024,
  },
});
type CanvasAttachResult = Assert<Equal<typeof canvas, CanvasSurface>>;
canvas.setZoom(1.25);
canvas.refresh();
const capabilities: CanvasSurfaceCapabilities = canvas.getCapabilities();
const failureStage: SurfaceFailureStage = "paint";
const imePlatformValidation: "unverified" = capabilities.imePlatformValidation;
void failureStage;
void imePlatformValidation;
void imageReleaseErrors;
void canvas.getDiagnostics();

const dom = attachDomSurface(editor, { mode: "dom", root });
type DomAttachResult = Assert<Equal<typeof dom, DomSurface>>;
void dom.getDiagnostics();
dom.focus();
dom.blur();

const surface: EditorSurface = Math.random() > 0.5 ? canvas : dom;
surface.dispose();
void surface.ready;
void surface.closed;

const disposedError: Error = new SurfaceDisposedError();
void disposedError;
void (null as unknown as EditorDisposeResult);
void (null as unknown as CanvasAttachResult);
void (null as unknown as DomAttachResult);
