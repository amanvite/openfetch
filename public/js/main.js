(function () {
  const { useState, useEffect, useRef, useCallback } = window.React;
  const html = window.htm.bind(window.React.createElement);

  // Direct Render backend URL used when the static frontend is hosted on Vercel or a custom domain.
  const RENDER_BACKEND_URL = 'https://video-downloader-dk9k.onrender.com';
  const IS_LOCAL_HOST =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const IS_RENDER_HOST = window.location.hostname.endsWith('.onrender.com');
  const API_BASE = IS_LOCAL_HOST || IS_RENDER_HOST ? '' : RENDER_BACKEND_URL;

  const WAKE_RETRY_DELAYS_MS = [1500, 3500, 6500];
  const WAKE_NOTICE_DELAY_MS = 4500;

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
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="8"></circle>
      <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
    </svg>
  `;

  const DownloadGlyph = () => html`
    <svg className="dl-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
      <polyline points="7 10 12 15 17 10"></polyline>
      <line x1="12" y1="15" x2="12" y2="3"></line>
    </svg>
  `;

  const RefreshGlyph = () => html`
    <svg className="refresh-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="23 4 23 10 17 10"></polyline>
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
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

  function waitWithSignal(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        return;
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  // Retries transient network errors and 502/503/504 responses while Render wakes up.
  async function postJsonWithRetry(endpoint, payload, signal, onWakingUp) {
    let lastError = null;
    const totalAttempts = WAKE_RETRY_DELAYS_MS.length + 1;

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal
        });

        if ([502, 503, 504].includes(res.status) && attempt < WAKE_RETRY_DELAYS_MS.length) {
          if (typeof onWakingUp === 'function') onWakingUp();
          await waitWithSignal(WAKE_RETRY_DELAYS_MS[attempt], signal);
          continue;
        }

        return res;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        lastError = err;
        if (attempt < WAKE_RETRY_DELAYS_MS.length) {
          if (typeof onWakingUp === 'function') onWakingUp();
          await waitWithSignal(WAKE_RETRY_DELAYS_MS[attempt], signal);
        }
      }
    }

    throw lastError;
  }

  function useMediaInspector() {
    const [urlInput, setUrlInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isWakingUp, setIsWakingUp] = useState(false);
    const [apologyText, setApologyText] = useState('');
    const [canRetry, setCanRetry] = useState(false);
    const [mediaData, setMediaData] = useState(null);
    const [inspectedUrl, setInspectedUrl] = useState('');

    const abortControllerRef = useRef(null);
    const wakeTimerRef = useRef(null);

    const clearWakeTimer = useCallback(() => {
      if (wakeTimerRef.current) {
        clearTimeout(wakeTimerRef.current);
        wakeTimerRef.current = null;
      }
    }, []);

    useEffect(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('apology')) {
        setApologyText(
          'We apologize, but OpenFetch is unable to extract a downloadable video from that link right now. Please try another video URL.'
        );
        setCanRetry(false);
        window.history.replaceState({}, '', '/');
      }

      return () => {
        clearWakeTimer();
        abortControllerRef.current?.abort();
      };
    }, [clearWakeTimer]);

    const inspectUrl = useCallback(async (rawUrl, forceRefresh = false) => {
      const normalized = normalizeClientUrl(rawUrl);
      if (!normalized) return false;

      clearWakeTimer();
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsLoading(true);
      setIsWakingUp(false);
      setApologyText('');
      setCanRetry(false);
      setMediaData(null);

      wakeTimerRef.current = setTimeout(() => {
        if (!controller.signal.aborted) {
          setIsWakingUp(true);
        }
      }, WAKE_NOTICE_DELAY_MS);

      try {
        const res = await postJsonWithRetry(
          `${API_BASE}/api/info`,
          { url: normalized, forceRefresh },
          controller.signal,
          () => setIsWakingUp(true)
        );

        const data = await res.json().catch(() => null);
        const hasStreams =
          (Array.isArray(data?.videoFormats) && data.videoFormats.length > 0) ||
          (Array.isArray(data?.resolutions) && data.resolutions.length > 0);

        if (!res.ok || data?.error || !hasStreams) {
          setApologyText(
            data?.error ||
              'We apologize, but OpenFetch could not find any downloadable video streams on this link. Please verify that the URL points directly to a public video.'
          );
          setCanRetry(true);
          return false;
        }

        setInspectedUrl(data.normalizedUrl || normalized);
        setMediaData(data);
        return true;
      } catch (err) {
        if (err.name === 'AbortError') return false;

        let serverOnline = false;
        try {
          const ping = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(4000) });
          serverOnline = ping.ok;
        } catch {}

        if (!serverOnline) {
          setApologyText(
            'The video engine is still starting up. Wait a few seconds and click Retry.'
          );
        } else {
          setApologyText(
            'The connection to this video source was interrupted before inspection completed. Click Retry to try again.'
          );
        }
        setCanRetry(true);
        return false;
      } finally {
        clearWakeTimer();
        setIsLoading(false);
        setIsWakingUp(false);
      }
    }, [clearWakeTimer]);

    const clearInspectorState = useCallback(() => {
      clearWakeTimer();
      abortControllerRef.current?.abort();
      setMediaData(null);
      setInspectedUrl('');
      setApologyText('');
      setCanRetry(false);
      setIsLoading(false);
      setIsWakingUp(false);
    }, [clearWakeTimer]);

    const resetInspector = useCallback(() => {
      clearInspectorState();
      setUrlInput('');
    }, [clearInspectorState]);

    return {
      urlInput,
      setUrlInput,
      isLoading,
      isWakingUp,
      apologyText,
      canRetry,
      mediaData,
      inspectedUrl,
      inspectUrl,
      clearInspectorState,
      resetInspector
    };
  }

  function InspectorSkeleton({ isWakingUp }) {
    return html`
      <div className="skeleton-card" aria-busy="true">
        ${isWakingUp && html`
          <div className="wake-notice" role="status" aria-live="polite">
            <span className="wake-dot"></span>
            <span>Waking up the media engine, this can take a few seconds...</span>
          </div>
        `}
        <div className="skeleton-top" aria-hidden="true">
          <div className="skeleton-box skeleton-thumb"></div>
          <div className="skeleton-lines">
            <div className="skeleton-box" style=${{ height: '22px', width: '78%' }}></div>
            <div className="skeleton-box" style=${{ height: '16px', width: '48%' }}></div>
            <div className="skeleton-box" style=${{ height: '42px', width: '100%', marginTop: '6px' }}></div>
          </div>
        </div>
        <div className="skeleton-rows" aria-hidden="true">
          <div className="skeleton-box" style=${{ height: '54px', width: '100%' }}></div>
          <div className="skeleton-box" style=${{ height: '54px', width: '100%' }}></div>
          <div className="skeleton-box" style=${{ height: '54px', width: '100%' }}></div>
        </div>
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
        ? { url: sourceUrl, title: mediaData.title, type: 'mp3', bitrate: selVal }
        : { url: sourceUrl, title: mediaData.title, type: 'mp4', resolution: selVal };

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
                      MP3 Audio (${af.label})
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
    const { SiteFooter, StaticPageView, isStaticPage } = window.OpenFetchPages || {};
    const archiveMod = window.OpenFetchArchive || null;
    const archive = archiveMod ? archiveMod.useArchiveSearch() : null;

    const getViewFromLocation = useCallback(() => {
      const pathKey = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
      if (typeof isStaticPage === 'function' && isStaticPage(pathKey)) return pathKey;

      const hashKey = window.location.hash.replace(/^#/, '').toLowerCase();
      if (typeof isStaticPage === 'function' && isStaticPage(hashKey)) return hashKey;

      return 'home';
    }, [isStaticPage]);

    const [activeView, setActiveView] = useState(getViewFromLocation);

    const {
      urlInput,
      setUrlInput,
      isLoading,
      isWakingUp,
      apologyText,
      canRetry,
      mediaData,
      inspectedUrl,
      inspectUrl,
      clearInspectorState,
      resetInspector
    } = useMediaInspector();

    const inputRef = useRef(null);
    const anyBusy = isLoading || Boolean(archive?.isSearching);
    const isHomeCentered = activeView === 'home' && !mediaData && !isLoading && !archive?.isActive;
    const isSearchKeyword = Boolean(urlInput.trim()) && !isLikelyUrl(urlInput);

    // Silently wake up the Render backend in the background as soon as the static page loads.
    useEffect(() => {
      if (!API_BASE) return;
      fetch(`${API_BASE}/api/health`, { mode: 'cors' }).catch(() => {});
    }, []);

    // Dismisses virtual keyboards on mobile browsers after search submission or paste.
    const dismissKeyboard = useCallback(() => {
      inputRef.current?.blur();
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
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

    useEffect(() => {
      const hashKey = window.location.hash.replace(/^#/, '').toLowerCase();
      if (hashKey && typeof isStaticPage === 'function' && isStaticPage(hashKey)) {
        window.history.replaceState(null, '', `/${hashKey}`);
      }
    }, [isStaticPage]);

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
        if (activeView !== 'home') return;
        const activeTag = document.activeElement?.tagName;
        if (e.key === '/' && activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
          e.preventDefault();
          inputRef.current?.focus();
        } else if (e.key === 'Escape' && activeTag === 'INPUT') {
          resetAll();
        }
      };

      const onWindowPaste = e => {
        if (activeView !== 'home') return;
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
        const pasted = e.clipboardData?.getData('text')?.trim();
        if (!pasted) return;
        e.preventDefault();
        setUrlInput(pasted);
        executeQuery(pasted);
      };

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('paste', onWindowPaste);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('paste', onWindowPaste);
      };
    }, [activeView, resetAll, executeQuery, setUrlInput]);

    useEffect(() => {
      const onRouteChange = () => {
        setActiveView(getViewFromLocation());
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
      window.addEventListener('hashchange', onRouteChange);
      window.addEventListener('popstate', onRouteChange);
      return () => {
        window.removeEventListener('hashchange', onRouteChange);
        window.removeEventListener('popstate', onRouteChange);
      };
    }, [getViewFromLocation]);

    const switchView = (viewName, shouldResetHome = false) => {
      setActiveView(viewName);
      if (shouldResetHome && viewName === 'home') {
        resetAll();
      }
      const targetPath = viewName === 'home' ? '/' : `/${viewName}`;
      const targetUrl =
        viewName === 'home' && !shouldResetHome
          ? `${targetPath}${window.location.search}`
          : targetPath;
      if (window.location.pathname + window.location.search + window.location.hash !== targetUrl) {
        window.history.pushState(null, '', targetUrl);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handlePasteFromClipboard = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          setUrlInput(text.trim());
          executeQuery(text.trim());
          setTimeout(dismissKeyboard, 0);
        } else {
          inputRef.current?.focus();
        }
      } catch {
        inputRef.current?.focus();
      }
    };

    const handleInputPaste = e => {
      const pasted = e.clipboardData?.getData('text');
      if (!pasted || !pasted.trim()) return;
      const el = e.currentTarget;
      const start = el.selectionStart ?? urlInput.length;
      const end = el.selectionEnd ?? urlInput.length;
      const nextValue = (urlInput.slice(0, start) + pasted + urlInput.slice(end)).trim();
      e.preventDefault();
      setUrlInput(nextValue);
      executeQuery(nextValue);
      setTimeout(dismissKeyboard, 0);
    };

    const handleInputChange = e => {
      const nextValue = e.target.value;
      const prevLen = urlInput.length;
      setUrlInput(nextValue);

      const trimmed = nextValue.trim();
      if (!trimmed) return;

      const inputType = e.nativeEvent?.inputType || '';
      const jumpedInLength = nextValue.length - prevLen >= 8;
      if (inputType === 'insertFromPaste' || inputType === 'insertFromDrop') {
        executeQuery(trimmed);
        setTimeout(dismissKeyboard, 0);
      } else if (jumpedInLength && isLikelyUrl(trimmed)) {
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
              switchView('home', true);
            }}
          >
            <span className="brand-name" aria-label="OpenFetch"><span className="brand-o">O</span><span className="brand-p">p</span><span className="brand-e">e</span><span className="brand-n">n</span><span className="brand-fetch">Fetch</span></span>
          </a>
        </div>
      </div>
    `;

    const retryTarget = inspectedUrl || (isLikelyUrl(urlInput) ? urlInput : '');

    return html`
      <div style=${{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
        <main className=${`app-container ${isHomeCentered ? 'home-centered' : ''}`}>

          ${activeView === 'home' && html`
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
                    placeholder="Search or Paste a video link"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck="false"
                  />
                  ${!urlInput && html`
                    <button
                      type="button"
                      className="omnibox-paste-btn"
                      onClick=${handlePasteFromClipboard}
                      title="Paste link from clipboard"
                    >
                      Paste
                    </button>
                  `}
                  ${anyBusy && html`
                    <span className="omnibox-spinner" aria-label="Loading"></span>
                  `}
                  ${urlInput && html`
                    <button
                      type="button"
                      className="omnibox-clear-btn"
                      title="Clear"
                      onClick=${() => {
                        resetAll();
                        inputRef.current?.focus();
                      }}
                    >
                      ×
                    </button>
                  `}
                  ${isSearchKeyword && !anyBusy && html`
                    <button
                      type="submit"
                      className="of-archive-inline-submit"
                      title="Search public repositories"
                      aria-label="Search public repositories"
                    >
                      <${SearchGlyph} />
                    </button>
                  `}
                </form>

                ${archiveMod && archive && html`
                  <${archiveMod.ArchiveCategoryBar}
                    activeCat=${archive.activeCat}
                    onSelect=${archive.selectCategory}
                  />
                `}
              </div>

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

              ${isLoading && !mediaData && html`<${InspectorSkeleton} isWakingUp=${isWakingUp} />`}

              ${mediaData && html`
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
            </section>
          `}

          ${StaticPageView && isStaticPage && isStaticPage(activeView) && html`
            <section className="view-panel active">
              <${BrandHeader} />
              <${StaticPageView}
                pageId=${activeView}
                onBackHome=${() => switchView('home')}
              />
            </section>
          `}

        </main>

        ${SiteFooter && html`
          <${SiteFooter}
            activeView=${activeView}
            onNavigate=${switchView}
          />
        `}
      </div>
    `;
  }

  const container = document.getElementById('root');
  if (container) {
    const root = window.ReactDOM.createRoot(container);
    root.render(html`<${AppErrorBoundary}><${App} /></${AppErrorBoundary}>`);
  }
})();