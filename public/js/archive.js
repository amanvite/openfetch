(function () {
  const { useState, useEffect, useRef, useCallback } = window.React;
  const html = window.htm.bind(window.React.createElement);

  const STORAGE_HISTORY = 'openfetch_archive_history_v1';
  const MAX_HISTORY = 6;

  const SORT_LABELS = {
    relevance: 'Relevance',
    popular: 'Most popular',
    newest: 'Newest'
  };

  const CATEGORIES = {
    all: { id: 'all', name: 'All' },
    ebook: { id: 'ebook', name: 'Books' },
    papers: { id: 'papers', name: 'Papers' },
    video: { id: 'video', name: 'Video' },
    audio: { id: 'audio', name: 'Music' },
    software: { id: 'software', name: 'Software' },
    picture: { id: 'picture', name: 'Images' }
  };

  const CAT_ORDER = ['all', 'ebook', 'papers', 'video', 'audio', 'software', 'picture'];

  const SOURCE_META = {
    youtube: { cls: 'youtube', label: 'YouTube' },
    soundcloud: { cls: 'soundcloud', label: 'SoundCloud' },
    dailymotion: { cls: 'dailymotion', label: 'Dailymotion' },
    peertube: { cls: 'peertube', label: 'PeerTube' },
    archive: { cls: '', label: 'Internet Archive' },
    librivox: { cls: 'librivox', label: 'LibriVox' },
    openlibrary: { cls: 'openlibrary', label: 'Open Library' },
    gutenberg: { cls: 'gutenberg', label: 'Project Gutenberg' },
    zenodo: { cls: 'zenodo', label: 'Zenodo' },
    openalex: { cls: 'openalex', label: 'OpenAlex' },
    arxiv: { cls: 'arxiv', label: 'arXiv' },
    europepmc: { cls: 'europepmc', label: 'Europe PMC' },
    github: { cls: 'github', label: 'GitHub Releases' },
    gitlab: { cls: 'gitlab', label: 'GitLab' },
    fdroid: { cls: 'fdroid', label: 'F-Droid' },
    openverse: { cls: 'openverse', label: 'Openverse' },
    nasa: { cls: 'nasa', label: 'NASA' },
    commons: { cls: 'commons', label: 'Wikimedia Commons' }
  };

  const AUDIO_PREVIEW_EXTS = new Set(['mp3', 'ogg', 'wav', 'm4a', 'flac']);
  const VIDEO_PREVIEW_EXTS = new Set(['mp4', 'webm', 'ogv', 'mov']);
  const IMAGE_PREVIEW_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg']);

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
    const val = n / Math.pow(1024, i);
    return `${val >= 10 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
  }

  function loadHistory() {
    try {
      const arr = JSON.parse(localStorage.getItem(STORAGE_HISTORY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function persistHistory(query, catId) {
    try {
      const list = loadHistory().filter(item => item.q.toLowerCase() !== query.toLowerCase());
      list.unshift({ q: query, cat: catId });
      const next = list.slice(0, MAX_HISTORY);
      localStorage.setItem(STORAGE_HISTORY, JSON.stringify(next));
      return next;
    } catch {
      return loadHistory();
    }
  }

  function syncUrlParams(rawQuery, activeCat, sort) {
    if (!window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      if (!rawQuery) {
        url.searchParams.delete('q');
        url.searchParams.delete('cat');
        url.searchParams.delete('sort');
      } else {
        url.searchParams.set('q', rawQuery);
        url.searchParams.set('cat', activeCat);
        url.searchParams.set('sort', sort);
      }
      window.history.replaceState(null, '', url.toString());
    } catch {}
  }

  function getPreviewType(ext) {
    if (AUDIO_PREVIEW_EXTS.has(ext)) return 'audio';
    if (VIDEO_PREVIEW_EXTS.has(ext)) return 'video';
    if (IMAGE_PREVIEW_EXTS.has(ext)) return 'image';
    return null;
  }

  function ArchiveCategoryBar({ activeCat, onSelect }) {
    const barRef = useRef(null);

    useEffect(() => {
      const bar = barRef.current;
      if (!bar) return;
      const activeBtn = bar.querySelector('.of-archive-cat-pill.active');
      if (activeBtn && bar.scrollWidth > bar.clientWidth) {
        activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    }, [activeCat]);

    return html`
      <div className="of-archive-cat-bar" ref=${barRef} role="group" aria-label="Category filter">
        ${CAT_ORDER.map(id => html`
          <button
            key=${id}
            type="button"
            className=${`of-archive-cat-pill ${activeCat === id ? 'active' : ''}`}
            aria-pressed=${String(activeCat === id)}
            onClick=${() => onSelect(id)}
          >
            ${CATEGORIES[id].name}
          </button>
        `)}
      </div>
    `;
  }

  function ArchiveCard({ item, activeCat, searchQuery, onInspectMediaUrl, activeInspectUrl }) {
    const [thumbFailed, setThumbFailed] = useState(false);
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [drawerStatus, setDrawerStatus] = useState('idle');
    const [drawerError, setDrawerError] = useState('');
    const [files, setFiles] = useState(item.preloadedFiles || []);
    const [activeExt, setActiveExt] = useState('all');
    const [limit, setLimit] = useState(12);
    const [openPreviews, setOpenPreviews] = useState({});

    const srcInfo = SOURCE_META[item.source] || { cls: '', label: 'Archive' };
    const isReleaseSource = item.source === 'github' || item.source === 'gitlab';
    const isApkSource = item.source === 'fdroid';
    const isInspectable = item.downloadMode === 'inspect' && typeof onInspectMediaUrl === 'function';
    const isCurrentlyInspecting = isInspectable && activeInspectUrl === item.pageUrl;

    const handleToggleDrawer = async () => {
      if (drawerStatus === 'loaded') {
        const nextOpen = !drawerOpen;
        setDrawerOpen(nextOpen);
        if (!nextOpen) setOpenPreviews({});
        return;
      }

      if (item.preloadedFiles) {
        setFiles(item.preloadedFiles);
        setDrawerStatus('loaded');
        setDrawerOpen(true);
        return;
      }

      const drawerSource = item.drawerType || (item.iaId ? 'archive' : item.source);
      const itemId = item.iaId || item.id;

      setDrawerStatus('loading');
      setDrawerError('');
      setDrawerOpen(true);

      try {
        const params = new URLSearchParams({
          source: drawerSource,
          id: String(itemId),
          cat: activeCat || 'all',
          q: searchQuery || ''
        });
        const res = await fetch(`/api/search/files?${params.toString()}`);
        const data = await res.json().catch(() => null);

        if (!res.ok || !Array.isArray(data?.files)) {
          throw new Error(data?.error || 'Failed');
        }

        setFiles(data.files);
        setDrawerStatus('loaded');
      } catch {
        setDrawerStatus('error');
        setDrawerError('Could not load files right now. Open the source page directly.');
      }
    };

    const extCounts = {};
    files.forEach(f => {
      if (f.ext && f.ext.length <= 5) extCounts[f.ext] = (extCounts[f.ext] || 0) + 1;
    });
    const uniqueExts = Object.entries(extCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7)
      .map(([ext]) => ext);

    const filteredFiles = activeExt === 'all' ? files : files.filter(f => f.ext === activeExt);

    const closedLabel = isApkSource ? 'Show APKs' : isReleaseSource ? 'Show release' : 'Show files';
    const openLabel = isApkSource ? 'Hide APKs' : isReleaseSource ? 'Hide release' : 'Hide files';

    const buttonLabel =
      drawerStatus === 'loading'
        ? 'Loading...'
        : drawerStatus === 'error'
        ? 'Retry'
        : drawerOpen
        ? openLabel
        : closedLabel;

    return html`
      <article className="of-archive-card">
        <div className="of-archive-card-top">
          <div className="of-archive-card-main">
            ${item.thumb && !thumbFailed && html`
              <img
                className=${`of-archive-thumb ${isInspectable ? 'wide' : ''}`}
                src=${item.thumb}
                alt=""
                loading="lazy"
                onError=${() => setThumbFailed(true)}
              />
            `}
            <div className="of-archive-info">
              <h3 className="of-archive-title">
                <a href=${item.pageUrl} target="_blank" rel="noopener noreferrer">
                  ${item.title}
                </a>
              </h3>
              <div className="of-archive-meta">
                <span className=${`of-archive-source-tag ${srcInfo.cls}`}>${srcInfo.label}</span>
                ${item.creator && html`
                  <span>${item.creator.length > 85 ? `${item.creator.slice(0, 85)}...` : item.creator}</span>
                `}
                ${item.year && html`<span>${String(item.year)}</span>`}
                ${item.stat && html`<span>${item.stat}</span>`}
              </div>
            </div>
          </div>

          <div className="of-archive-actions">
            ${isInspectable
              ? html`
                  <button
                    type="button"
                    className=${`of-archive-btn direct ${isCurrentlyInspecting ? 'loading' : ''}`}
                    onClick=${() => onInspectMediaUrl(item.pageUrl)}
                  >
                    ${isCurrentlyInspecting ? 'Loading...' : 'Get MP4 / MP3'}
                  </button>
                `
              : item.directLinks && item.directLinks.length > 0
              ? item.directLinks.map(lnk => html`
                  <a
                    key=${lnk.url}
                    className="of-archive-btn direct"
                    href=${lnk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    ${lnk.label}
                  </a>
                `)
              : item.drawerType || item.preloadedFiles || item.iaId
              ? html`
                  <button
                    type="button"
                    className="of-archive-btn"
                    disabled=${drawerStatus === 'loading'}
                    onClick=${handleToggleDrawer}
                  >
                    ${buttonLabel}
                  </button>
                `
              : html`
                  <a
                    className="of-archive-btn"
                    href=${item.pageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open Source
                  </a>
                `}
          </div>
        </div>

        ${!isInspectable && !item.directLinks && drawerOpen && html`
          <div className="of-archive-drawer">
            ${drawerStatus === 'loading' && html`
              <div className="of-archive-empty">
                <span className="of-archive-spinner"></span> Loading files...
              </div>
            `}

            ${drawerStatus !== 'loading' && drawerError && html`
              <div className="of-archive-empty">${drawerError}</div>
            `}

            ${drawerStatus === 'loaded' && !drawerError && files.length === 0 && html`
              <div className="of-archive-empty">No direct files listed. Open the item page instead.</div>
            `}

            ${drawerStatus === 'loaded' && files.length > 0 && html`
              ${uniqueExts.length > 1 && html`
                <div className="of-archive-drawer-filters">
                  ${['all', ...uniqueExts].map(ext => html`
                    <button
                      key=${ext}
                      type="button"
                      className=${`of-archive-filter-chip ${activeExt === ext ? 'active' : ''}`}
                      onClick=${() => {
                        setActiveExt(ext);
                        setLimit(12);
                        setOpenPreviews({});
                      }}
                    >
                      ${ext === 'all' ? `All (${files.length})` : `.${ext} (${extCounts[ext]})`}
                    </button>
                  `)}
                </div>
              `}

              <div className="of-archive-drawer-rows">
                ${filteredFiles.slice(0, limit).map((file, idx) => {
                  const previewType = getPreviewType(file.ext);
                  const previewOpen = Boolean(openPreviews[idx]);
                  const sizeText = formatBytes(file.size);
                  return html`
                    <div key=${`${file.url}-${idx}`} className="of-archive-file-item">
                      <div className="of-archive-file-row">
                        <span className="of-archive-file-name" title=${file.name}>${file.name}</span>
                        <div className="of-archive-file-right">
                          ${sizeText && html`<span className="of-archive-file-size">${sizeText}</span>`}
                          ${previewType && html`
                            <button
                              type="button"
                              className="of-archive-mini-btn"
                              onClick=${() => setOpenPreviews(prev => ({ ...prev, [idx]: !prev[idx] }))}
                            >
                              ${previewOpen ? 'Close' : 'Preview'}
                            </button>
                          `}
                          <a
                            className="of-archive-dl-link"
                            href=${file.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Download
                          </a>
                        </div>
                      </div>

                      ${previewOpen && previewType && html`
                        <div className="of-archive-preview-box">
                          ${previewType === 'audio' && html`
                            <audio controls preload="none" src=${file.url}></audio>
                          `}
                          ${previewType === 'video' && html`
                            <video controls preload="metadata" src=${file.url}></video>
                          `}
                          ${previewType === 'image' && html`
                            <img src=${file.url} alt=${file.name} loading="lazy" />
                          `}
                        </div>
                      `}
                    </div>
                  `;
                })}

                ${filteredFiles.length > limit && html`
                  <button
                    type="button"
                    className="of-archive-text-btn"
                    onClick=${() => setLimit(filteredFiles.length)}
                  >
                    Show all ${filteredFiles.length} files
                  </button>
                `}
              </div>
            `}
          </div>
        `}
      </article>
    `;
  }

  function useArchiveSearch() {
    const [rawQuery, setRawQuery] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [activeCat, setActiveCat] = useState('all');
    const [activeSource, setActiveSource] = useState('all');
    const [sort, setSort] = useState('relevance');
    const [page, setPage] = useState(1);
    const [items, setItems] = useState([]);
    const [hasMore, setHasMore] = useState(false);
    const [isSearching, setIsSearching] = useState(false);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [errorText, setErrorText] = useState('');
    const [notice, setNotice] = useState(null);
    const [history, setHistory] = useState(loadHistory);

    const abortRef = useRef(null);
    const searchIdRef = useRef(0);
    const manualCatRef = useRef(false);
    const metaRef = useRef({ rawQuery: '', searchQuery: '', activeCat: 'all', sort: 'relevance', page: 1 });

    useEffect(() => {
      return () => {
        abortRef.current?.abort();
      };
    }, []);

    const executeServerSearch = useCallback(async ({ query, catParam, sortKey, pageNum, append }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const searchId = ++searchIdRef.current;

      if (!append) {
        setItems([]);
        setActiveSource('all');
        setErrorText('');
        setNotice(null);
        setHasMore(false);
        setIsSearching(true);
      } else {
        setIsLoadingMore(true);
      }

      try {
        const params = new URLSearchParams({
          q: query,
          cat: catParam,
          sort: sortKey,
          page: String(pageNum)
        });
        const res = await fetch(`/api/search?${params.toString()}`, { signal: controller.signal });
        const data = await res.json().catch(() => null);

        if (controller.signal.aborted || searchId !== searchIdRef.current) return;
        if (!res.ok || !data) {
          throw new Error(data?.error || 'Search failed');
        }

        const resolvedCat = CATEGORIES[data.activeCat] ? data.activeCat : 'all';
        setRawQuery(data.query || query);
        setSearchQuery(data.cleanQuery || query);
        setActiveCat(resolvedCat);
        metaRef.current = {
          rawQuery: data.query || query,
          searchQuery: data.cleanQuery || query,
          activeCat: resolvedCat,
          sort: sortKey,
          page: pageNum
        };

        if (!append) {
          if (data.suggestion) {
            setNotice({ prefix: 'Did you mean: ', actionLabel: data.suggestion, query: data.suggestion });
          }
          setItems(Array.isArray(data.items) ? data.items : []);
          syncUrlParams(data.query || query, resolvedCat, sortKey);
          setHistory(persistHistory(data.query || query, resolvedCat));
        } else {
          setItems(prev => {
            const seen = new Set(prev.map(i => `${i.source}:${i.id}`));
            const fresh = (data.items || []).filter(i => !seen.has(`${i.source}:${i.id}`));
            return [...prev, ...fresh];
          });
        }

        setHasMore(Boolean(data.hasMore));
      } catch (err) {
        if (err.name === 'AbortError' || searchId !== searchIdRef.current) return;
        if (!append) {
          setErrorText('Search lookup timed out or could not reach the server. Please try again.');
        }
      } finally {
        if (!controller.signal.aborted && searchId === searchIdRef.current) {
          setIsSearching(false);
          setIsLoadingMore(false);
        }
      }
    }, []);

    const search = useCallback(async (rawInput, forcedCat = null, forcedSort = null) => {
      const query = (rawInput || '').trim();
      if (!query) return;

      const sortKey = forcedSort && SORT_LABELS[forcedSort] ? forcedSort : metaRef.current.sort;
      if (forcedSort && SORT_LABELS[forcedSort]) setSort(sortKey);

      const catParam =
        forcedCat && CATEGORIES[forcedCat]
          ? forcedCat
          : manualCatRef.current && CATEGORIES[metaRef.current.activeCat]
          ? metaRef.current.activeCat
          : 'auto';

      setRawQuery(query);
      setPage(1);
      await executeServerSearch({ query, catParam, sortKey, pageNum: 1, append: false });
    }, [executeServerSearch]);

    const selectCategory = useCallback((catId) => {
      if (!CATEGORIES[catId]) return;
      if (catId === metaRef.current.activeCat && metaRef.current.rawQuery) return;

      manualCatRef.current = catId !== 'all';
      setActiveCat(catId);
      setActiveSource('all');
      setPage(1);
      metaRef.current = { ...metaRef.current, activeCat: catId, page: 1 };

      if (metaRef.current.rawQuery) {
        executeServerSearch({
          query: metaRef.current.rawQuery,
          catParam: catId,
          sortKey: metaRef.current.sort,
          pageNum: 1,
          append: false
        });
      }
    }, [executeServerSearch]);

    const changeSort = useCallback((sortKey) => {
      if (!SORT_LABELS[sortKey] || sortKey === metaRef.current.sort) return;
      setSort(sortKey);
      setPage(1);
      metaRef.current = { ...metaRef.current, sort: sortKey, page: 1 };

      if (metaRef.current.rawQuery) {
        executeServerSearch({
          query: metaRef.current.rawQuery,
          catParam: metaRef.current.activeCat || 'all',
          sortKey,
          pageNum: 1,
          append: false
        });
      }
    }, [executeServerSearch]);

    const loadMore = useCallback(() => {
      if (!metaRef.current.rawQuery || isLoadingMore) return;
      const nextPage = metaRef.current.page + 1;
      setPage(nextPage);
      metaRef.current.page = nextPage;

      executeServerSearch({
        query: metaRef.current.rawQuery,
        catParam: metaRef.current.activeCat || 'all',
        sortKey: metaRef.current.sort,
        pageNum: nextPage,
        append: true
      });
    }, [executeServerSearch, isLoadingMore]);

    const reset = useCallback(() => {
      abortRef.current?.abort();
      abortRef.current = null;
      searchIdRef.current += 1;
      manualCatRef.current = false;
      metaRef.current = { rawQuery: '', searchQuery: '', activeCat: 'all', sort: metaRef.current.sort, page: 1 };
      setRawQuery('');
      setSearchQuery('');
      setActiveCat('all');
      setActiveSource('all');
      setPage(1);
      setItems([]);
      setHasMore(false);
      setIsSearching(false);
      setIsLoadingMore(false);
      setErrorText('');
      setNotice(null);
      syncUrlParams('', 'all', metaRef.current.sort);
    }, []);

    const clearHistory = useCallback(() => {
      try {
        localStorage.removeItem(STORAGE_HISTORY);
      } catch {}
      setHistory([]);
    }, []);

    return {
      isActive: Boolean(rawQuery) || isSearching,
      rawQuery,
      searchQuery,
      activeCat,
      activeSource,
      setActiveSource,
      sort,
      items,
      hasMore,
      isSearching,
      isLoadingMore,
      errorText,
      notice,
      history,
      search,
      selectCategory,
      changeCategory: selectCategory,
      changeSort,
      loadMore,
      reset,
      clearHistory
    };
  }

  function ArchiveResultsView({ archive, onRunSuggestion, onInspectMediaUrl, activeInspectUrl }) {
    const [sortOpen, setSortOpen] = useState(false);
    const sortDropdownRef = useRef(null);

    useEffect(() => {
      const onDocClick = e => {
        if (sortDropdownRef.current && !sortDropdownRef.current.contains(e.target)) {
          setSortOpen(false);
        }
      };
      const onEsc = e => {
        if (e.key === 'Escape') setSortOpen(false);
      };
      document.addEventListener('click', onDocClick);
      document.addEventListener('keydown', onEsc);
      return () => {
        document.removeEventListener('click', onDocClick);
        document.removeEventListener('keydown', onEsc);
      };
    }, []);

    if (!archive.isActive) return null;

    const sourceCounts = {};
    archive.items.forEach(item => {
      sourceCounts[item.source] = (sourceCounts[item.source] || 0) + 1;
    });
    const sources = Object.keys(sourceCounts);

    const visibleItems =
      archive.activeSource === 'all'
        ? archive.items
        : archive.items.filter(i => i.source === archive.activeSource);

    return html`
      <div className="of-archive-wrap">
        ${archive.notice && html`
          <div className="of-archive-notice" aria-live="polite">
            <span>${archive.notice.prefix}</span>
            ${archive.notice.actionLabel && html`
              <button
                type="button"
                className="of-archive-notice-action"
                onClick=${() => onRunSuggestion(archive.notice.query)}
              >
                ${archive.notice.actionLabel}
              </button>
            `}
          </div>
        `}

        <section className="of-archive-panel" aria-live="polite">
          <div className="of-archive-panel-header">
            <span className="of-archive-count">
              ${archive.isSearching
                ? 'Searching...'
                : archive.errorText
                ? 'Offline'
                : html`<strong>${visibleItems.length}</strong> ${visibleItems.length === 1 ? 'result found' : 'results found'}`}
            </span>

            <div className="of-archive-sort" ref=${sortDropdownRef}>
              <button
                type="button"
                className="of-archive-sort-btn"
                aria-haspopup="listbox"
                aria-expanded=${String(sortOpen)}
                onClick=${e => {
                  e.stopPropagation();
                  setSortOpen(v => !v);
                }}
              >
                <span>${SORT_LABELS[archive.sort] || 'Relevance'}</span>
                <svg className="of-archive-sort-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="6 9 12 15 18 9"></polyline>
                </svg>
              </button>

              <ul className=${`of-archive-sort-menu ${sortOpen ? 'open' : ''}`} role="listbox" aria-label="Sort results">
                ${Object.entries(SORT_LABELS).map(([key, label]) => html`
                  <li key=${key} role="none">
                    <button
                      type="button"
                      className="of-archive-sort-option"
                      role="option"
                      aria-selected=${String(archive.sort === key)}
                      onClick=${() => {
                        setSortOpen(false);
                        archive.changeSort(key);
                      }}
                    >
                      <span>${label}</span>
                      <svg className="of-archive-sort-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="20 6 9 17 4 12"></polyline>
                      </svg>
                    </button>
                  </li>
                `)}
              </ul>
            </div>
          </div>

          ${!archive.isSearching && sources.length > 1 && html`
            <div className="of-archive-source-filters" role="group" aria-label="Filter by source">
              <button
                type="button"
                className=${`of-archive-source-chip ${archive.activeSource === 'all' ? 'active' : ''}`}
                onClick=${() => archive.setActiveSource('all')}
              >
                All sources (${archive.items.length})
              </button>
              ${sources.map(src => {
                const info = SOURCE_META[src] || { label: src };
                return html`
                  <button
                    key=${src}
                    type="button"
                    className=${`of-archive-source-chip ${archive.activeSource === src ? 'active' : ''}`}
                    onClick=${() => archive.setActiveSource(src)}
                  >
                    ${info.label} (${sourceCounts[src]})
                  </button>
                `;
              })}
            </div>
          `}

          <div className="of-archive-list">
            ${archive.isSearching && html`
              <div className="of-archive-empty">
                <span className="of-archive-spinner"></span> Searching across global sources...
              </div>
            `}

            ${!archive.isSearching && archive.errorText && html`
              <div className="of-archive-empty">${archive.errorText}</div>
            `}

            ${!archive.isSearching && !archive.errorText && visibleItems.length === 0 && html`
              <div className="of-archive-empty">
                No downloadable matches found for this query. Try a shorter title, check spelling, or switch categories above.
              </div>
            `}

            ${!archive.isSearching && visibleItems.map(item => html`
              <${ArchiveCard}
                key=${`${item.source}:${item.id}`}
                item=${item}
                activeCat=${archive.activeCat}
                searchQuery=${archive.searchQuery}
                onInspectMediaUrl=${onInspectMediaUrl}
                activeInspectUrl=${activeInspectUrl}
              />
            `)}
          </div>

          ${!archive.isSearching && archive.hasMore && archive.activeSource === 'all' && html`
            <div className="of-archive-load-more">
              <button
                type="button"
                className="of-archive-load-more-btn"
                disabled=${archive.isLoadingMore}
                onClick=${archive.loadMore}
              >
                ${archive.isLoadingMore ? 'Loading...' : 'Load more results'}
              </button>
            </div>
          `}
        </section>
      </div>
    `;
  }

  function ArchiveRecentSearches({ history, onSelect, onClear }) {
    if (!Array.isArray(history) || history.length === 0) return null;

    return html`
      <section className="of-archive-recent" aria-label="Recent searches">
        <div className="of-archive-recent-header">
          <span>Recent searches</span>
          <button type="button" className="of-archive-text-btn" onClick=${onClear}>
            Clear
          </button>
        </div>
        <div className="of-archive-recent-chips">
          ${history.map(item => {
            const cat = CATEGORIES[item.cat] || CATEGORIES.all;
            return html`
              <button
                key=${item.q}
                type="button"
                className="of-archive-recent-chip"
                onClick=${() => onSelect(item.q)}
              >
                <span>${item.q}</span>
                <small>${cat.name}</small>
              </button>
            `;
          })}
        </div>
      </section>
    `;
  }

  window.OpenFetchArchive = {
    CATEGORIES,
    SORT_LABELS,
    useArchiveSearch,
    ArchiveCategoryBar,
    ArchiveResultsView,
    ArchiveRecentSearches
  };
})();