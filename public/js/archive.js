(function () {
  const { useState, useEffect, useRef, useCallback } = window.React;
  const html = window.htm.bind(window.React.createElement);

  const STORAGE_HISTORY = 'openfetch_archive_history_v1';
  const MAX_HISTORY = 6;
  const IA_FIRST_PAGE_ROWS = 30;
  const IA_NEXT_PAGE_ROWS = 15;
  const WIKI_TIMEOUT_MS = 2400;
  const SOURCE_TIMEOUT_MS = 4500;

  const SORT_LABELS = {
    relevance: 'Relevance',
    popular: 'Most popular',
    newest: 'Newest'
  };

  const CATEGORIES = {
    all: { id: 'all', name: 'All', iaType: '', zenodoType: '', exts: [] },
    ebook: { id: 'ebook', name: 'Books', iaType: 'texts', zenodoType: 'publication', exts: ['pdf', 'epub', 'mobi', 'cbz', 'cbr', 'djvu'] },
    papers: { id: 'papers', name: 'Papers', iaType: 'texts', zenodoType: 'publication', exts: ['pdf'] },
    video: { id: 'video', name: 'Video', iaType: 'movies', zenodoType: 'video', exts: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'ogv'] },
    audio: { id: 'audio', name: 'Music', iaType: 'audio', zenodoType: '', exts: ['mp3', 'flac', 'wav', 'm4a', 'ogg'] },
    software: { id: 'software', name: 'Software', iaType: 'software', zenodoType: 'software', exts: ['zip', '7z', 'rar', 'iso', 'exe', 'dmg', 'apk'] },
    picture: { id: 'picture', name: 'Images', iaType: 'image', zenodoType: 'image', exts: ['jpg', 'png', 'webp', 'svg', 'gif'] }
  };

  const CAT_ORDER = ['all', 'ebook', 'papers', 'video', 'audio', 'software', 'picture'];

  const SOURCE_META = {
    archive: { cls: '', label: 'Internet Archive' },
    librivox: { cls: 'librivox', label: 'LibriVox' },
    openlibrary: { cls: 'openlibrary', label: 'Open Library' },
    gutenberg: { cls: 'gutenberg', label: 'Project Gutenberg' },
    zenodo: { cls: 'zenodo', label: 'Zenodo' },
    openalex: { cls: 'openalex', label: 'OpenAlex' },
    github: { cls: 'github', label: 'GitHub Releases' },
    gitlab: { cls: 'gitlab', label: 'GitLab' },
    commons: { cls: 'commons', label: 'Wikimedia Commons' }
  };

  const IA_TO_CAT = {
    texts: 'ebook',
    movies: 'video',
    audio: 'audio',
    etree: 'audio',
    software: 'software',
    image: 'picture'
  };

  const AUDIO_PREVIEW_EXTS = new Set(['mp3', 'ogg', 'wav', 'm4a', 'flac']);
  const VIDEO_PREVIEW_EXTS = new Set(['mp4', 'webm', 'ogv']);
  const IMAGE_PREVIEW_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg']);

  const INTENT_STRIP_REGEX = /\b(full\s+movie|movie|film|web\s+series|tv\s+series|book|ebook|pdf|epub|mobi|audiobook|mp3|flac|song|download|free|software|installer|paper|research\s+paper)\b/gi;
  const SKIP_FILE_REGEX = /\.(xml|sqlite|torrent|json|log|sha1|md5|txt\.gz|html\.gz|mrc|vtt|srt\.gz)$/i;
  const SKIP_NAME_REGEX = /(^|\/).*(\.thumbs\/|__ia_thumb|_meta\.|_files\.|_scandata|_djvu|_abbyy|_hocr|_chocr|_daisy|_jp2\.zip|_marc|_lcpdf|_encrypted|itemimage)/i;

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
    const val = n / Math.pow(1024, i);
    return `${val >= 10 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
  }

  function normalizePlain(str) {
    return (str || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function fetchWithTimeout(url, ms, parentSignal, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    const abortFromParent = () => controller.abort();
    if (parentSignal) parentSignal.addEventListener('abort', abortFromParent, { once: true });

    return fetch(url, { ...options, signal: controller.signal }).finally(() => {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', abortFromParent);
    });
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

  function stripIntentWords(rawQuery) {
    const stripped = rawQuery.replace(INTENT_STRIP_REGEX, ' ').replace(/\s+/g, ' ').trim();
    return stripped.length >= 2 ? stripped : rawQuery.trim();
  }

  function detectFromKeywords(rawQuery) {
    const q = rawQuery.toLowerCase();
    if (/\b(audiobook|librivox)\b/.test(q)) return { cat: 'audio', audiobook: true };
    if (/\b(paper|research paper|journal|thesis|dissertation|arxiv|doi|preprint|study|clinical trial|whitepaper)\b/.test(q)) return { cat: 'papers' };
    if (/\b(mp3|flac|wav|ogg|m4a|aac|song|album|soundtrack|ost|podcast|discography|remix|lyrics)\b/.test(q)) return { cat: 'audio' };
    if (/\b(pdf|epub|mobi|cbz|cbr|djvu|book|ebook|novel|manga|manhwa|comic|textbook|edition|handbook|manual)\b/.test(q)) return { cat: 'ebook' };
    if (/\b(mkv|mp4|avi|mov|1080p|720p|4k|2160p|bluray|webrip|web-dl|movie|film|season|episode|s\d{1,2}e\d{1,2}|series|anime|documentary)\b/.test(q)) return { cat: 'video' };
    if (/\b(exe|apk|dmg|iso|zip|7z|rar|msi|deb|appimage|software|installer|portable|firmware|rom|emulator|driver|game|plugin|v\d+\.\d+)\b/.test(q)) return { cat: 'software' };
    if (/\b(png|jpg|jpeg|webp|svg|psd|gif|wallpaper|wallpapers|icon|icons|vector|sprite|texture|mockup|photo|transparent)\b/.test(q)) return { cat: 'picture' };
    return null;
  }

  function isDisambiguationPage(page) {
    const desc = (page.description || '').toLowerCase();
    const ext = (page.extract || '').toLowerCase();
    return (
      desc.includes('topics referred to by the same term') ||
      desc.includes('disambiguation') ||
      ext.includes('may refer to:')
    );
  }

  function classifyWikiText(text) {
    const t = (text || '').toLowerCase();
    if (!t) return null;

    if (/\b(video game|role-playing game|first-person shooter|software|media player|web browser|operating system|mobile app|application|computer program|text editor|code editor|ide|game engine|emulator|open-source|freeware|utility)\b/.test(t)) return 'software';
    if (/\b(scientific paper|academic journal|research paper|theorem|hypothesis|algorithm|machine learning|neural network)\b/.test(t)) return 'papers';
    if (/\b(book|novel|novella|non-fiction|self-help|textbook|memoir|biography|autobiography|comic book|manga|manhwa|graphic novel|anthology|poetry collection|encyclopedia|treatise|written by)\b/.test(t)) return 'ebook';
    if (/\b(film|movie|television series|tv series|television show|miniseries|animated series|anime series|sitcom|documentary|web series|motion picture|directed by)\b/.test(t)) return 'video';
    if (/\b(song|single|studio album|album|extended play|mixtape|soundtrack|symphony|podcast|discography|musical composition|band|singer|rapper|musician|composer)\b/.test(t)) return 'audio';
    if (/\b(painting|photograph|artwork|mural|poster|illustration)\b/.test(t)) return 'picture';
    return null;
  }

  async function queryWikipedia(query, signal) {
    try {
      const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=1&srinfo=suggestion&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=4&prop=description|extracts&exintro=1&explaintext=1&exsentences=1&format=json&formatversion=2&origin=*`;
      const res = await fetchWithTimeout(url, WIKI_TIMEOUT_MS, signal);
      if (!res.ok) return { detected: null, suggestion: null };
      const data = await res.json();

      const pages = (data?.query?.pages || []).sort((a, b) => (a.index || 99) - (b.index || 99));
      const normQuery = normalizePlain(query);
      const hasExactTitle = pages.some(p => {
        const nt = normalizePlain(p.title);
        return nt === normQuery || nt.startsWith(normQuery + ' ');
      });

      let suggestion = data?.query?.searchinfo?.suggestion || null;
      if (hasExactTitle || (suggestion && normalizePlain(suggestion) === normQuery)) {
        suggestion = null;
      }

      if (pages.length && isDisambiguationPage(pages[0])) {
        return { detected: null, suggestion };
      }

      let detected = null;
      for (const page of pages) {
        if (isDisambiguationPage(page)) continue;
        const cat = classifyWikiText(page.description) || classifyWikiText(page.extract);
        if (cat) {
          detected = { cat };
          break;
        }
      }

      return { detected, suggestion };
    } catch {
      return { detected: null, suggestion: null };
    }
  }

  function detectFromArchiveDocs(docs) {
    const counts = {};
    docs.forEach(doc => {
      const mapped = IA_TO_CAT[doc.mediatype];
      if (mapped) counts[mapped] = (counts[mapped] || 0) + 1;
    });
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : 'all';
  }

  function scoreItem(item, query, rawQuery, catId) {
    const normQ = normalizePlain(query);
    const compactQ = normQ.replace(/\s+/g, '');
    const tokens = normQ.split(' ').filter(Boolean);

    const normT = normalizePlain(item.title);
    const compactT = normT.replace(/\s+/g, '');
    const titleWords = normT.split(' ').filter(Boolean);

    let score = 0;
    let tier = 0;

    if (!tokens.length) return { score: 0, tier: 0 };

    if (normT === normQ || (compactQ.length >= 3 && compactT === compactQ)) {
      score += 1000;
      tier = 3;
    } else if (
      normT.startsWith(normQ + ' ') ||
      (compactQ.length >= 4 && compactT.startsWith(compactQ))
    ) {
      score += 820;
      tier = 3;
    } else if (
      ` ${normT} `.includes(` ${normQ} `) ||
      (compactQ.length >= 4 && compactT.includes(compactQ))
    ) {
      score += 620;
      tier = 3;
    } else {
      let searchFrom = 0;
      let inOrder = true;
      let totalGap = 0;
      let firstPos = -1;

      for (const tok of tokens) {
        const idx = titleWords.indexOf(tok, searchFrom);
        if (idx === -1) {
          inOrder = false;
          break;
        }
        if (firstPos === -1) firstPos = idx;
        else totalGap += idx - searchFrom;
        searchFrom = idx + 1;
      }

      if (inOrder) {
        if (totalGap === 0) {
          score += 560;
          tier = 3;
        } else if (totalGap <= 1) {
          score += 240;
          tier = 2;
        } else if (totalGap <= 3) {
          score += 130;
          tier = 1;
        } else {
          score += 45;
          tier = 1;
        }
        if (firstPos === 0) score += 40;
      } else {
        const matched = tokens.filter(t => titleWords.includes(t)).length;
        if (matched === tokens.length) {
          score += 25;
          tier = 1;
        } else {
          score += matched * 8;
          tier = 0;
        }
      }
    }

    score -= Math.min(35, Math.max(0, titleWords.length - tokens.length) * 2.5);

    const lowerTitle = (item.title || '').toLowerCase();
    if (/\b(watch and download|free download|blogspot\.com|porn|xxx)\b/.test(lowerTitle)) {
      score -= 140;
    }

    if (catId === 'video') {
      if (/\b(1080p|720p|2160p|4k|bluray|blu-ray|bdrip|web-dl|hdrip|full movie)\b/.test(lowerTitle)) {
        score += 75;
      }
      const askedForClip = /\b(song|trailer|teaser|clip|scene|promo|review|reaction)\b/.test((rawQuery || '').toLowerCase());
      if (!askedForClip && /\b(video song|trailer|teaser|promo|lyrical|review|reaction)\b/.test(lowerTitle)) {
        score -= 90;
      }
    } else if (catId === 'ebook') {
      if (/\b(pdf|epub|complete|edition|unabridged)\b/.test(lowerTitle)) score += 30;
      if (item.source === 'gutenberg' || item.source === 'openlibrary') score += 20;
    } else if (catId === 'software') {
      if (item.source === 'github' || item.source === 'gitlab') score += 35;
    }

    const pop = Number(item.popScore) || 0;
    if (pop > 0) {
      score += Math.min(45, Math.log10(pop + 1) * 9);
    }

    return { score, tier };
  }

  function rankAndCleanItems(items, query, rawQuery, catId, sortKey, skipStrictFilter = false) {
    const scored = items.map(item => {
      const r = scoreItem(item, query, rawQuery, catId);
      return { ...item, _score: r.score, _tier: r.tier };
    });

    let filtered = scored;
    if (!skipStrictFilter) {
      const wordCount = normalizePlain(query).split(' ').filter(Boolean).length;
      const strongCount = scored.filter(i => i._tier >= 3).length;
      if (wordCount >= 2 && strongCount >= 3) {
        filtered = scored.filter(i => i._tier >= 2);
      }
    }

    if (sortKey === 'popular') {
      filtered.sort((a, b) => (b.popScore || 0) - (a.popScore || 0) || b._score - a._score);
    } else if (sortKey === 'newest') {
      filtered.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0) || b._score - a._score);
    } else {
      filtered.sort((a, b) => b._score - a._score);
    }

    return filtered;
  }

  function deduplicateItems(items) {
    const seen = new Set();
    return items.filter(item => {
      const key = item.iaId ? `ia:${item.iaId}` : `${item.source}:${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function buildArchiveQuery(query, mode) {
    const cleaned = query.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').trim();
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    if (!tokens.length) return '';

    const phrase = tokens.join(' ');
    const compact = tokens.join('');

    if (mode === 'phrase' && tokens.length > 1) {
      return `(title:("${phrase}")^10 OR title:(${compact}*)^8)`;
    }

    if (mode === 'title') {
      if (tokens.length === 1) return `title:(${tokens[0]})`;
      const allInTitle = tokens.map(t => `title:(${t})`).join(' AND ');
      return `(title:("${phrase}")^12 OR title:(${compact}*)^9 OR (${allInTitle}))`;
    }

    if (tokens.length === 1) {
      return `(title:(${tokens[0]})^4 OR subject:(${tokens[0]})^2 OR ${tokens[0]})`;
    }
    return `(title:("${phrase}")^10 OR "${phrase}"^4 OR (${tokens.join(' AND ')}))`;
  }

  function getArchiveSortParam(sortKey) {
    if (sortKey === 'newest') return '&sort[]=date+desc';
    if (sortKey === 'popular') return '&sort[]=downloads+desc';
    return '';
  }

  async function fetchArchive(query, iaType, page, signal, options = {}) {
    const { mode = 'title', librivoxOnly = false, rows = IA_FIRST_PAGE_ROWS, sortKey = 'relevance' } = options;
    const expr = buildArchiveQuery(query, mode);
    if (!expr) return { items: [], hasMore: false };

    const qParts = [expr, 'NOT access-restricted-item:true'];
    if (iaType) qParts.push(`mediatype:${iaType}`);
    if (librivoxOnly) qParts.push('collection:librivoxaudio');

    const url =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(qParts.join(' AND '))}` +
      `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year&fl[]=mediatype&fl[]=downloads&fl[]=collection` +
      `${getArchiveSortParam(sortKey)}&rows=${rows}&page=${page}&output=json`;

    const res = await fetch(url, { signal });
    if (!res.ok) return { items: [], hasMore: false };
    const data = await res.json();
    const docs = data?.response?.docs || [];
    const numFound = Number(data?.response?.numFound) || 0;

    const items = docs.map(doc => {
      const cols = Array.isArray(doc.collection) ? doc.collection : [doc.collection];
      const isLibriVox = cols.includes('librivoxaudio');
      const dlCount = Number(doc.downloads) || 0;
      return {
        source: isLibriVox ? 'librivox' : 'archive',
        id: doc.identifier,
        iaId: doc.identifier,
        mediatype: doc.mediatype || '',
        title: Array.isArray(doc.title) ? doc.title[0] : (doc.title || doc.identifier),
        creator: Array.isArray(doc.creator) ? doc.creator[0] : (doc.creator || ''),
        year: doc.year || '',
        popScore: dlCount,
        stat: dlCount > 0 ? `${dlCount.toLocaleString()} views` : '',
        thumb: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
        pageUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`
      };
    });

    return { items, hasMore: page * rows < numFound };
  }

  async function fetchArchiveSmart(query, iaType, page, signal, options = {}) {
    const { librivoxOnly = false, sortKey = 'relevance', fallbackMode = false } = options;
    const tokens = normalizePlain(query).split(' ').filter(Boolean);
    const rows = page === 1 ? IA_FIRST_PAGE_ROWS : IA_NEXT_PAGE_ROWS;

    if (page === 1) {
      if (tokens.length >= 2) {
        const [phraseRes, titleRes] = await Promise.all([
          fetchArchive(query, iaType, 1, signal, { mode: 'phrase', librivoxOnly, rows: 20, sortKey }),
          fetchArchive(query, iaType, 1, signal, { mode: 'title', librivoxOnly, rows, sortKey })
        ]);
        const combined = [...phraseRes.items, ...titleRes.items];
        if (combined.length > 0) {
          return { items: combined, hasMore: titleRes.hasMore || phraseRes.hasMore, usedBroad: false };
        }
      } else {
        const strict = await fetchArchive(query, iaType, 1, signal, { mode: 'title', librivoxOnly, rows, sortKey });
        if (strict.items.length > 0) {
          return { ...strict, usedBroad: false };
        }
      }

      const broad = await fetchArchive(query, iaType, 1, signal, { mode: 'broad', librivoxOnly, rows, sortKey });
      return { ...broad, usedBroad: true };
    }

    const next = await fetchArchive(query, iaType, page, signal, {
      mode: fallbackMode ? 'broad' : 'title',
      librivoxOnly,
      rows,
      sortKey
    });
    return { ...next, usedBroad: fallbackMode };
  }

  async function fetchOpenLibrary(query, signal) {
    try {
      const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&fields=key,title,author_name,first_publish_year,cover_i,ia,ebook_access&limit=10`;
      const res = await fetchWithTimeout(url, SOURCE_TIMEOUT_MS, signal);
      if (!res.ok) return [];
      const data = await res.json();
      return (data.docs || [])
        .filter(doc => doc.ebook_access === 'public' && Array.isArray(doc.ia) && doc.ia.length > 0)
        .slice(0, 6)
        .map(doc => ({
          source: 'openlibrary',
          id: doc.ia[0],
          iaId: doc.ia[0],
          title: doc.title || 'Untitled book',
          creator: (doc.author_name || []).slice(0, 2).join(', '),
          year: doc.first_publish_year || '',
          popScore: 500,
          stat: 'Open edition',
          thumb: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : '',
          pageUrl: `https://openlibrary.org${doc.key}`
        }));
    } catch {
      return [];
    }
  }

  async function fetchZenodo(query, zenodoType, sortKey, signal) {
    try {
      const sortParam = sortKey === 'newest' ? 'mostrecent' : 'bestmatch';
      const typeParam = zenodoType ? `&type=${encodeURIComponent(zenodoType)}` : '';
      const url = `https://zenodo.org/api/records?q=${encodeURIComponent(query)}&access_status=open${typeParam}&sort=${sortParam}&size=8`;
      const res = await fetchWithTimeout(url, SOURCE_TIMEOUT_MS, signal);
      if (!res.ok) return [];
      const data = await res.json();
      const hits = data?.hits?.hits || [];

      return hits
        .filter(h => Array.isArray(h.files) && h.files.length > 0)
        .map(h => {
          const md = h.metadata || {};
          const creators = (md.creators || []).slice(0, 2).map(c => c.name).filter(Boolean).join(', ');
          const year = (md.publication_date || '').slice(0, 4);
          const files = h.files.map(f => ({
            name: f.key,
            ext: (f.key.split('.').pop() || '').toLowerCase(),
            size: f.size,
            url: f.links?.self || `https://zenodo.org/api/records/${h.id}/files/${encodeURIComponent(f.key)}/content`
          }));

          return {
            source: 'zenodo',
            id: String(h.id),
            title: md.title || `Zenodo Record #${h.id}`,
            creator: creators,
            year,
            popScore: Number(h.stats?.downloads) || 0,
            stat: h.stats?.downloads
              ? `${Number(h.stats.downloads).toLocaleString()} downloads`
              : `${files.length} file${files.length > 1 ? 's' : ''}`,
            pageUrl: h.links?.self_html || h.links?.html || `https://zenodo.org/records/${h.id}`,
            preloadedFiles: files
          };
        });
    } catch {
      return [];
    }
  }

  async function fetchOpenAlex(query, page, sortKey, signal) {
    try {
      const sortMap = {
        popular: 'cited_by_count:desc',
        newest: 'publication_year:desc',
        relevance: 'relevance_score:desc'
      };
      const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&filter=is_oa:true&sort=${sortMap[sortKey] || 'relevance_score:desc'}&per-page=12&page=${page}`;
      const res = await fetchWithTimeout(url, SOURCE_TIMEOUT_MS, signal);
      if (!res.ok) return { items: [], hasMore: false };
      const data = await res.json();
      const works = data.results || [];

      const items = works
        .map(work => {
          const pdfUrl = work.best_oa_location?.pdf_url || work.open_access?.oa_url || '';
          const pageUrl = work.primary_location?.landing_page_url || work.doi || pdfUrl;
          if (!pdfUrl) return null;

          const authors = (work.authorships || []).slice(0, 3).map(a => a.author?.display_name).filter(Boolean).join(', ');
          const isPdf = /\.pdf(\?|$)/i.test(pdfUrl) || Boolean(work.best_oa_location?.pdf_url);
          return {
            source: 'openalex',
            id: work.id,
            title: work.display_name || work.title || 'Untitled paper',
            creator: authors,
            year: work.publication_year || '',
            popScore: Number(work.cited_by_count) || 0,
            stat: work.cited_by_count ? `${work.cited_by_count.toLocaleString()} citations` : '',
            pageUrl: pageUrl || pdfUrl,
            directLinks: [{ label: isPdf ? 'Direct PDF' : 'Open Access', url: pdfUrl }]
          };
        })
        .filter(Boolean);

      return { items, hasMore: page * 12 < (data.meta?.count || 0) };
    } catch {
      return { items: [], hasMore: false };
    }
  }

  async function fetchGutendex(query, signal) {
    try {
      const res = await fetchWithTimeout(
        `https://gutendex.com/books/?search=${encodeURIComponent(query)}`,
        SOURCE_TIMEOUT_MS,
        signal
      );
      if (!res.ok) return [];
      const data = await res.json();
      return (data.results || []).slice(0, 5).map(book => {
        const fmts = book.formats || {};
        const links = [];
        const epub = fmts['application/epub+zip'];
        const pdf = fmts['application/pdf'];
        const htmlLink = fmts['text/html'] || fmts['text/html; charset=utf-8'];
        const txt = fmts['text/plain; charset=utf-8'] || fmts['text/plain; charset=us-ascii'];
        if (epub) links.push({ label: 'EPUB', url: epub });
        if (pdf) links.push({ label: 'PDF', url: pdf });
        if (!epub && !pdf && htmlLink) links.push({ label: 'Read HTML', url: htmlLink });
        if (txt) links.push({ label: 'TXT', url: txt });

        const authors = (book.authors || []).map(a => a.name).join(', ');
        return {
          source: 'gutenberg',
          id: String(book.id),
          title: book.title,
          creator: authors,
          year: '',
          popScore: Number(book.download_count) || 0,
          stat: book.download_count ? `${book.download_count.toLocaleString()} downloads` : '',
          thumb: fmts['image/jpeg'] || '',
          pageUrl: `https://www.gutenberg.org/ebooks/${book.id}`,
          directLinks: links.slice(0, 2)
        };
      });
    } catch {
      return [];
    }
  }

  async function fetchGitHub(query, sortKey, signal) {
    try {
      const sortParam = sortKey === 'newest' ? 'updated' : (sortKey === 'popular' ? 'stars' : '');
      const res = await fetchWithTimeout(
        `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}${sortParam ? '&sort=' + sortParam : ''}&per_page=6`,
        SOURCE_TIMEOUT_MS,
        signal,
        { headers: { Accept: 'application/vnd.github+json' } }
      );
      if (!res.ok) return [];
      const data = await res.json();
      return (data.items || []).map(repo => ({
        source: 'github',
        id: repo.full_name,
        title: repo.full_name,
        creator: repo.description || '',
        year: (repo.updated_at || '').slice(0, 4),
        popScore: Number(repo.stargazers_count) || 0,
        stat: repo.stargazers_count ? `${repo.stargazers_count.toLocaleString()} stars` : '',
        pageUrl: repo.html_url
      }));
    } catch {
      return [];
    }
  }

  async function fetchGitLab(query, signal) {
    try {
      const url = `https://gitlab.com/api/v4/projects?search=${encodeURIComponent(query)}&order_by=star_count&sort=desc&per_page=5&visibility=public`;
      const res = await fetchWithTimeout(url, SOURCE_TIMEOUT_MS, signal);
      if (!res.ok) return [];
      const data = await res.json();
      return (Array.isArray(data) ? data : []).map(repo => ({
        source: 'gitlab',
        id: String(repo.id),
        title: repo.path_with_namespace || repo.name,
        creator: repo.description || '',
        year: (repo.last_activity_at || '').slice(0, 4),
        popScore: Number(repo.star_count) || 0,
        stat: repo.star_count ? `${repo.star_count.toLocaleString()} stars` : 'Public repo',
        pageUrl: repo.web_url
      }));
    } catch {
      return [];
    }
  }

  async function fetchCommons(query, mediaKind, signal) {
    try {
      const filetypeClause =
        mediaKind === 'video'
          ? ' filetype:video'
          : mediaKind === 'audio'
          ? ' filetype:audio'
          : ' filetype:bitmap|drawing';
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query + filetypeClause)}&gsrlimit=6&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=160&format=json&formatversion=2&origin=*`;
      const res = await fetchWithTimeout(url, SOURCE_TIMEOUT_MS, signal);
      if (!res.ok) return [];
      const data = await res.json();
      const pages = (data?.query?.pages || []).sort((a, b) => (a.index || 99) - (b.index || 99));
      return pages
        .filter(p => p.imageinfo?.[0]?.url)
        .map(p => {
          const info = p.imageinfo[0];
          const cleanName = p.title.replace(/^File:/, '');
          const ext = (cleanName.split('.').pop() || '').toLowerCase();
          const label =
            mediaKind === 'video'
              ? 'Direct video'
              : mediaKind === 'audio'
              ? 'Direct audio'
              : 'Direct image';
          return {
            source: 'commons',
            id: p.title,
            title: cleanName,
            creator: info.width && info.height ? `${info.width} x ${info.height} px` : (info.mime || ''),
            year: formatBytes(info.size),
            popScore: 200,
            stat: '',
            thumb: info.thumburl || (IMAGE_PREVIEW_EXTS.has(ext) ? info.url : ''),
            pageUrl: info.descriptionurl || info.url,
            directLinks: [{ label, url: info.url }]
          };
        });
    } catch {
      return [];
    }
  }

  function getPreviewType(ext) {
    if (AUDIO_PREVIEW_EXTS.has(ext)) return 'audio';
    if (VIDEO_PREVIEW_EXTS.has(ext)) return 'video';
    if (IMAGE_PREVIEW_EXTS.has(ext)) return 'image';
    return null;
  }

  function ArchiveCard({ item, activeCat, searchQuery }) {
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

      setDrawerStatus('loading');
      setDrawerError('');
      setDrawerOpen(true);

      try {
        if (item.source === 'github') {
          const res = await fetch(`https://api.github.com/repos/${item.id}/releases/latest`, {
            headers: { Accept: 'application/vnd.github+json' }
          });
          if (!res.ok) {
            setFiles([]);
            setDrawerError('No compiled release assets found. Open the GitHub repository for source files.');
            setDrawerStatus('loaded');
            return;
          }
          const release = await res.json();
          const assets = release.assets || [];
          const mapped = assets.length
            ? assets.slice(0, 20).map(a => ({
                name: a.name,
                ext: (a.name.split('.').pop() || '').toLowerCase(),
                size: a.size,
                url: a.browser_download_url
              }))
            : [{ name: `${release.tag_name || 'Latest'} source (.zip)`, ext: 'zip', size: 0, url: release.zipball_url }];
          setFiles(mapped);
          setDrawerStatus('loaded');
        } else if (item.source === 'gitlab') {
          const res = await fetch(`https://gitlab.com/api/v4/projects/${encodeURIComponent(item.id)}/releases?per_page=1`);
          if (!res.ok) throw new Error('Failed');
          const releases = await res.json();
          const latest = Array.isArray(releases) ? releases[0] : null;
          if (!latest) {
            setFiles([]);
            setDrawerError('No published releases found. Open the GitLab project directly.');
            setDrawerStatus('loaded');
            return;
          }
          const links = (latest.assets?.links || []).map(l => ({
            name: l.name || 'Release asset',
            ext: ((l.name || '').split('.').pop() || '').toLowerCase(),
            size: 0,
            url: l.direct_asset_url || l.url
          }));
          const sources = (latest.assets?.sources || []).map(s => ({
            name: `${latest.tag_name || 'source'}.${s.format}`,
            ext: s.format,
            size: 0,
            url: s.url
          }));
          setFiles([...links, ...sources]);
          setDrawerStatus('loaded');
        } else {
          const identifier = item.iaId || item.id;
          const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}/files`);
          if (!res.ok) throw new Error('Failed');
          const data = await res.json();
          const rawFiles = Array.isArray(data.result) ? data.result : [];
          const preferredExts = (CATEGORIES[activeCat] || CATEGORIES.all).exts;
          const queryTokens = normalizePlain(searchQuery).split(' ').filter(t => t.length >= 2);

          const parsedFiles = rawFiles
            .filter(f => f?.name && !SKIP_FILE_REGEX.test(f.name) && !SKIP_NAME_REGEX.test(f.name))
            .map(f => {
              const ext = (f.name.split('.').pop() || '').toLowerCase();
              const normName = normalizePlain(f.name);
              const nameHits = queryTokens.reduce((acc, tok) => acc + (normName.includes(tok) ? 1 : 0), 0);
              const extScore = preferredExts.includes(ext) ? 4 : (f.source === 'original' ? 1 : 0);
              const safePath = f.name.split('/').map(encodeURIComponent).join('/');
              return {
                name: f.name,
                ext,
                size: f.size,
                score: extScore * 2 + nameHits,
                numSize: Number(f.size) || 0,
                url: `https://archive.org/download/${encodeURIComponent(identifier)}/${safePath}`
              };
            })
            .sort((a, b) => b.score - a.score || b.numSize - a.numSize);

          setFiles(parsedFiles);
          setDrawerStatus('loaded');
        }
      } catch {
        setDrawerStatus('error');
        setDrawerError(
          item.source === 'github'
            ? 'GitHub rate limit reached. Open the repository directly to see releases.'
            : item.source === 'gitlab'
            ? 'Could not load GitLab releases. Open the project directly.'
            : 'Could not load files. Try opening the item page directly.'
        );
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

    const buttonLabel =
      drawerStatus === 'loading'
        ? 'Loading...'
        : drawerStatus === 'error'
        ? 'Retry'
        : drawerOpen
        ? (isReleaseSource ? 'Hide release' : 'Hide files')
        : (isReleaseSource ? 'Show release' : 'Show files');

    return html`
      <article className="of-archive-card">
        <div className="of-archive-card-top">
          <div className="of-archive-card-main">
            ${item.thumb && !thumbFailed && html`
              <img
                className="of-archive-thumb"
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
            ${item.directLinks && item.directLinks.length > 0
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
              : html`
                  <button
                    type="button"
                    className="of-archive-btn"
                    disabled=${drawerStatus === 'loading'}
                    onClick=${handleToggleDrawer}
                  >
                    ${buttonLabel}
                  </button>
                `}
          </div>
        </div>

        ${!item.directLinks && drawerOpen && html`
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
              <div>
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
                      <div key=${file.url + '-' + idx} className="of-archive-file-item">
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
    const [items, setItems] = useState([]);
    const [hasMore, setHasMore] = useState(false);
    const [isSearching, setIsSearching] = useState(false);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [errorText, setErrorText] = useState('');
    const [notice, setNotice] = useState(null);
    const [history, setHistory] = useState(loadHistory);

    const abortRef = useRef(null);
    const searchIdRef = useRef(0);
    const isAudiobookRef = useRef(false);
    const iaFallbackModeRef = useRef(false);
    const iaEffectiveTypeRef = useRef('');
    const metaRef = useRef({ rawQuery: '', searchQuery: '', activeCat: 'all', sort: 'relevance', page: 1 });

    useEffect(() => {
      return () => {
        abortRef.current?.abort();
      };
    }, []);

    const fetchCategorySources = useCallback(async ({
      query,
      rawQ,
      cat,
      pageNum,
      sortKey,
      append,
      isAudiobook,
      signalOverride,
      searchIdOverride,
      prefetchedIa
    }) => {
      let signal = signalOverride;
      let searchId = searchIdOverride;

      if (!signal) {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        signal = controller.signal;
        searchId = ++searchIdRef.current;
      }

      if (!append) {
        setItems([]);
        setActiveSource('all');
        setErrorText('');
        setIsSearching(true);
        setHasMore(false);
      } else {
        setIsLoadingMore(true);
      }

      try {
        let batch = [];
        let nextHasMore = false;

        if (cat.id === 'papers') {
          iaEffectiveTypeRef.current = 'texts';
          const [oa, zen, ia] = await Promise.all([
            fetchOpenAlex(query, pageNum, sortKey, signal),
            pageNum === 1 ? fetchZenodo(query, 'publication', sortKey, signal) : Promise.resolve([]),
            pageNum === 1 ? fetchArchiveSmart(query, 'texts', 1, signal, { sortKey }) : Promise.resolve({ items: [], hasMore: false })
          ]);
          if (signal.aborted || searchId !== searchIdRef.current) return;
          batch = [...oa.items, ...zen, ...ia.items];
          nextHasMore = oa.hasMore;
        } else if (pageNum === 1) {
          iaEffectiveTypeRef.current = cat.iaType;
          const iaJob =
            prefetchedIa && !cat.iaType
              ? Promise.resolve(prefetchedIa)
              : fetchArchiveSmart(query, cat.iaType, 1, signal, { sortKey });

          const extraJobs = [];
          if (cat.id === 'ebook') {
            extraJobs.push(fetchOpenLibrary(query, signal));
            extraJobs.push(fetchGutendex(query, signal));
            extraJobs.push(fetchZenodo(query, 'publication', sortKey, signal));
          } else if (cat.id === 'video') {
            extraJobs.push(fetchCommons(query, 'video', signal));
            extraJobs.push(fetchZenodo(query, 'video', sortKey, signal));
          } else if (cat.id === 'audio') {
            extraJobs.push(fetchCommons(query, 'audio', signal));
            if (isAudiobook) {
              extraJobs.push(fetchArchiveSmart(query, 'audio', 1, signal, { librivoxOnly: true, sortKey }).then(r => r.items));
            }
          } else if (cat.id === 'software') {
            extraJobs.push(fetchGitHub(query, sortKey, signal));
            extraJobs.push(fetchGitLab(query, signal));
            extraJobs.push(fetchZenodo(query, 'software', sortKey, signal));
          } else if (cat.id === 'picture') {
            extraJobs.push(fetchCommons(query, 'image', signal));
            extraJobs.push(fetchZenodo(query, 'image', sortKey, signal));
          } else if (cat.id === 'all') {
            extraJobs.push(fetchZenodo(query, '', sortKey, signal));
            extraJobs.push(fetchOpenLibrary(query, signal));
            extraJobs.push(fetchGitHub(query, sortKey, signal));
          }

          const [iaRes, ...extras] = await Promise.all([iaJob, ...extraJobs]);
          if (signal.aborted || searchId !== searchIdRef.current) return;

          iaFallbackModeRef.current = Boolean(iaRes.usedBroad);
          batch = [...iaRes.items, ...extras.flat()];
          nextHasMore = iaRes.hasMore;

          if (!batch.length && cat.iaType) {
            iaEffectiveTypeRef.current = '';
            const broad = await fetchArchiveSmart(query, '', 1, signal, { sortKey });
            if (signal.aborted || searchId !== searchIdRef.current) return;
            iaFallbackModeRef.current = Boolean(broad.usedBroad);
            batch = broad.items;
            nextHasMore = broad.hasMore;
          }
        } else {
          const iaRes = await fetchArchiveSmart(query, iaEffectiveTypeRef.current, pageNum, signal, {
            sortKey,
            fallbackMode: iaFallbackModeRef.current
          });
          if (signal.aborted || searchId !== searchIdRef.current) return;
          batch = iaRes.items;
          nextHasMore = iaRes.hasMore;
        }

        if (append) {
          const rankedBatch = rankAndCleanItems(batch, query, rawQ, cat.id, sortKey, true);
          setItems(prev => deduplicateItems([...prev, ...rankedBatch]));
        } else {
          const unique = deduplicateItems(batch);
          setItems(rankAndCleanItems(unique, query, rawQ, cat.id, sortKey, false));
        }
        setHasMore(nextHasMore);
      } catch (err) {
        if (err.name === 'AbortError' || searchId !== searchIdRef.current) return;
        if (!append) {
          setErrorText('Live lookup timed out. Check your connection and try again.');
        }
      } finally {
        if (!signal.aborted && searchId === searchIdRef.current) {
          setIsSearching(false);
          setIsLoadingMore(false);
        }
      }
    }, []);

    const search = useCallback(async (rawInput, forcedCat = null, forcedSort = null) => {
      const query = (rawInput || '').trim();
      if (!query) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const { signal } = controller;
      const searchId = ++searchIdRef.current;

      const sortKey = forcedSort && SORT_LABELS[forcedSort] ? forcedSort : metaRef.current.sort;
      if (forcedSort && SORT_LABELS[forcedSort]) setSort(sortKey);

      setNotice(null);
      setErrorText('');
      setItems([]);
      setActiveSource('all');
      setHasMore(false);
      setIsSearching(true);
      isAudiobookRef.current = false;
      iaFallbackModeRef.current = false;

      const keywordMatch = detectFromKeywords(query);
      const cleanedQuery = keywordMatch ? stripIntentWords(query) : query;

      setRawQuery(query);
      setSearchQuery(cleanedQuery);
      metaRef.current = { ...metaRef.current, rawQuery: query, searchQuery: cleanedQuery, sort: sortKey, page: 1 };

      if (forcedCat && CATEGORIES[forcedCat]) {
        setActiveCat(forcedCat);
        metaRef.current.activeCat = forcedCat;
        syncUrlParams(query, forcedCat, sortKey);
        setHistory(persistHistory(query, forcedCat));
        await fetchCategorySources({
          query: cleanedQuery,
          rawQ: query,
          cat: CATEGORIES[forcedCat],
          pageNum: 1,
          sortKey,
          append: false,
          isAudiobook: false,
          signalOverride: signal,
          searchIdOverride: searchId
        });
        return;
      }

      const wikiRes = await queryWikipedia(cleanedQuery, signal);
      if (signal.aborted || searchId !== searchIdRef.current) return;

      if (wikiRes.suggestion && normalizePlain(wikiRes.suggestion) !== normalizePlain(cleanedQuery)) {
        setNotice({ prefix: 'Did you mean: ', actionLabel: wikiRes.suggestion, query: wikiRes.suggestion });
      }

      const detected = keywordMatch || wikiRes.detected;
      if (detected) {
        const isAudioBk = Boolean(detected.audiobook);
        isAudiobookRef.current = isAudioBk;
        setActiveCat(detected.cat);
        metaRef.current.activeCat = detected.cat;
        syncUrlParams(query, detected.cat, sortKey);
        setHistory(persistHistory(query, detected.cat));
        await fetchCategorySources({
          query: cleanedQuery,
          rawQ: query,
          cat: CATEGORIES[detected.cat],
          pageNum: 1,
          sortKey,
          append: false,
          isAudiobook: isAudioBk,
          signalOverride: signal,
          searchIdOverride: searchId
        });
        return;
      }

      try {
        const iaRes = await fetchArchiveSmart(cleanedQuery, '', 1, signal, { sortKey });
        if (signal.aborted || searchId !== searchIdRef.current) return;

        const inferredCat = detectFromArchiveDocs(iaRes.items);
        setActiveCat(inferredCat);
        metaRef.current.activeCat = inferredCat;
        syncUrlParams(query, inferredCat, sortKey);
        setHistory(persistHistory(query, inferredCat));
        await fetchCategorySources({
          query: cleanedQuery,
          rawQ: query,
          cat: CATEGORIES[inferredCat],
          pageNum: 1,
          sortKey,
          append: false,
          isAudiobook: false,
          signalOverride: signal,
          searchIdOverride: searchId,
          prefetchedIa: inferredCat === 'all' ? iaRes : null
        });
      } catch (err) {
        if (err.name === 'AbortError' || searchId !== searchIdRef.current) return;
        setErrorText('Live lookup timed out. Check your connection and try again.');
        setIsSearching(false);
      }
    }, [fetchCategorySources]);

    const changeCategory = useCallback((catId) => {
      if (!CATEGORIES[catId] || catId === metaRef.current.activeCat) return;
      setActiveCat(catId);
      setActiveSource('all');
      iaFallbackModeRef.current = false;
      metaRef.current = { ...metaRef.current, activeCat: catId, page: 1 };
      syncUrlParams(metaRef.current.rawQuery, catId, metaRef.current.sort);
      fetchCategorySources({
        query: metaRef.current.searchQuery,
        rawQ: metaRef.current.rawQuery,
        cat: CATEGORIES[catId],
        pageNum: 1,
        sortKey: metaRef.current.sort,
        append: false,
        isAudiobook: isAudiobookRef.current
      });
    }, [fetchCategorySources]);

    const changeSort = useCallback((sortKey) => {
      if (!SORT_LABELS[sortKey] || sortKey === metaRef.current.sort) return;
      setSort(sortKey);
      metaRef.current = { ...metaRef.current, sort: sortKey, page: 1 };
      syncUrlParams(metaRef.current.rawQuery, metaRef.current.activeCat, sortKey);
      if (metaRef.current.searchQuery) {
        fetchCategorySources({
          query: metaRef.current.searchQuery,
          rawQ: metaRef.current.rawQuery,
          cat: CATEGORIES[metaRef.current.activeCat] || CATEGORIES.all,
          pageNum: 1,
          sortKey,
          append: false,
          isAudiobook: isAudiobookRef.current
        });
      }
    }, [fetchCategorySources]);

    const loadMore = useCallback(() => {
      if (!metaRef.current.searchQuery || isLoadingMore) return;
      const nextPage = metaRef.current.page + 1;
      metaRef.current.page = nextPage;
      fetchCategorySources({
        query: metaRef.current.searchQuery,
        rawQ: metaRef.current.rawQuery,
        cat: CATEGORIES[metaRef.current.activeCat] || CATEGORIES.all,
        pageNum: nextPage,
        sortKey: metaRef.current.sort,
        append: true,
        isAudiobook: isAudiobookRef.current
      });
    }, [fetchCategorySources, isLoadingMore]);

    const reset = useCallback(() => {
      abortRef.current?.abort();
      abortRef.current = null;
      searchIdRef.current += 1;
      isAudiobookRef.current = false;
      iaFallbackModeRef.current = false;
      iaEffectiveTypeRef.current = '';
      metaRef.current = { rawQuery: '', searchQuery: '', activeCat: 'all', sort: metaRef.current.sort, page: 1 };
      setRawQuery('');
      setSearchQuery('');
      setActiveCat('all');
      setActiveSource('all');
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
      changeCategory,
      changeSort,
      loadMore,
      reset,
      clearHistory
    };
  }

  function ArchiveResultsView({ archive, onRunSuggestion }) {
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

        ${archive.rawQuery && html`
          <div className="of-archive-cat-bar" role="group" aria-label="Category filter">
            ${CAT_ORDER.map(id => html`
              <button
                key=${id}
                type="button"
                className=${`of-archive-cat-pill ${archive.activeCat === id ? 'active' : ''}`}
                onClick=${() => archive.changeCategory(id)}
              >
                ${CATEGORIES[id].name}
              </button>
            `)}
          </div>
        `}

        <section className="of-archive-panel" aria-live="polite">
          <div className="of-archive-panel-header">
            <span className="of-archive-count">
              ${archive.isSearching
                ? 'Searching...'
                : archive.errorText
                ? 'Offline'
                : html`<span><strong>${visibleItems.length}</strong> ${visibleItems.length === 1 ? 'result found' : 'results found'}</span>`}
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
                <span className="of-archive-spinner"></span> Searching across public repositories...
              </div>
            `}

            ${!archive.isSearching && archive.errorText && html`
              <div className="of-archive-empty">${archive.errorText}</div>
            `}

            ${!archive.isSearching && !archive.errorText && visibleItems.length === 0 && html`
              <div className="of-archive-empty">
                No open direct files found for this query. Try a shorter title, check spelling, or switch categories above.
              </div>
            `}

            ${!archive.isSearching && visibleItems.map(item => html`
              <${ArchiveCard}
                key=${`${item.source}:${item.id}`}
                item=${item}
                activeCat=${archive.activeCat}
                searchQuery=${archive.searchQuery}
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
    ArchiveResultsView,
    ArchiveRecentSearches
  };
})();