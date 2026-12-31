export interface VideoFormat {
  resolution: number;
  ext: string;
  codec: string;
  sizeBytes?: number | null;
  sizeText: string | null;
  isH264?: boolean;
}

export interface AudioFormat {
  bitrate: number;
  label: string;
  desc: string;
  sizeBytes?: number | null;
  sizeText: string | null;
}

export interface StreamEntry {
  progressiveUrl: string | null;
  progressiveSize: number | null;
  videoUrl: string | null;
  videoSize: number | null;
  videoIsH264?: boolean;
  userAgent: string;
  hlsUrl: string | null;
}

export interface VideoInspectResult {
  kind?: 'video';
  provider?: string;
  videoId?: string;
  cnvOrigin?: string | null;
  title: string;
  extractor: string;
  uploader?: string | null;
  duration?: string;
  thumbnail?: string;
  normalizedUrl?: string;
  resolutions?: number[];
  videoFormats: VideoFormat[];
  audioFormats?: AudioFormat[];
  streamsByRes?: Record<number, StreamEntry> | {};
  bestAudioUrl?: string | null;
  bestAudioSize?: number | null;
  bestAudioUa?: string;
  finalPageUrl?: string;
  cookieHeader?: string;
  childPages?: string[];
}

export type FileCategory =
  | 'software'
  | 'image'
  | 'video'
  | 'audio'
  | 'archive'
  | 'document'
  | 'file';

export interface FileMetadata {
  filename: string;
  ext: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number | null;
  sizeText: string | null;
  directUrl: string;
  canPreview: boolean;
  proxyEligible: boolean;
  isSoftware: boolean;
}

export interface FileInspectResult {
  kind: 'file';
  title: string;
  extractor: string;
  normalizedUrl: string;
  file: FileMetadata;
}

export interface PageAssetFile {
  filename: string;
  ext: string;
  category: FileCategory;
  sizeBytes: number | null;
  sizeText: string | null;
  directUrl: string;
  proxyEligible: boolean;
  isSoftware: boolean;
}

export interface PageAssetImage {
  filename: string;
  ext: string;
  directUrl: string;
}

export interface AssetsInspectResult {
  kind: 'assets';
  title: string;
  extractor: string;
  normalizedUrl: string;
  assets: {
    files: PageAssetFile[];
    images: PageAssetImage[];
  };
}

export type InspectResult =
  | VideoInspectResult
  | FileInspectResult
  | AssetsInspectResult;

export interface ArchiveSearchState {
  isSearching: boolean;
  isActive: boolean;
  activeCat: string;
  selectCategory: (cat: string) => void;
  search: (query: string, cat?: string | null, sort?: string | null) => void;
  reset: () => void;
}

export interface OpenFetchArchiveModule {
  CATEGORIES?: any;
  useArchiveSearch: () => ArchiveSearchState;
  ArchiveCategoryBar: any;
  ArchiveResultsView: any;
  [key: string]: any;
}

declare class ReactBaseComponent<P = any, S = any> {
  props: P;
  state: S;
  constructor(props: P);
  setState(state: Partial<S>): void;
  render(): any;
}

declare global {
  interface Window {
    React: {
      Component: typeof ReactBaseComponent;
      createElement: (...args: any[]) => any;
      useState: <T = any>(
        initialState?: T | (() => T)
      ) => [T, (value: T | ((prev: T) => T)) => void];
      useEffect: (effect: () => void | (() => void), deps?: any[]) => void;
      useRef: <T = any>(initialValue: T) => { current: T };
      useCallback: <T extends (...args: any[]) => any>(callback: T, deps: any[]) => T;
      useMemo: <T = any>(factory: () => T, deps: any[]) => T;
    };
    ReactDOM: {
      createRoot: (container: any) => { render: (node: any) => void };
    };
    htm: {
      bind: (
        h: (...args: any[]) => any
      ) => (strings: TemplateStringsArray, ...values: any[]) => any;
    };
    OpenFetchArchive?: OpenFetchArchiveModule;
  }
}