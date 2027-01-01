(function () {
  const { useState, useEffect, useRef, useCallback } = window.React;
  const html = window.htm.bind(window.React.createElement);

  const RENDER_BACKEND_URL = 'https://video-downloader-dk9k.onrender.com';
  const IS_LOCAL_HOST =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const IS_RENDER_HOST = window.location.hostname.endsWith('.onrender.com');
  const API_BASE = IS_LOCAL_HOST || IS_RENDER_HOST ? '' : RENDER_BACKEND_URL;

  const QUICK_ARCHIVE_SAMPLES = ['Apollo 11', 'Sherlock Holmes', 'Mozart'];

  class AppErrorBoundary extends window.React.Component {
    constructor(props) {
      super(props);
      this.state = { hasError: false };
    }

    static getDerivedStateFromError() {
      return { hasError: true };
    }

    render() {
      if (this.state.hasError) {
        return html`
          <div style=${{
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            textAlign: 'center',
            background: '#ffffff'
          }}>
            <h1 style=${{ fontSize: '1.35rem', fontWeight: 700, color: '#202124', marginBottom: '8px' }}>
              Something went wrong
            </h1>
            <p style=${{ color: '#5f6368', fontSize: '0.92rem', marginBottom: '18px' }}>
              OpenFetch ran into an unexpected interface error.
            </p>
            <button
              type="button"
              onClick=${() => window.location.reload()}
              style=${{
                background: '#1a73e8',
                color: '#ffffff',
                border: 'none',
                borderRadius: '9999px',
                padding: '10px 22px',
                fontSize: '0.88rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Reload
            </button>
          </div>
        `;
      }
      return this.props.children;
    }
  }

  const SearchGlyph = () => html`
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7.5"></circle>
      <line x1="20.5" y1="20.5" x2="16.4" y2="16.4"></line>
    </svg>
  `;

  const ClipboardGlyph = () => html`
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path>
      <rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect>
    </svg>
  `;

  const LinkGlyph = () => html`
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
    </svg>
  `;

  const LibraryGlyph = () => html`
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
    </svg>
  `;

  const DownloadGlyph = () => html`
    <svg className="dl-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
      <polyline points="7 10 12 15 17 10"></polyline>
      <line x1="12" y1="15" x2="12" y2="3"></line>
    </svg>
  `;

  const ExternalGlyph = () => html`
    <svg className="dl-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
      <polyline points="15 3 21 3 21 9"></polyline>
      <line x1="10" y1="14" x2="21" y2="3"></line>
    </svg>
  `;

  const RefreshGlyph = () => html`
    <svg className="refresh-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="23 4 23 10 17 10"></polyline>
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
    </svg>
  `;

  const GitHubGlyph = () => html`
    <svg className="repo-credit-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"></path>
    </svg>
  `;

  const FILE_EXT_TLDS = new Set([
    'js', 'ts', 'py', 'rb', 'go', 'rs', 'cpp', 'cs', 'java', 'php', 'html', 'css', 'json', 'xml',
    'pdf', 'epub', 'mobi', 'txt', 'doc', 'docx', 'csv', 'md',
    'mp3', 'mp4', 'mkv', 'avi', 'mov', 'webm', 'wav', 'flac', 'ogg', 'm4a',
    'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'psd',
    'zip', 'rar', '7z', 'tar', 'gz', 'iso', 'exe', 'dmg', 'apk', 'msi', 'deb'
  ]);

  function normalizeClientUrl(rawInput) {
    if (!rawInput) return '';
    const trimmed = String(rawInput).trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('//')) return `https:${trimmed}`;
    if (!/^https?:\/\//i.test(trimmed)) return `https://${trimmed}`;
    return trimmed;
  }

  function isLikelyUrl(rawInput) {
    if (!rawInput) return false;
    const trimmed = String(rawInput).trim();
    if (trimmed.length < 4 || /\s/.test(trimmed)) return false;
    if (/^(https?:\/\/|\/\/|www\.)/i.test(trimmed)) return true;

    try {
      const parsed = new URL(`https://${trimmed}`);
      const parts = parsed.hostname.toLowerCase().split('.').filter(Boolean);
      if (parts.length < 2) return false;
      const tld = parts[parts.length - 1];
      if (!/^[a-z]{2,24}$/.test(tld)) return false;
      if (FILE_EXT_TLDS.has(tld) && parsed.pathname === '/') return false;
      return parsed.pathname.length > 1;
    } catch {
      return false;
    }
  }

  function buildFileProxyDownloadHref(url, filename) {
    const params = new URLSearchParams({ url });
    if (filename) params.set('filename', filename);
    return `${API_BASE}/api/file-download?${params.toString()}`;
  }

  /**
   * @param {number} ms
   * @param {AbortSignal} [signal]
   * @returns {Promise<void>}
   */
  function waitWithSignal(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        return;
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve(undefined);
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function postJsonWithRetry(endpoint, payload, signal) {
    const retryDelays = [1200, 2500];
    let lastError = null;

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal
        });

        if ([502, 503, 504].includes(res.status) && attempt < retryDelays.length) {
          await waitWithSignal(retryDelays[attempt], signal);
          continue;
        }

        return res;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        lastError = err;
        if (attempt < retryDelays.length) {
          await waitWithSignal(retryDelays[attempt], signal);
        }
      }
    }

    throw lastError;
  }

  /**
   * @param {any} data
   * @returns {data is import('../../types/openfetch').InspectResult}
   */
  function hasInspectableResult(data) {
    if (!data || data.error) return false;
    if (data.kind === 'file' && data.file?.directUrl) return true;
    if (
      data.kind === 'assets' &&
      ((Array.isArray(data.assets?.files) && data.assets.files.length > 0) ||
        (Array.isArray(data.assets?.images) && data.assets.images.length > 0))
    ) {
      return true;
    }
    return (
      (Array.isArray(data.videoFormats) && data.videoFormats.length > 0) ||
      (Array.isArray(data.resolutions) && data.resolutions.length > 0)
    );
  }

  function useMediaInspector() {
    const [urlInput, setUrlInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [apologyText, setApologyText] = useState('');
    const [canRetry, setCanRetry] = useState(false);
    const [mediaData, setMediaData] = useState(
      /** @type {import('../../types/openfetch').InspectResult | null} */ (null)
    );
    const [inspectedUrl, setInspectedUrl] = useState('');

    const abortControllerRef = useRef(/** @type {AbortController | null} */ (null));

    useEffect(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('apology')) {
        setApologyText(
          'OpenFetch is unable to extract a downloadable file or stream from that link right now. Please try another public URL.'
        );
        setCanRetry(false);
        window.history.replaceState({}, '', '/');
      }

      return () => {
        abortControllerRef.current?.abort();
      };
    }, []);

    const inspectUrl = useCallback(async (rawUrl, forceRefresh = false) => {
      const normalized = normalizeClientUrl(rawUrl);
      if (!normalized) return false;

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsLoading(true);
      setApologyText('');
      setCanRetry(false);
      setMediaData(null);

      try {
        const res = await postJsonWithRetry(
          `${API_BASE}/api/info`,
          { url: normalized, forceRefresh },
          controller.signal
        );

        const data = await res.json().catch(() => null);
        if (abortControllerRef.current !== controller) return false;

        if (!res.ok || !hasInspectableResult(data)) {
          setApologyText(
            data?.error ||
              'OpenFetch could not find any downloadable videos, files, or images on this link. Verify that the URL is publicly accessible.'
          );
          setCanRetry(res.status !== 403 && res.status !== 429);
          return false;
        }

        setInspectedUrl(data.normalizedUrl || normalized);
        setMediaData(data);
        return true;
      } catch (err) {
        if (err.name === 'AbortError' || abortControllerRef.current !== controller) return false;

        let serverOnline = false;
        try {
          const ping = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(2500) });
          serverOnline = ping.ok;
        } catch {}

        if (abortControllerRef.current !== controller) return false;

        if (!serverOnline) {
          setApologyText(
            'Cannot reach the OpenFetch server right now. Please try again in a moment.'
          );
        } else {
          setApologyText(
            'The connection to this source was interrupted before inspection completed. Click Retry to try again.'
          );
        }
        setCanRetry(true);
        return false;
      } finally {
        if (abortControllerRef.current === controller) {
          setIsLoading(false);
        }
      }
    }, []);

    const clearInspectorState = useCallback(() => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setMediaData(null);
      setInspectedUrl('');
      setApologyText('');
      setCanRetry(false);
      setIsLoading(false);
    }, []);

    const resetInspector = useCallback(() => {
      clearInspectorState();
      setUrlInput('');
    }, [clearInspectorState]);

    return {
      urlInput,
      setUrlInput,
      isLoading,
      apologyText,
      canRetry,
      mediaData,
      inspectedUrl,
      inspectUrl,
      clearInspectorState,
      resetInspector
    };
  }

  function HomeAboutSection({ shifted, onFocusInput, onQuickSearch }) {
    return html`
      <section
        id="home-about"
        className=${`home-about ${shifted ? 'shifted' : ''}`}
        aria-label="About OpenFetch"
      >
        <div className="home-modes-grid">
          <div
            className="home-mode-card mode-link"
            role="button"
            tabIndex="0"
            onClick=${onFocusInput}
            onKeyDown=${e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onFocusInput();
              }
            }}
          >
            <div className="mode-card-head">
              <span className="mode-icon tone-blue">
                <${LinkGlyph} />
              </span>
              <h2 className="mode-title">Paste any link</h2>
            </div>
            <p className="mode-desc">
              Save videos, audio, photos, PDFs, or files from 170+ sites and direct URLs.
            </p>
            <div className="mode-tags" aria-label="Supported formats">
              <span className="mode-tag">MP4</span>
              <span className="mode-tag">MP3</span>
              <span className="mode-tag">Images</span>
              <span className="mode-tag">PDF & ZIP</span>
            </div>
          </div>

          <div className="home-mode-card mode-archive">
            <div className="mode-card-head">
              <span className="mode-icon tone-green">
                <${LibraryGlyph} />
              </span>
              <h2 className="mode-title">Search free libraries</h2>
            </div>
            <p className="mode-desc">
              Browse public books, research papers, movies, music, and open software.
            </p>
            <div className="mode-samples" aria-label="Sample searches">
              <span className="mode-samples-label">Try</span>
              ${QUICK_ARCHIVE_SAMPLES.map(
                term => html`
                  <button
                    key=${term}
                    type="button"
                    className="mode-sample-chip"
                    onClick=${() => onQuickSearch(term)}
                  >
                    ${term}
                  </button>
                `
              )}
            </div>
          </div>
        </div>

        <div className="home-trust-line">
          <span>No sign-up</span>
          <span className="trust-sep" aria-hidden="true"></span>
          <span>No extensions</span>
          <span className="trust-sep" aria-hidden="true"></span>
          <span>Runs in your browser</span>
        </div>

        <p className="home-legal-note">
          OpenFetch is provided as-is for personal, educational, public-domain, and authorized media
          only. It does not bypass DRM, collect personal data, or store media files on its servers.
        </p>
      </section>
    `;
  }

  function InspectorSkeleton() {
    return html`
      <div className="skeleton-card" aria-hidden="true">
        <div className="skeleton-top">
          <div className="skeleton-box skeleton-thumb"></div>
          <div className="skeleton-lines">
            <div className="skeleton-box" style=${{ height: '22px', width: '78%' }}></div>
            <div className="skeleton-box" style=${{ height: '16px', width: '48%' }}></div>
            <div className="skeleton-box" style=${{ height: '42px', width: '100%', marginTop: '6px' }}></div>
          </div>
        </div>
        <div className="skeleton-rows">
          <div className="skeleton-box" style=${{ height: '54px', width: '100%' }}></div>
          <div className="skeleton-box" style=${{ height: '54px', width: '100%' }}></div>
          <div className="skeleton-box" style=${{ height: '54px', width: '100%' }}></div>
        </div>
      </div>
    `;
  }

  /**
   * @param {{ mediaData: import('../../types/openfetch').FileInspectResult, onRefreshInspect: () => void }} props
   */
  function FileCard({ mediaData, onRefreshInspect }) {
    const file = mediaData?.file;
    const [imgFailed, setImgFailed] = useState(false);

    useEffect(() => {
      setImgFailed(false);
    }, [mediaData]);

    if (!file) return null;

    const previewSrc = file.canPreview
      ? `${API_BASE}/api/proxy-image?url=${encodeURIComponent(file.directUrl)}`
      : '';
    const extLabel = String(file.ext || 'FILE').toUpperCase();
    const proxyHref = buildFileProxyDownloadHref(file.directUrl, file.filename);
    const primaryHref = file.proxyEligible ? proxyHref : file.directUrl;

    return html`
      <div className="inspector-card file-card">
        <div className="inspector-top file-card-top">
          <div className="media-artwork file-artwork">
            ${previewSrc && !imgFailed
              ? html`
                  <img
                    src=${previewSrc}
                    alt=${file.filename}
                    onError=${() => setImgFailed(true)}
                  />
                `
              : html`
                  <div className="file-type-tile">
                    <span className=${`file-ext-badge cat-${file.category || 'file'}`}>${extLabel}</span>
                    <span className="file-cat-label">${file.category || 'file'}</span>
                  </div>
                `}
            ${file.sizeText && html`<span className="media-duration-pill">${file.sizeText}</span>`}
          </div>

          <div className="media-summary-col">
            <h3 className="media-heading">${file.filename}</h3>

            <div className="media-badge-row">
              ${mediaData.extractor && html`<span className="meta-pill">${mediaData.extractor}</span>`}
              <span className="meta-pill">${extLabel}</span>
              ${file.sizeText && html`<span className="meta-pill">${file.sizeText}</span>`}
              ${file.mimeType && html`<span className="meta-pill">${file.mimeType}</span>`}
            </div>

            <div className="primary-action-bar file-action-bar">
              ${file.proxyEligible
                ? html`
                    <a href=${primaryHref} className="btn-download-main" download>
                      <${DownloadGlyph} />
                      <span>Download ${extLabel}</span>
                    </a>
                    <a
                      href=${file.directUrl}
                      className="table-dl-btn audio-dl-btn file-secondary-btn"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <${ExternalGlyph} />
                      <span>Open Source</span>
                    </a>
                  `
                : html`
                    <a
                      href=${file.directUrl}
                      className="btn-download-main"
                      target="_blank"
                      rel="noopener noreferrer"
                      download=${file.filename}
                    >
                      <${DownloadGlyph} />
                      <span>Download from Source</span>
                    </a>
                  `}

              <button
                type="button"
                className="refresh-streams-btn"
                onClick=${onRefreshInspect}
                title="Re-check file link"
                aria-label="Refresh file info"
              >
                <${RefreshGlyph} />
                <span>Refresh</span>
              </button>
            </div>

            ${!file.proxyEligible && html`
              <p className="file-direct-note">
                Large files and software installers download directly from the original host.
              </p>
            `}
          </div>
        </div>
      </div>
    `;
  }

  /**
   * @param {{ mediaData: import('../../types/openfetch').AssetsInspectResult, onRefreshInspect: () => void }} props
   */
  function PageAssetsCard({ mediaData, onRefreshInspect }) {
    const files = Array.isArray(mediaData?.assets?.files) ? mediaData.assets.files : [];
    const images = Array.isArray(mediaData?.assets?.images) ? mediaData.assets.images : [];
    const [tab, setTab] = useState('all');

    useEffect(() => {
      if (files.length > 0 && images.length === 0) setTab('files');
      else if (images.length > 0 && files.length === 0) setTab('images');
      else setTab('all');
    }, [mediaData]);

    if (files.length === 0 && images.length === 0) return null;

    const showFiles = (tab === 'all' || tab === 'files') && files.length > 0;
    const showImages = (tab === 'all' || tab === 'images') && images.length > 0;

    return html`
      <div className="inspector-card assets-card">
        <div className="assets-header">
          <div className="assets-title-wrap">
            <h3 className="media-heading">${mediaData.title || 'Detected Page Assets'}</h3>
            <div className="media-badge-row">
              ${mediaData.extractor && html`<span className="meta-pill">${mediaData.extractor}</span>`}
              <span className="meta-pill">${files.length + images.length} items found</span>
            </div>
          </div>

          <button
            type="button"
            className="refresh-streams-btn"
            onClick=${onRefreshInspect}
            title="Re-scan page"
            aria-label="Re-scan page"
          >
            <${RefreshGlyph} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="format-tabs-bar">
          <div className="format-tabs-group">
            ${files.length > 0 && images.length > 0 && html`
              <button
                type="button"
                className=${`format-tab-btn ${tab === 'all' ? 'active' : ''}`}
                onClick=${() => setTab('all')}
              >
                All (${files.length + images.length})
              </button>
            `}
            ${files.length > 0 && html`
              <button
                type="button"
                className=${`format-tab-btn ${tab === 'files' ? 'active' : ''}`}
                onClick=${() => setTab('files')}
              >
                Files (${files.length})
              </button>
            `}
            ${images.length > 0 && html`
              <button
                type="button"
                className=${`format-tab-btn ${tab === 'images' ? 'active' : ''}`}
                onClick=${() => setTab('images')}
              >
                Images (${images.length})
              </button>
            `}
          </div>
        </div>

        ${showFiles && html`
          <div className="stream-bento-list" style=${{ marginTop: '12px' }}>
            ${files.map((item, idx) => {
              const extLabel = String(item.ext || 'FILE').toUpperCase();
              const href = item.proxyEligible
                ? buildFileProxyDownloadHref(item.directUrl, item.filename)
                : item.directUrl;
              return html`
                <div key=${`asset-file-${idx}`} className="stream-bento-row">
                  <div className="stream-row-info">
                    <div className="stream-row-top">
                      <span className="stream-format-name asset-filename">${item.filename}</span>
                      <span className="res-tag audio-tag">${extLabel}</span>
                      ${item.sizeText && html`<span className="size-pill">${item.sizeText}</span>`}
                    </div>
                  </div>

                  <a
                    href=${href}
                    className="table-dl-btn"
                    target=${item.proxyEligible ? undefined : '_blank'}
                    rel=${item.proxyEligible ? undefined : 'noopener noreferrer'}
                    download=${item.filename}
                  >
                    <${DownloadGlyph} />
                    <span className="dl-label-desktop">Download</span>
                    <span className="dl-label-mobile">${extLabel}</span>
                  </a>
                </div>
              `;
            })}
          </div>
        `}

        ${showImages && html`
          <div className="assets-image-grid">
            ${images.map((img, idx) => {
              const thumbSrc = `${API_BASE}/api/proxy-image?url=${encodeURIComponent(img.directUrl)}`;
              const saveHref = buildFileProxyDownloadHref(img.directUrl, img.filename);
              return html`
                <div key=${`asset-img-${idx}`} className="asset-image-tile">
                  <div className="asset-image-frame">
                    <img
                      src=${thumbSrc}
                      alt=${img.filename}
                      loading="lazy"
                      onError=${e => {
                        const tile = e.currentTarget.closest('.asset-image-tile');
                        if (tile) tile.style.display = 'none';
                      }}
                    />
                  </div>
                  <div className="asset-image-foot">
                    <span className="asset-image-name" title=${img.filename}>${img.filename}</span>
                    <a href=${saveHref} className="asset-image-dl" download>
                      <${DownloadGlyph} />
                      <span>Save</span>
                    </a>
                  </div>
                </div>
              `;
            })}
          </div>
        `}
      </div>
    `;
  }

  function buildDirectDownloadHref({ url, title, type = 'mp4', resolution = 720, bitrate = 192 }) {
    const params = new URLSearchParams({
      url,
      title: title || 'Video',
      type,
      resolution: String(resolution),
      bitrate: String(bitrate)
    });
    return `${API_BASE}/api/download?${params.toString()}`;
  }

  /**
   * @param {{ mediaData: import('../../types/openfetch').VideoInspectResult, sourceUrl: string, onRefreshInspect: () => void }} props
   */
  function InspectorCard({ mediaData, sourceUrl, onRefreshInspect }) {
    const videoFormats = Array.isArray(mediaData?.videoFormats)
      ? mediaData.videoFormats
      : (mediaData?.resolutions || []).map(r => ({
          resolution: r,
          ext: 'mp4',
          codec: 'Video (H.264 + AAC)',
          sizeText: null
        }));

    const audioFormats = Array.isArray(mediaData?.audioFormats) ? mediaData.audioFormats : [];

    const defaultPreset = videoFormats.length > 0
      ? `mp4:${videoFormats[0].resolution}`
      : audioFormats.length > 0
      ? `mp3:${audioFormats[0].bitrate}`
      : '';

    const [selectedPreset, setSelectedPreset] = useState(defaultPreset);
    const [formatTab, setFormatTab] = useState('all');
    const [thumbFailed, setThumbFailed] = useState(false);

    useEffect(() => {
      const firstVideo = mediaData?.videoFormats?.[0]?.resolution || mediaData?.resolutions?.[0];
      const firstAudio = mediaData?.audioFormats?.[0]?.bitrate;
      if (firstVideo) setSelectedPreset(`mp4:${firstVideo}`);
      else if (firstAudio) setSelectedPreset(`mp3:${firstAudio}`);
      setFormatTab('all');
      setThumbFailed(false);
    }, [mediaData]);

    if (!mediaData || (videoFormats.length === 0 && audioFormats.length === 0)) return null;

    const [selType, selVal] = selectedPreset.split(':');
    const primaryParams =
      selType === 'mp3'
        ? { url: sourceUrl, title: mediaData.title, type: 'mp3', bitrate: Number(selVal) || 192 }
        : { url: sourceUrl, title: mediaData.title, type: 'mp4', resolution: Number(selVal) || 720 };

    const proxiedThumb = mediaData.thumbnail
      ? `${API_BASE}/api/proxy-image?url=${encodeURIComponent(mediaData.thumbnail)}`
      : '';

    const showVideoSection = formatTab === 'all' || formatTab === 'video';
    const showAudioSection = (formatTab === 'all' || formatTab === 'audio') && audioFormats.length > 0;

    return html`
      <div className="inspector-card">
        <div className="inspector-top">
          <div className="media-artwork">
            ${proxiedThumb && !thumbFailed
              ? html`
                  <img
                    src=${proxiedThumb}
                    alt=${mediaData.title}
                    onError=${() => setThumbFailed(true)}
                  />
                `
              : html`
                  <div className="thumb-fallback">
                    <span>${mediaData.extractor || 'HD STREAM'}</span>
                  </div>
                `}
            <span className="media-duration-pill">${mediaData.duration || 'HD Video'}</span>
          </div>

          <div className="media-summary-col">
            <h3 className="media-heading">${mediaData.title || 'Video Stream'}</h3>

            ${(mediaData.extractor || mediaData.uploader) && html`
              <div className="media-badge-row">
                ${mediaData.extractor && html`<span className="meta-pill">${mediaData.extractor}</span>`}
                ${mediaData.uploader && html`<span className="meta-pill">${mediaData.uploader}</span>`}
              </div>
            `}

            <div className="primary-action-bar">
              <select
                className="stream-select"
                value=${selectedPreset}
                onChange=${e => setSelectedPreset(e.target.value)}
                aria-label="Select stream quality"
              >
                ${videoFormats.map(
                  vf => html`
                    <option key=${`mp4:${vf.resolution}`} value=${`mp4:${vf.resolution}`}>
                      MP4 ${vf.resolution}p ${vf.sizeText ? `(${vf.sizeText})` : '(H.264)'}
                    </option>
                  `
                )}
                ${audioFormats.map(
                  af => html`
                    <option key=${`mp3:${af.bitrate}`} value=${`mp3:${af.bitrate}`}>
                      MP3 ${af.label} ${af.sizeText ? `(${af.sizeText})` : '(Audio)'}
                    </option>
                  `
                )}
              </select>

              <a
                href=${buildDirectDownloadHref(primaryParams)}
                className="btn-download-main"
                download
              >
                <${DownloadGlyph} />
                <span>Download Now</span>
              </a>
            </div>
          </div>
        </div>

        <div className="format-tabs-bar">
          <div className="format-tabs-group">
            <button
              type="button"
              className=${`format-tab-btn ${formatTab === 'all' ? 'active' : ''}`}
              onClick=${() => setFormatTab('all')}
            >
              All (${videoFormats.length + audioFormats.length})
            </button>
            <button
              type="button"
              className=${`format-tab-btn ${formatTab === 'video' ? 'active' : ''}`}
              onClick=${() => setFormatTab('video')}
            >
              MP4 (${videoFormats.length})
            </button>
            <button
              type="button"
              className=${`format-tab-btn ${formatTab === 'audio' ? 'active' : ''}`}
              onClick=${() => setFormatTab('audio')}
            >
              MP3 (${audioFormats.length})
            </button>
          </div>

          <button
            type="button"
            className="refresh-streams-btn"
            onClick=${onRefreshInspect}
            title="Re-fetch fresh stream links"
            aria-label="Refresh stream links"
          >
            <${RefreshGlyph} />
            <span>Refresh</span>
          </button>
        </div>

        ${showVideoSection && html`
          <div className="stream-bento-list" style=${{ marginTop: '12px' }}>
            ${videoFormats.map(vf => {
              const res = vf.resolution;
              const isUhd = res >= 1440;
              const badge =
                res >= 2160
                  ? '4K'
                  : res >= 1440
                  ? '2K QHD'
                  : res >= 1080
                  ? 'Full HD'
                  : res >= 720
                  ? 'HD'
                  : 'SD';
              const rowParams = { url: sourceUrl, title: mediaData.title, type: 'mp4', resolution: res };
              const rowKey = `mp4-${res}`;
              return html`
                <div key=${rowKey} className="stream-bento-row">
                  <div className="stream-row-info">
                    <div className="stream-row-top">
                      <span className="stream-format-name">MP4 ${res}p</span>
                      <span className=${`res-tag ${isUhd ? 'uhd' : ''}`}>${badge}</span>
                      ${vf.sizeText && html`<span className="size-pill">${vf.sizeText}</span>`}
                    </div>
                    <span className="stream-spec-meta">${vf.codec || 'Video (H.264 + AAC)'}</span>
                  </div>

                  <a
                    href=${buildDirectDownloadHref(rowParams)}
                    className="table-dl-btn"
                    download
                    aria-label=${`Download ${res}p MP4`}
                  >
                    <${DownloadGlyph} />
                    <span className="dl-label-desktop">Download ${res}p MP4</span>
                    <span className="dl-label-mobile">MP4</span>
                  </a>
                </div>
              `;
            })}
          </div>
        `}

        ${showAudioSection && html`
          <div className="stream-bento-list" style=${{ marginTop: showVideoSection ? '8px' : '12px' }}>
            ${audioFormats.map(item => {
              const rowParams = { url: sourceUrl, title: mediaData.title, type: 'mp3', bitrate: item.bitrate };
              const rowKey = `mp3-${item.bitrate}`;
              return html`
                <div key=${rowKey} className="stream-bento-row">
                  <div className="stream-row-info">
                    <div className="stream-row-top">
                      <span className="stream-format-name">MP3 ${item.label}</span>
                      <span className="res-tag audio-tag">AUDIO</span>
                      ${item.sizeText && html`<span className="size-pill">${item.sizeText}</span>`}
                    </div>
                    <span className="stream-spec-meta">${item.desc} / All Media Players</span>
                  </div>

                  <a
                    href=${buildDirectDownloadHref(rowParams)}
                    className="table-dl-btn audio-dl-btn"
                    download
                    aria-label=${`Download MP3 ${item.label}`}
                  >
                    <${DownloadGlyph} />
                    <span className="dl-label-desktop">Download MP3</span>
                    <span className="dl-label-mobile">MP3</span>
                  </a>
                </div>
              `;
            })}
          </div>
        `}
      </div>
    `;
  }

  function App() {
    const archiveMod = window.OpenFetchArchive || null;
    const archive = archiveMod ? archiveMod.useArchiveSearch() : null;

    const {
      urlInput,
      setUrlInput,
      isLoading,
      apologyText,
      canRetry,
      mediaData,
      inspectedUrl,
      inspectUrl,
      clearInspectorState,
      resetInspector
    } = useMediaInspector();

    const inputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
    const lastPasteRef = useRef({ text: '', time: 0 });
    const anyBusy = isLoading || Boolean(archive?.isSearching);
    const hasDynamicContent = Boolean(
      apologyText || isLoading || mediaData || archive?.isActive || archive?.isSearching
    );
    const isHomeCentered = !hasDynamicContent;
    const inputIsUrl = Boolean(urlInput.trim() && isLikelyUrl(urlInput));

    useEffect(() => {
      if (!API_BASE) return;
      fetch(`${API_BASE}/api/health`, { mode: 'cors' }).catch(() => {});
    }, []);

    useEffect(() => {
      if (window.location.pathname !== '/' || window.location.hash) {
        window.history.replaceState(null, '', `/${window.location.search}`);
      }
    }, []);

    const dismissKeyboard = useCallback(() => {
      inputRef.current?.blur();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }, []);

    const executeQuery = useCallback((rawText, forceRefresh = false) => {
      const cleaned = (rawText || '').trim();
      if (!cleaned) return;

      dismissKeyboard();

      if (isLikelyUrl(cleaned)) {
        archive?.reset();
        inspectUrl(cleaned, forceRefresh);
      } else if (archive) {
        clearInspectorState();
        archive.search(cleaned);
      } else {
        inspectUrl(cleaned, forceRefresh);
      }
    }, [archive, inspectUrl, clearInspectorState, dismissKeyboard]);

    const resetAll = useCallback(() => {
      resetInspector();
      archive?.reset();
    }, [resetInspector, archive]);

    const resetHome = useCallback(() => {
      resetAll();
      if (window.location.pathname !== '/' || window.location.search || window.location.hash) {
        window.history.pushState(null, '', '/');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, [resetAll]);

    const handleClipboardButtonClick = useCallback(async () => {
      try {
        if (!navigator.clipboard?.readText) {
          inputRef.current?.focus();
          return;
        }
        const text = (await navigator.clipboard.readText()).trim();
        if (!text) {
          inputRef.current?.focus();
          return;
        }
        setUrlInput(text);
        if (isLikelyUrl(text)) {
          lastPasteRef.current = { text, time: Date.now() };
          executeQuery(text);
        } else {
          inputRef.current?.focus();
        }
      } catch {
        inputRef.current?.focus();
      }
    }, [executeQuery, setUrlInput]);

    const handleQuickSearch = useCallback(
      term => {
        setUrlInput(term);
        executeQuery(term);
      },
      [executeQuery, setUrlInput]
    );

    const handleFocusInput = useCallback(() => {
      inputRef.current?.focus();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, []);

    useEffect(() => {
      if (!archive) return;
      const params = new URLSearchParams(window.location.search);
      const q = params.get('q');
      const cat = params.get('cat');
      const sort = params.get('sort');
      if (q && !isLikelyUrl(q)) {
        setUrlInput(q);
        archive.search(q, cat, sort);
      }
    }, []);

    useEffect(() => {
      const onKeyDown = e => {
        const activeTag = document.activeElement?.tagName;
        if (e.key === '/' && activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
          e.preventDefault();
          inputRef.current?.focus();
        } else if (e.key === 'Escape' && activeTag === 'INPUT') {
          resetAll();
        }
      };

      const onWindowPaste = e => {
        if (e.defaultPrevented) return;
        const targetTag = e.target instanceof Element ? e.target.tagName : '';
        const activeTag = document.activeElement?.tagName;
        if (
          targetTag === 'INPUT' ||
          targetTag === 'TEXTAREA' ||
          activeTag === 'INPUT' ||
          activeTag === 'TEXTAREA'
        ) {
          return;
        }
        const pasted = e.clipboardData?.getData('text')?.trim();
        if (!pasted) return;
        e.preventDefault();
        setUrlInput(pasted);
        if (isLikelyUrl(pasted)) {
          lastPasteRef.current = { text: pasted, time: Date.now() };
          executeQuery(pasted);
        } else {
          inputRef.current?.focus();
        }
      };

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('paste', onWindowPaste);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('paste', onWindowPaste);
      };
    }, [resetAll, executeQuery, setUrlInput]);

    const handleInputPaste = e => {
      const pasted = e.clipboardData?.getData('text');
      if (!pasted || !pasted.trim()) return;
      const el = e.currentTarget;
      const start = el.selectionStart ?? urlInput.length;
      const end = el.selectionEnd ?? urlInput.length;
      const nextValue = (urlInput.slice(0, start) + pasted + urlInput.slice(end)).trim();
      if (!isLikelyUrl(nextValue)) return;

      e.preventDefault();
      e.stopPropagation();
      lastPasteRef.current = { text: nextValue, time: Date.now() };
      setUrlInput(nextValue);
      executeQuery(nextValue);
      setTimeout(dismissKeyboard, 0);
    };

    const handleInputChange = e => {
      const nextValue = e.target.value;
      const prevLen = urlInput.length;
      setUrlInput(nextValue);

      const trimmed = nextValue.trim();
      if (!trimmed || !isLikelyUrl(trimmed)) return;

      if (trimmed === lastPasteRef.current.text && Date.now() - lastPasteRef.current.time < 400) {
        return;
      }

      const inputType = e.nativeEvent?.inputType || '';
      const jumpedInLength = nextValue.length - prevLen >= 8;
      if (inputType === 'insertFromPaste' || inputType === 'insertFromDrop' || jumpedInLength) {
        lastPasteRef.current = { text: trimmed, time: Date.now() };
        executeQuery(trimmed);
        setTimeout(dismissKeyboard, 0);
      }
    };

    const handleFormSubmit = e => {
      e.preventDefault();
      if (!urlInput.trim()) {
        inputRef.current?.focus();
        return;
      }
      executeQuery(urlInput);
      setTimeout(dismissKeyboard, 0);
    };

    const BrandHeader = () => html`
      <div className="brand-header">
        <div>
          <a
            href="/"
            className="brand-identity"
            onClick=${e => {
              e.preventDefault();
              resetHome();
            }}
          >
            <span className="brand-name" aria-label="OpenFetch"><span className="brand-o">O</span><span className="brand-p">p</span><span className="brand-e">e</span><span className="brand-n">n</span><span className="brand-fetch">Fetch</span></span>
          </a>
        </div>
      </div>
    `;

    const retryTarget = inspectedUrl || (isLikelyUrl(urlInput) ? urlInput : '');
    const isFileResult = mediaData?.kind === 'file';
    const isAssetsResult = mediaData?.kind === 'assets';
    const isVideoResult = Boolean(mediaData && !isFileResult && !isAssetsResult);

    return html`
      <div style=${{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
        <main className=${`app-container ${isHomeCentered ? 'home-centered' : ''}`}>
          <section className="view-panel active">
            <${BrandHeader} />

            <div className="search-box-wrap">
              <form className="google-omnibox" onSubmit=${handleFormSubmit} autoComplete="off" noValidate>
                <input
                  ref=${inputRef}
                  type="text"
                  enterKeyHint="search"
                  name="vd_stream_target_field"
                  className="omnibox-input"
                  value=${urlInput}
                  onPaste=${handleInputPaste}
                  onChange=${handleInputChange}
                  placeholder="Search or paste any link"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck="false"
                />
                ${inputIsUrl && html`
                  <span className="omnibox-mode-pill" aria-hidden="true">Link</span>
                `}
                ${!urlInput && html`
                  <button
                    type="button"
                    className="omnibox-paste-btn"
                    title="Paste from clipboard"
                    aria-label="Paste from clipboard"
                    onClick=${handleClipboardButtonClick}
                  >
                    <${ClipboardGlyph} />
                    <span>Paste</span>
                  </button>
                `}
                ${urlInput && html`
                  <button
                    type="button"
                    className="omnibox-clear-btn"
                    title="Clear"
                    aria-label="Clear input"
                    onClick=${() => {
                      resetAll();
                      inputRef.current?.focus();
                    }}
                  >
                    ×
                  </button>
                `}
                <button
                  type="submit"
                  className="omnibox-search-btn"
                  disabled=${anyBusy}
                  title="Search or fetch link"
                  aria-label="Search or fetch link"
                >
                  ${anyBusy
                    ? html`<span className="omnibox-spinner" aria-label="Loading"></span>`
                    : html`<${SearchGlyph} />`}
                </button>
              </form>

              ${archiveMod && archive && html`
                <${archiveMod.ArchiveCategoryBar}
                  activeCat=${archive.activeCat}
                  onSelect=${archive.selectCategory}
                />
              `}
            </div>

            <div className=${`results-stage ${hasDynamicContent ? 'open' : ''}`}>
              <div className="results-stage-inner">
                ${apologyText && html`
                  <div className="diagnostics-wrap">
                    <div className=${`apology-banner ${canRetry && retryTarget ? '' : 'centered'}`}>
                      <span>${apologyText}</span>
                      ${canRetry && retryTarget && html`
                        <button
                          type="button"
                          className="retry-inline-btn"
                          onClick=${() => inspectUrl(retryTarget, true)}
                        >
                          Retry
                        </button>
                      `}
                    </div>
                  </div>
                `}

                ${isLoading && !mediaData && html`<${InspectorSkeleton} />`}

                ${isFileResult && html`
                  <${FileCard}
                    mediaData=${mediaData}
                    onRefreshInspect=${() => inspectUrl(inspectedUrl, true)}
                  />
                `}

                ${isAssetsResult && html`
                  <${PageAssetsCard}
                    mediaData=${mediaData}
                    onRefreshInspect=${() => inspectUrl(inspectedUrl, true)}
                  />
                `}

                ${isVideoResult && html`
                  <${InspectorCard}
                    mediaData=${mediaData}
                    sourceUrl=${inspectedUrl}
                    onRefreshInspect=${() => inspectUrl(inspectedUrl, true)}
                  />
                `}

                ${archiveMod && archive && html`
                  <${archiveMod.ArchiveResultsView}
                    archive=${archive}
                    onRunSuggestion=${suggested => {
                      setUrlInput(suggested);
                      executeQuery(suggested);
                    }}
                  />
                `}
              </div>
            </div>

            <${HomeAboutSection}
              shifted=${hasDynamicContent}
              onFocusInput=${handleFocusInput}
              onQuickSearch=${handleQuickSearch}
            />
          </section>
        </main>

        <div className="repo-credit">
          <a
            href="https://github.com/amanvite/openfetch"
            className="repo-credit-link"
            target="_blank"
            rel="noopener noreferrer"
          >
            <${GitHubGlyph} />
            <span>amanvite/openfetch</span>
          </a>
        </div>
      </div>
    `;
  }

  const container = document.getElementById('root');
  if (container) {
    const root = window.ReactDOM.createRoot(container);
    root.render(html`<${AppErrorBoundary}><${App} /></${AppErrorBoundary}>`);
  }
})();