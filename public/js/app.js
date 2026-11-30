(function () {
  const { useState, useEffect, useRef, useMemo, useCallback } = window.React;
  const html = window.htm.bind(window.React.createElement);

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
            <h1 style=${{ fontSize: '1.35rem', fontWeight: 700, color: '#090d16', marginBottom: '8px' }}>
              Something went wrong
            </h1>
            <p style=${{ color: '#64748b', fontSize: '0.92rem', marginBottom: '18px' }}>
              OpenFetch ran into an unexpected interface error.
            </p>
            <button
              type="button"
              onClick=${() => window.location.reload()}
              style=${{
                background: '#090d16',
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

  const YouTubeIcon = () => html`
    <svg viewBox="0 0 24 24">
      <path d="M21.58 7.19c-.23-.86-.91-1.54-1.77-1.77C18.25 5 12 5 12 5s-6.25 0-7.81.42c-.86.23-1.54.91-1.77 1.77C2 8.75 2 12 2 12s0 3.25.42 4.81c.23.86.91 1.54 1.77 1.77C5.75 19 12 19 12 19s6.25 0 7.81-.42c.86-.23 1.54-.91 1.77-1.77C22 15.25 22 12 22 12s0-3.25-.42-4.81zM10 15V9l5.2 3-5.2 3z" />
    </svg>
  `;

  const InstagramIcon = () => html`
    <svg viewBox="0 0 24 24">
      <path d="M7.8 2h8.4C19.4 2 22 4.6 22 7.8v8.4a5.8 5.8 0 0 1-5.8 5.8H7.8C4.6 22 2 19.4 2 16.2V7.8A5.8 5.8 0 0 1 7.8 2zm-.2 2A3.6 3.6 0 0 0 4 7.6v8.8C4 18.39 5.61 20 7.6 20h8.8a3.6 3.6 0 0 0 3.6-3.6V7.6C20 5.61 18.39 4 16.4 4H7.6zm9.65 1.5a1.25 1.25 0 0 1 1.25 1.25A1.25 1.25 0 0 1 17.25 8 1.25 1.25 0 0 1 16 6.75a1.25 1.25 0 0 1 1.25-1.25zM12 7a5 5 0 0 1 5 5 5 5 0 0 1-5 5 5 5 0 0 1-5-5 5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3z" />
    </svg>
  `;

  const FacebookIcon = () => html`
    <svg viewBox="0 0 24 24">
      <path d="M22 12c0-5.52-4.48-10-10-10S2 6.48 2 12c0 4.84 3.44 8.87 8 9.8V15H8v-3h2V9.5C10 7.57 11.57 6 13.5 6H16v3h-2c-.55 0-1 .45-1 1v2h3v3h-3v6.95c5.05-.5 9-4.76 9-9.95z" />
    </svg>
  `;

  const TikTokIcon = () => html`
    <svg viewBox="0 0 24 24">
      <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z" />
    </svg>
  `;

  const SearchGlyph = () => html`
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="8"></circle>
      <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
    </svg>
  `;

  const CORE_SITES_DATA = [
    { name: 'youtube.com', label: 'YouTube', icon: YouTubeIcon, color: 'yt', category: 'social' },
    { name: 'instagram.com', label: 'Instagram', icon: InstagramIcon, color: 'ig', category: 'social' },
    { name: 'facebook.com', label: 'Facebook', icon: FacebookIcon, color: 'fb', category: 'social' },
    { name: 'tiktok.com', label: 'TikTok', icon: TikTokIcon, color: 'tt', category: 'social' },
    { name: 'dailymotion.com', label: 'Dailymotion', badge: 'd', color: 'blue', category: 'social' },
    { name: 'vimeo.com', label: 'Vimeo', badge: 'v', color: 'sky', category: 'social' },
    { name: 'vk.com', label: 'VK', badge: 'VK', color: 'vk', category: 'social' },
    { name: 'reddit.com', label: 'Reddit', badge: 'r/', color: 'orange', category: 'social' },
    { name: 'pinterest.com', label: 'Pinterest', badge: 'P', color: 'red', category: 'social' },
    { name: 'Threads', label: 'Threads', badge: '@', color: 'dark', category: 'social' },
    { name: 'x.com', label: 'Twitter', badge: 'X', color: 'dark', category: 'social' },
    { name: 'twitch.tv', label: 'Twitch', badge: 'TW', color: 'purple', category: 'social' },
    { name: 'soundcloud.com', label: 'SoundCloud', badge: 'SC', color: 'orange', category: 'social' },
    { name: 'MP4 Converter', label: 'MP4 Converter', badge: 'MP4', color: 'slate', category: 'converter' },
    { name: 'MP4 to MP3', label: 'MP4 to MP3', badge: 'MP3', color: 'slate', category: 'converter' },
    { name: 'MOV to MP4', label: 'MOV to MP4', badge: 'MOV', color: 'slate', category: 'converter' },
    { name: 'MP4 to GIF', label: 'MP4 to GIF', badge: 'GIF', color: 'slate', category: 'converter' },
    { name: 'MKV to MP4', label: 'MKV to MP4', badge: 'MKV', color: 'slate', category: 'converter' },
    { name: 'WEBM to MP4', label: 'WEBM to MP4', badge: 'WEB', color: 'slate', category: 'converter' },
    { name: 'YouTube Transcript', label: 'YouTube Transcript', badge: 'TXT', color: 'slate', category: 'converter' },
    { name: 'YouTube Subtitles', label: 'YouTube Subtitles', badge: 'CC', color: 'slate', category: 'converter' }
  ];

  const BADGE_COLOR_PALETTE = ['blue', 'sky', 'vk', 'dark', 'orange', 'red', 'slate', 'green', 'purple'];

  const FILE_EXT_TLDS = new Set([
    'js', 'ts', 'py', 'rb', 'go', 'rs', 'cpp', 'cs', 'java', 'php', 'html', 'css', 'json', 'xml',
    'pdf', 'epub', 'mobi', 'txt', 'doc', 'docx', 'csv', 'md',
    'mp3', 'mp4', 'mkv', 'avi', 'mov', 'webm', 'wav', 'flac', 'ogg', 'm4a',
    'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'psd',
    'zip', 'rar', '7z', 'tar', 'gz', 'iso', 'exe', 'dmg', 'apk', 'msi', 'deb'
  ]);

  function createExtractorEntry(rawName) {
    const clean = rawName.replace(/[^a-zA-Z0-9]/g, '');
    const shortCode = clean.slice(0, 3).toUpperCase() || 'WEB';
    let hash = 0;
    for (let i = 0; i < rawName.length; i++) {
      hash = rawName.charCodeAt(i) + ((hash << 5) - hash);
    }
    const color = BADGE_COLOR_PALETTE[Math.abs(hash) % BADGE_COLOR_PALETTE.length];
    return {
      name: rawName.includes('.') ? rawName : `${rawName.toLowerCase()}.com`,
      label: rawName,
      badge: shortCode,
      color,
      category: 'extractor'
    };
  }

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

  async function postJsonWithRetry(endpoint, payload, signal) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal
        });
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        lastError = err;
        if (attempt === 0) {
          await new Promise(r => setTimeout(r, 350));
        }
      }
    }
    throw lastError;
  }

  function useMediaInspector() {
    const [urlInput, setUrlInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [loadingStage, setLoadingStage] = useState('');
    const [apologyText, setApologyText] = useState('');
    const [canRetry, setCanRetry] = useState(false);
    const [mediaData, setMediaData] = useState(null);
    const [inspectedUrl, setInspectedUrl] = useState('');
    const [sitesCatalog, setSitesCatalog] = useState(() =>
      [...CORE_SITES_DATA].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      )
    );

    const abortControllerRef = useRef(null);

    useEffect(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('apology')) {
        setApologyText(
          'We apologize, but OpenFetch is unable to extract a downloadable video from that link right now. Please try another video URL.'
        );
        setCanRetry(false);
        window.history.replaceState({}, '', '/');
      }

      fetch('/api/extractors')
        .then(r => r.json())
        .then(data => {
          if (Array.isArray(data.extractors)) {
            const seen = new Set(CORE_SITES_DATA.map(s => s.label.toLowerCase()));
            const extra = data.extractors
              .filter(name => !seen.has(name.toLowerCase()))
              .map(createExtractorEntry);
            const mergedSorted = [...CORE_SITES_DATA, ...extra].sort((a, b) =>
              a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
            );
            setSitesCatalog(mergedSorted);
          }
        })
        .catch(() => {});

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
      setLoadingStage('Connecting to media source and checking available streams...');
      setApologyText('');
      setCanRetry(false);
      setMediaData(null);

      const stageTimer1 = setTimeout(() => {
        setLoadingStage('Scanning video qualities and verifying MP4 stream tracks...');
      }, 2600);

      const stageTimer2 = setTimeout(() => {
        setLoadingStage('Resolving embedded player metadata and stream links...');
      }, 7500);

      try {
        const res = await postJsonWithRetry(
          '/api/info',
          { url: normalized, forceRefresh },
          controller.signal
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
          const ping = await fetch('/api/health', { signal: AbortSignal.timeout(2000) });
          serverOnline = ping.ok;
        } catch {}

        if (!serverOnline) {
          setApologyText(
            'Cannot reach the OpenFetch server right now. Please try again in a moment.'
          );
        } else {
          setApologyText(
            'The connection to this video source was interrupted before inspection completed. Click Retry to try again.'
          );
        }
        setCanRetry(true);
        return false;
      } finally {
        clearTimeout(stageTimer1);
        clearTimeout(stageTimer2);
        setIsLoading(false);
        setLoadingStage('');
      }
    }, []);

    const clearInspectorState = useCallback(() => {
      abortControllerRef.current?.abort();
      setMediaData(null);
      setApologyText('');
      setCanRetry(false);
      setIsLoading(false);
      setLoadingStage('');
    }, []);

    const resetInspector = useCallback(() => {
      clearInspectorState();
      setUrlInput('');
    }, [clearInspectorState]);

    return {
      urlInput,
      setUrlInput,
      isLoading,
      loadingStage,
      apologyText,
      canRetry,
      mediaData,
      inspectedUrl,
      sitesCatalog,
      inspectUrl,
      clearInspectorState,
      resetInspector
    };
  }

  function InspectorSkeleton() {
    return html`
      <div className="skeleton-card" aria-hidden="true">
        <div className="skeleton-top">
          <div className="skeleton-box skeleton-thumb"></div>
          <div className="skeleton-lines">
            <div className="skeleton-box" style=${{ height: '22px', width: '78%' }}></div>
            <div className="skeleton-box" style=${{ height: '16px', width: '48%' }}></div>
            <div className="skeleton-box" style=${{ height: '38px', width: '62%', marginTop: '8px' }}></div>
          </div>
        </div>
        <div className="skeleton-rows">
          <div className="skeleton-box" style=${{ height: '48px', width: '100%' }}></div>
          <div className="skeleton-box" style=${{ height: '48px', width: '100%' }}></div>
          <div className="skeleton-box" style=${{ height: '48px', width: '100%' }}></div>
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
    return `/api/download?${params.toString()}`;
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
      ? `/api/proxy-image?url=${encodeURIComponent(mediaData.thumbnail)}`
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
                ${mediaData.extractor && html`<span className="meta-pill">Source: ${mediaData.extractor}</span>`}
                ${mediaData.uploader && html`<span className="meta-pill">Channel: ${mediaData.uploader}</span>`}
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
                Download Now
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
              All Formats (${videoFormats.length + audioFormats.length})
            </button>
            <button
              type="button"
              className=${`format-tab-btn ${formatTab === 'video' ? 'active' : ''}`}
              onClick=${() => setFormatTab('video')}
            >
              Video MP4 (${videoFormats.length})
            </button>
            <button
              type="button"
              className=${`format-tab-btn ${formatTab === 'audio' ? 'active' : ''}`}
              onClick=${() => setFormatTab('audio')}
            >
              Audio MP3 (${audioFormats.length})
            </button>
          </div>

          <button
            type="button"
            className="refresh-streams-btn"
            onClick=${onRefreshInspect}
            title="Re-fetch fresh stream links"
          >
            Refresh Links
          </button>
        </div>

        ${showVideoSection && html`
          <div className="stream-bento-list" style=${{ marginTop: '14px' }}>
            ${videoFormats.map(vf => {
              const res = vf.resolution;
              const isUhd = res >= 1440;
              const badge =
                res >= 2160
                  ? '4K UHD'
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
                  <div className="stream-row-left">
                    <span className="stream-format-name">MP4 ${res}p</span>
                    <span className=${`res-tag ${isUhd ? 'uhd' : ''}`}>${badge}</span>
                    <span className="stream-spec-meta">${vf.codec || 'Video (H.264 + AAC)'}</span>
                    ${vf.sizeText && html`<span className="size-pill">${vf.sizeText}</span>`}
                  </div>

                  <a
                    href=${buildDirectDownloadHref(rowParams)}
                    className="table-dl-btn"
                    download
                  >
                    Download ${res}p MP4
                  </a>
                </div>
              `;
            })}
          </div>
        `}

        ${showAudioSection && html`
          <div className="stream-bento-list" style=${{ marginTop: showVideoSection ? '8px' : '14px' }}>
            ${audioFormats.map(item => {
              const rowParams = { url: sourceUrl, title: mediaData.title, type: 'mp3', bitrate: item.bitrate };
              const rowKey = `mp3-${item.bitrate}`;
              return html`
                <div key=${rowKey} className="stream-bento-row">
                  <div className="stream-row-left">
                    <span className="stream-format-name">MP3 ${item.label}</span>
                    <span className="res-tag audio-tag">AUDIO</span>
                    <span className="stream-spec-meta">${item.desc} / All Media Players</span>
                  </div>

                  <a
                    href=${buildDirectDownloadHref(rowParams)}
                    className="table-dl-btn audio-dl-btn"
                    download
                  >
                    Download MP3
                  </a>
                </div>
              `;
            })}
          </div>
        `}
      </div>
    `;
  }

  function SitesView({ sitesCatalog, onSelectSite, onBackHome }) {
    const [selectedCategory, setSelectedCategory] = useState('all');

    const filteredSites = useMemo(() => {
      return sitesCatalog
        .filter(item => selectedCategory === 'all' || item.category === selectedCategory)
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        );
    }, [sitesCatalog, selectedCategory]);

    return html`
      <div>
        <div className="category-filter-bar">
          <button
            type="button"
            className="cat-filter-pill"
            onClick=${onBackHome}
          >
            Back to Downloader
          </button>
          ${[
            { id: 'all', label: 'All Resources' },
            { id: 'social', label: 'Social & Video' },
            { id: 'converter', label: 'Format Converters' },
            { id: 'extractor', label: 'All Extractors' }
          ].map(cat => html`
            <button
              key=${cat.id}
              type="button"
              className=${`cat-filter-pill ${selectedCategory === cat.id ? 'active' : ''}`}
              onClick=${() => setSelectedCategory(cat.id)}
            >
              ${cat.label}
            </button>
          `)}
        </div>

        <div className="sites-section">
          <div className="sites-section-header">
            <span className="sites-section-title">Supported Sites & Converters (A-Z)</span>
            <span className="sites-count-badge">${filteredSites.length} resources</span>
          </div>

          <div className="unified-sites-grid">
            ${filteredSites.map(item => {
              const IconComp = item.icon;
              return html`
                <a
                  key=${item.name}
                  className="site-grid-item"
                  onClick=${e => {
                    e.preventDefault();
                    onSelectSite(item.label);
                  }}
                >
                  <span className=${`site-icon-badge ${item.color}`}>
                    ${IconComp ? html`<${IconComp} />` : item.badge}
                  </span>
                  <span className="site-label-text">${item.name}</span>
                </a>
              `;
            })}
          </div>
        </div>
      </div>
    `;
  }

  function App() {
    const { SiteFooter, StaticPageView, isStaticPage } = window.OpenFetchPages || {};
    const archiveMod = window.OpenFetchArchive || null;
    const archive = archiveMod ? archiveMod.useArchiveSearch() : null;

    const getViewFromLocation = useCallback(() => {
      const pathKey = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
      if (pathKey === 'sites') return 'sites';
      if (typeof isStaticPage === 'function' && isStaticPage(pathKey)) return pathKey;

      const hashKey = window.location.hash.replace(/^#/, '').toLowerCase();
      if (hashKey === 'sites') return 'sites';
      if (typeof isStaticPage === 'function' && isStaticPage(hashKey)) return hashKey;

      return 'home';
    }, [isStaticPage]);

    const [activeView, setActiveView] = useState(getViewFromLocation);
    const [selectedSite, setSelectedSite] = useState(null);

    const {
      urlInput,
      setUrlInput,
      isLoading,
      loadingStage,
      apologyText,
      canRetry,
      mediaData,
      inspectedUrl,
      sitesCatalog,
      inspectUrl,
      clearInspectorState,
      resetInspector
    } = useMediaInspector();

    const inputRef = useRef(null);
    const anyBusy = isLoading || Boolean(archive?.isSearching);
    const isHomeCentered = activeView === 'home' && !mediaData && !isLoading && !archive?.isActive;
    const isSearchKeyword = Boolean(urlInput.trim()) && !isLikelyUrl(urlInput);

    const executeQuery = useCallback((rawText, forceRefresh = false) => {
      const cleaned = (rawText || '').trim();
      if (!cleaned) return;

      if (isLikelyUrl(cleaned)) {
        archive?.reset();
        inspectUrl(cleaned, forceRefresh);
      } else if (archive) {
        clearInspectorState();
        setSelectedSite(null);
        archive.search(cleaned);
      } else {
        inspectUrl(cleaned, forceRefresh);
      }
    }, [archive, inspectUrl, clearInspectorState]);

    const resetAll = useCallback(() => {
      resetInspector();
      archive?.reset();
    }, [resetInspector, archive]);

    useEffect(() => {
      const hashKey = window.location.hash.replace(/^#/, '').toLowerCase();
      if (hashKey && (hashKey === 'sites' || (typeof isStaticPage === 'function' && isStaticPage(hashKey)))) {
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

    const handleSelectSite = siteLabel => {
      setSelectedSite(siteLabel);
      archive?.reset();
      switchView('home');
      setTimeout(() => {
        inputRef.current?.focus();
      }, 100);
    };

    const handlePasteFromClipboard = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          setUrlInput(text.trim());
          executeQuery(text.trim());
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
    };

    const handleInputChange = e => {
      const nextValue = e.target.value;
      const prevLen = urlInput.length;
      setUrlInput(nextValue);

      const trimmed = nextValue.trim();
      if (!trimmed) return;

      const inputType = e.nativeEvent?.inputType || '';
      const jumpedInLength = nextValue.length - prevLen >= 8;
      if (
        (inputType === 'insertFromPaste' || inputType === 'insertFromDrop' || jumpedInLength) &&
        isLikelyUrl(trimmed)
      ) {
        executeQuery(trimmed);
      }
    };

    const handleFormSubmit = e => {
      e.preventDefault();
      if (!urlInput.trim()) {
        inputRef.current?.focus();
        return;
      }
      executeQuery(urlInput);
    };

    const BrandHeader = ({ subtitle }) => html`
      <div className="brand-header">
        ${selectedSite && activeView === 'home' && html`
          <div className="active-platform-pill visible">
            <span>${selectedSite} Mode</span>
            <button
              type="button"
              title="Reset to universal mode"
              onClick=${() => setSelectedSite(null)}
            >
              ×
            </button>
          </div>
        `}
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
        ${subtitle && html`<h1 className="page-subtitle">${subtitle}</h1>`}
      </div>
    `;

    return html`
      <div style=${{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
        <main className=${`app-container ${isHomeCentered ? 'home-centered' : ''}`}>

          ${activeView === 'home' && html`
            <section className="view-panel active">
              <${BrandHeader} subtitle=${selectedSite ? `Download from ${selectedSite}` : ''} />

              <div className="search-box-wrap">
                <form className="google-omnibox" onSubmit=${handleFormSubmit} autoComplete="off" noValidate>
                  <input
                    ref=${inputRef}
                    type="text"
                    name="vd_stream_target_field"
                    className="omnibox-input"
                    value=${urlInput}
                    onPaste=${handleInputPaste}
                    onChange=${handleInputChange}
                    placeholder=${selectedSite ? `Paste your ${selectedSite} link here` : 'Paste a video link or search books, papers, movies, music, software...'}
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
                      title="Search public archives"
                      aria-label="Search public archives"
                    >
                      <${SearchGlyph} />
                    </button>
                  `}
                </form>

                <p className="supported-sites-notice">
                  Compatible with YouTube, Instagram and${' '}
                  <a
                    href="/sites"
                    onClick=${e => {
                      e.preventDefault();
                      switchView('sites');
                    }}
                  >
                    170+ platforms
                  </a>.
                </p>
              </div>

              <div className="diagnostics-wrap">
                <div className=${`progress-track ${isLoading ? 'active' : ''}`}>
                  <div className="progress-fill"></div>
                </div>
                ${isLoading && loadingStage && html`
                  <div className="stage-status-pill">${loadingStage}</div>
                `}
                ${apologyText && html`
                  <div className=${`apology-banner ${canRetry && urlInput.trim() ? '' : 'centered'}`}>
                    <span>${apologyText}</span>
                    ${canRetry && urlInput.trim() && html`
                      <button
                        type="button"
                        className="retry-inline-btn"
                        onClick=${() => inspectUrl(urlInput, true)}
                      >
                        Retry
                      </button>
                    `}
                  </div>
                `}
              </div>

              ${isLoading && !mediaData && html`<${InspectorSkeleton} />`}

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

              ${archiveMod && archive && !mediaData && !isLoading && !archive.isActive && html`
                <${archiveMod.ArchiveRecentSearches}
                  history=${archive.history}
                  onSelect=${q => {
                    setUrlInput(q);
                    executeQuery(q);
                  }}
                  onClear=${archive.clearHistory}
                />
              `}
            </section>
          `}

          ${activeView === 'sites' && html`
            <section className="view-panel active">
              <${BrandHeader} subtitle="Supported Sites & Format Converters" />
              <${SitesView}
                sitesCatalog=${sitesCatalog}
                onSelectSite=${handleSelectSite}
                onBackHome=${() => switchView('home')}
              />
            </section>
          `}

          ${StaticPageView && isStaticPage && isStaticPage(activeView) && html`
            <section className="view-panel active">
              <${BrandHeader} subtitle="" />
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