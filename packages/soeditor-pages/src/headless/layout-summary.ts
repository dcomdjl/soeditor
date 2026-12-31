import type { LexicalEditor } from "lexical";
import type { PageRegionLayout } from "../model/page-region-layout.js";
import type { PageTemplateId } from "../model/page-template.js";

import type {
  PagesComposeArtifact,
  PagesPaginationStats,
  PagesVisualPageStats,
} from "../composition/pages-compose-artifact.js";
import {
  maxPagesRegionContentHeights,
  type PagesSectionRegionMetrics,
} from "../model/page-region-metrics.js";

/** Lightweight read-only metadata for one accepted Canvas physical page. */
export interface PagesLayoutPageSummary {
  readonly id: string;
  readonly pageNumber: number;
  readonly logicalPageNumber: number;
  readonly formattedPageNumber: string;
  readonly sectionKey: string;
  readonly sectionIndex: number;
  readonly sectionPageNumber: number;
  readonly formattedSectionPageNumber: string;
  readonly isBlank: boolean;
  readonly templateId: PageTemplateId | null;
  /** Target scene vertical offset and height in unscaled logical CSS pixels. */
  readonly y: number;
  readonly height: number;
  /** Accepted body top/bottom boundaries on this page (for overlay anchoring). */
  readonly bodyTop: number;
  readonly bodyBottom: number;
}

/**
 * Pages-owned public projection of the latest accepted Canvas pagination.
 * It deliberately excludes Core's generic composition artifact and scene data.
 */
export interface PagesLayoutSummary {
  readonly pageCount: number;
  /** Ordered lightweight index of accepted physical pages. */
  readonly pages: readonly PagesLayoutPageSummary[];
  /**
   * Accepted, unzoomed section-wide region content heights keyed by
   * PageSectionNode. Each height is the maximum across every persisted page
   * template, so consumers can preserve all header/footer content while
   * editing PageFormat without reaching into Core composition artifacts.
   */
  readonly sectionRegionMetrics: readonly PagesSectionRegionMetrics[];
  readonly paginationStats: readonly PagesPaginationStats[];
  readonly visualPageStats: PagesVisualPageStats;
}

export type PagesLayoutSummaryListener = (
  summary: PagesLayoutSummary | null,
) => void;

interface ListenerRegistration {
  readonly listener: PagesLayoutSummaryListener;
  active: boolean;
}

interface PagesLayoutSummaryStore {
  current: PagesLayoutSummary | null;
  readonly listeners: Set<ListenerRegistration>;
  publisherAttached: boolean;
  finalized: boolean;
  revision: number;
  pending: boolean;
  pendingSummary: PagesLayoutSummary | null;
}

interface PagesLayoutSummaryLifecycle {
  onAcceptedArtifact(artifact: PagesComposeArtifact | null): void;
  dispose(): void;
}

const storesByEditor = new WeakMap<LexicalEditor, PagesLayoutSummaryStore>();

/** Returns the latest formally accepted Pages layout, or `null` without one. */
export function getPagesLayoutSummary(
  editor: LexicalEditor,
): PagesLayoutSummary | null {
  return storesByEditor.get(editor)?.current ?? null;
}

/**
 * Returns the latest accepted unzoomed header/footer content extents for one
 * PageSectionNode. Consumers that only need page-region geometry should use
 * this focused query instead of depending on the full diagnostic summary.
 */
export function getPagesSectionRegionMetrics(
  editor: LexicalEditor,
  sectionKey: string,
): PagesSectionRegionMetrics | null {
  return (
    getPagesLayoutSummary(editor)?.sectionRegionMetrics.find(
      (section) => section.sectionKey === sectionKey,
    ) ?? null
  );
}

/**
 * Observes future accepted Pages summary changes.
 */
export function registerPagesLayoutSummaryListener(
  editor: LexicalEditor,
  listener: PagesLayoutSummaryListener,
): () => void {
  if (typeof listener !== "function") {
    throw new TypeError("Pages layout summary listener must be a function");
  }
  const store = getOrCreateStore(editor);
  const registration: ListenerRegistration = {
    listener,
    active: true,
  };
  store.listeners.add(registration);
  return () => {
    if (!registration.active) {
      return;
    }
    registration.active = false;
    store.listeners.delete(registration);
  };
}

/** @internal Connects one Pages composer owner to its editor-scoped store. */
export function createPagesLayoutSummaryLifecycle(
  editor: LexicalEditor,
): PagesLayoutSummaryLifecycle {
  const store = getOrCreateStore(editor);
  if (store.publisherAttached) {
    throw new Error("Pages layout summary publisher is already attached");
  }
  store.publisherAttached = true;
  let active = true;
  return Object.freeze({
    onAcceptedArtifact(artifact: PagesComposeArtifact | null): void {
      if (!active) {
        return;
      }
      publishSummary(
        store,
        artifact === null ? null : snapshotLayoutSummary(artifact),
      );
    },
    dispose(): void {
      if (!active) {
        return;
      }
      active = false;
      store.publisherAttached = false;
      if (store.current !== null) {
        publishSummary(store, null);
      }
      store.finalized = true;
      if (storesByEditor.get(editor) === store) {
        storesByEditor.delete(editor);
      }
      if (!store.pending) {
        store.listeners.clear();
      }
    },
  });
}

function getOrCreateStore(editor: LexicalEditor): PagesLayoutSummaryStore {
  const existing = storesByEditor.get(editor);
  if (existing !== undefined) {
    return existing;
  }
  const store: PagesLayoutSummaryStore = {
    current: null,
    listeners: new Set(),
    publisherAttached: false,
    finalized: false,
    revision: 0,
    pending: false,
    pendingSummary: null,
  };
  storesByEditor.set(editor, store);
  return store;
}

function snapshotLayoutSummary(
  artifact: PagesComposeArtifact,
): PagesLayoutSummary {
  const pages: PagesLayoutPageSummary[] = artifact.pages.map((page) => {
    const sectionArtifact = artifact.sectionArtifacts.get(page.sectionKey);
    const regionLayout =
      page.templateId === null
        ? undefined
        : sectionArtifact?.regionLayouts.get(page.templateId);
    return Object.freeze({
      id: page.id,
      pageNumber: page.pageNumber,
      logicalPageNumber: page.logicalPageNumber,
      formattedPageNumber: page.formattedPageNumber,
      sectionKey: page.sectionKey,
      sectionIndex: page.sectionIndex,
      sectionPageNumber: page.sectionPageNumber,
      formattedSectionPageNumber: page.formattedSectionPageNumber,
      isBlank: page.isBlank,
      templateId: page.templateId,
      y: page.target.rect.y,
      height: page.target.rect.height,
      bodyTop: regionLayout?.bodyTop ?? 0,
      bodyBottom: regionLayout?.bodyBottom ?? page.target.rect.height,
    });
  });

  return Object.freeze({
    pageCount: artifact.pages.length,
    pages: Object.freeze(pages),
    sectionRegionMetrics: Object.freeze(
      [...artifact.sectionArtifacts].map(([sectionKey, section]) => {
        const contentHeights = maxPagesRegionContentHeights(
          section.templateFlows.values(),
        );
        if (contentHeights === null) {
          throw new Error(
            `Accepted Pages section ${sectionKey} is missing valid template region metrics`,
          );
        }
        return Object.freeze({
          sectionKey,
          ...contentHeights,
          ...regionBoundaries(section.regionLayouts.get("default")),
        });
      }),
    ),
    paginationStats: Object.freeze(
      artifact.paginationStats.map((stats) => Object.freeze({ ...stats })),
    ),
    visualPageStats: Object.freeze({ ...artifact.visualPageStats }),
  });
}

function publishSummary(
  store: PagesLayoutSummaryStore,
  summary: PagesLayoutSummary | null,
): void {
  if (summary === null && store.current === null) {
    return;
  }
  store.current = summary;
  store.revision += 1;
  store.pendingSummary = summary;
  if (store.pending) {
    return;
  }
  store.pending = true;
  queueMicrotask(() => flushPendingSummary(store));
}

function flushPendingSummary(store: PagesLayoutSummaryStore): void {
  if (!store.pending) {
    return;
  }
  store.pending = false;
  const revision = store.revision;
  const summary = store.pendingSummary;
  for (const registration of [...store.listeners]) {
    if (store.revision !== revision) {
      break;
    }
    if (!registration.active) {
      continue;
    }
    try {
      registration.listener(summary);
    } catch {
      // Public observer failures are isolated from the accepted Canvas frame
      // and from other summary subscribers by contract.
    }
  }
  if (store.finalized && !store.pending) {
    store.listeners.clear();
  }
}

/** Body boundaries of the default template, which paints most pages. */
function regionBoundaries(
  layout: PageRegionLayout | undefined,
): Partial<Pick<PageRegionLayout, "bodyTop" | "bodyBottom">> {
  return layout === undefined
    ? {}
    : { bodyTop: layout.bodyTop, bodyBottom: layout.bodyBottom };
}
