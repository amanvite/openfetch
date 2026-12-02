const { BROWSER_UA } = require('../config');
const { LruCache } = require('../utils/cache');
const { formatDuration, decodeHtmlEntities } = require('../utils/format');
const { normalizeText, parseSearchQuery } = require('../utils/query-parser');
const { rankSearchResults } = require('../utils/ranker');
const { runYtDlp } = require('./binaries.service');

const searchCache = new LruCache(200, 5 * 60 * 1000);
const filesCache = new LruCache(300, 15 * 60 * 1000);

const WIKI_TIMEOUT_MS = 2200;
const SOURCE_TIMEOUT_MS = 4800;
const YTDLP_SEARCH_TIMEOUT_MS = 7500;
const IA_FIRST_PAGE_ROWS = 24;
const IA_NEXT_PAGE_ROWS = 15;

const CATEGORIES = {
  all: { id: 'all', name: 'All', iaType: '', zenodoType: '', exts: [] },
  ebook: { id: 'ebook', name: 'Books', iaType: 'texts', zenodoType: 'publication', exts: ['pdf', 'epub', 'mobi', 'cbz', 'cbr', 'djvu'] },
  papers: { id: 'papers', name: 'Papers', iaType: 'texts', zenodoType: 'publication', exts: ['pdf'] },
  video: { id: 'video', name: 'Video', iaType: 'movies', zenodoType: 'video', exts: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'ogv'] },
  audio: { id: 'audio', name: 'Music', iaType: 'audio', zenodoType: '', exts: ['mp3', 'flac', 'wav', 'm4a', 'ogg'] },
  software: { id: 'software', name: 'Software', iaType: 'software', zenodoType: 'software', exts: ['zip', '7z', 'rar', 'iso', 'exe', 'dmg', 'apk'] },
  picture: { id: 'picture', name: 'Images', iaType: 'image', zenodoType: 'image', exts: ['jpg', 'png', 'webp', 'svg', 'gif'] }
};

const IA_TO_CAT = {
  texts: 'ebook',
  movies: 'video',
  audio: 'audio',
  etree: 'audio',
  software: 'software',
  image: 'picture'
};

const SKIP_FILE_REGEX = /\.(xml|sqlite|torrent|json|log|sha1|md5|txt\.gz|html\.gz|mrc|vtt|srt\.gz)$/i;
const SKIP_NAME_REGEX = /(^|\/).*(\.thumbs\/|__ia_thumb|_meta\.|_files\.|_scandata|_djvu|_abbyy|_hocr|_chocr|_daisy|_jp2\.zip|_marc|_lcpdf|_encrypted|itemimage)/i;
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg']);

function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  const val = n / Math.pow(1024, i);
  return `${val >= 10 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

async function fetchJson(url, timeoutMs = SOURCE_TIMEOUT_MS, headers = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
      ...headers
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) return null;
  return res.json().catch(() => null);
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

async function queryWikipedia(query) {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=1&srinfo=suggestion&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=4&prop=description|extracts&exintro=1&explaintext=1&exsentences=1&format=json&formatversion=2`;
    const data = await fetchJson(url, WIKI_TIMEOUT_MS);
    if (!data) return { detectedCat: null, suggestion: null };

    const pages = (data?.query?.pages || []).sort((a, b) => (a.index || 99) - (b.index || 99));
    const normQuery = normalizeText(query);
    const hasExactTitle = pages.some(p => {
      const nt = normalizeText(p.title);
      return nt === normQuery || nt.startsWith(`${normQuery} `);
    });

    let suggestion = data?.query?.searchinfo?.suggestion || null;
    if (hasExactTitle || (suggestion && normalizeText(suggestion) === normQuery)) {
      suggestion = null;
    }

    if (pages.length && isDisambiguationPage(pages[0])) {
      return { detectedCat: null, suggestion };
    }

    let detectedCat = null;
    for (const page of pages) {
      if (isDisambiguationPage(page)) continue;
      const cat = classifyWikiText(page.description) || classifyWikiText(page.extract);
      if (cat) {
        detectedCat = cat;
        break;
      }
    }

    return { detectedCat, suggestion };
  } catch {
    return { detectedCat: null, suggestion: null };
  }
}

async function fetchYtDlpSearch(prefix, sourceKey, query, limit = 8) {
  try {
    const raw = await runYtDlp(
      [
        '--flat-playlist',
        '--dump-single-json',
        '--no-warnings',
        '--no-check-certificates',
        '--skip-download',
        `${prefix}${limit}:${query}`
      ],
      YTDLP_SEARCH_TIMEOUT_MS
    );
    const data = JSON.parse(raw);
    const entries = Array.isArray(data?.entries) ? data.entries : [];

    return entries
      .map(entry => {
        const rawUrl = entry.webpage_url || entry.url || '';
        let pageUrl = '';
        if (/^https?:\/\//i.test(rawUrl)) {
          pageUrl = rawUrl;
        } else if (sourceKey === 'youtube' && entry.id) {
          pageUrl = `https://www.youtube.com/watch?v=${entry.id}`;
        }
        if (!pageUrl) return null;

        const thumb =
          entry.thumbnails?.[entry.thumbnails.length - 1]?.url ||
          entry.thumbnail ||
          (sourceKey === 'youtube' && entry.id ? `https://i.ytimg.com/vi/${entry.id}/hqdefault.jpg` : '');

        const dur = formatDuration(entry.duration);
        const views = Number(entry.view_count) || 0;
        const statParts = [];
        if (dur) statParts.push(dur);
        if (views > 0) statParts.push(`${views.toLocaleString()} views`);

        return {
          source: sourceKey,
          id: entry.id || pageUrl,
          title: decodeHtmlEntities(entry.title || 'Untitled media'),
          creator: entry.channel || entry.uploader || '',
          year: entry.upload_date ? String(entry.upload_date).slice(0, 4) : '',
          popScore: views,
          stat: statParts.join(' · '),
          thumb,
          pageUrl,
          downloadMode: 'inspect'
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function fetchDailymotion(query, sortKey) {
  try {
    const sortParam = sortKey === 'newest' ? 'recent' : sortKey === 'popular' ? 'visited' : 'relevance';
    const url = `https://api.dailymotion.com/videos?search=${encodeURIComponent(query)}&fields=id,title,url,thumbnail_240_url,duration,views_total,owner.screenname,created_time&sort=${sortParam}&limit=6`;
    const data = await fetchJson(url);
    return (data?.list || []).map(v => {
      const dur = formatDuration(v.duration);
      const views = Number(v.views_total) || 0;
      const year = v.created_time ? String(new Date(v.created_time * 1000).getUTCFullYear()) : '';
      return {
        source: 'dailymotion',
        id: v.id,
        title: decodeHtmlEntities(v.title || 'Dailymotion video'),
        creator: v['owner.screenname'] || '',
        year,
        popScore: views,
        stat: [dur, views > 0 ? `${views.toLocaleString()} views` : ''].filter(Boolean).join(' · '),
        thumb: v.thumbnail_240_url || '',
        pageUrl: v.url || `https://www.dailymotion.com/video/${v.id}`,
        downloadMode: 'inspect'
      };
    });
  } catch {
    return [];
  }
}

async function fetchPeerTube(query, sortKey) {
  try {
    const sortParam = sortKey === 'newest' ? '-publishedAt' : sortKey === 'popular' ? '-views' : '-match';
    const url = `https://sepiasearch.org/api/v1/search/videos?search=${encodeURIComponent(query)}&count=6&sort=${encodeURIComponent(sortParam)}&nsfw=false`;
    const data = await fetchJson(url);
    return (data?.data || [])
      .filter(v => v?.url)
      .map(v => {
        const dur = formatDuration(v.duration);
        const views = Number(v.views) || 0;
        return {
          source: 'peertube',
          id: v.uuid || v.url,
          title: decodeHtmlEntities(v.name || 'PeerTube video'),
          creator: v.channel?.displayName || v.account?.displayName || '',
          year: v.publishedAt ? String(v.publishedAt).slice(0, 4) : '',
          popScore: views,
          stat: [dur, views > 0 ? `${views.toLocaleString()} views` : ''].filter(Boolean).join(' · '),
          thumb: v.thumbnailUrl || '',
          pageUrl: v.url,
          downloadMode: 'inspect'
        };
      });
  } catch {
    return [];
  }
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

async function fetchArchive(query, iaType, page, options = {}) {
  const { mode = 'title', librivoxOnly = false, rows = IA_FIRST_PAGE_ROWS, sortKey = 'relevance' } = options;
  const expr = buildArchiveQuery(query, mode);
  if (!expr) return { items: [], hasMore: false };

  const qParts = [expr, 'NOT access-restricted-item:true'];
  if (iaType) qParts.push(`mediatype:${iaType}`);
  if (librivoxOnly) qParts.push('collection:librivoxaudio');

  const sortParam =
    sortKey === 'newest'
      ? '&sort[]=date+desc'
      : sortKey === 'popular'
      ? '&sort[]=downloads+desc'
      : '';

  const url =
    `https://archive.org/advancedsearch.php?q=${encodeURIComponent(qParts.join(' AND '))}` +
    `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year&fl[]=mediatype&fl[]=downloads&fl[]=collection` +
    `${sortParam}&rows=${rows}&page=${page}&output=json`;

  const data = await fetchJson(url);
  if (!data) return { items: [], hasMore: false };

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
      drawerType: 'archive',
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

async function fetchArchiveSmart(query, iaType, page, options = {}) {
  const { librivoxOnly = false, sortKey = 'relevance', fallbackMode = false } = options;
  const tokens = normalizeText(query).split(' ').filter(Boolean);
  const rows = page === 1 ? IA_FIRST_PAGE_ROWS : IA_NEXT_PAGE_ROWS;

  if (page === 1) {
    if (tokens.length >= 2) {
      const [phraseRes, titleRes] = await Promise.all([
        fetchArchive(query, iaType, 1, { mode: 'phrase', librivoxOnly, rows: 16, sortKey }),
        fetchArchive(query, iaType, 1, { mode: 'title', librivoxOnly, rows, sortKey })
      ]);
      const combined = [...phraseRes.items, ...titleRes.items];
      if (combined.length > 0) {
        return { items: combined, hasMore: titleRes.hasMore || phraseRes.hasMore, usedBroad: false };
      }
    } else {
      const strict = await fetchArchive(query, iaType, 1, { mode: 'title', librivoxOnly, rows, sortKey });
      if (strict.items.length > 0) return { ...strict, usedBroad: false };
    }

    const broad = await fetchArchive(query, iaType, 1, { mode: 'broad', librivoxOnly, rows, sortKey });
    return { ...broad, usedBroad: true };
  }

  const next = await fetchArchive(query, iaType, page, {
    mode: fallbackMode ? 'broad' : 'title',
    librivoxOnly,
    rows,
    sortKey
  });
  return { ...next, usedBroad: fallbackMode };
}

async function fetchOpenLibrary(query) {
  try {
    const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&fields=key,title,author_name,first_publish_year,cover_i,ia,ebook_access&limit=10`;
    const data = await fetchJson(url);
    return (data?.docs || [])
      .filter(doc => doc.ebook_access === 'public' && Array.isArray(doc.ia) && doc.ia.length > 0)
      .slice(0, 6)
      .map(doc => ({
        source: 'openlibrary',
        id: doc.ia[0],
        iaId: doc.ia[0],
        drawerType: 'archive',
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

async function fetchGutendex(query) {
  try {
    const data = await fetchJson(`https://gutendex.com/books/?search=${encodeURIComponent(query)}`);
    return (data?.results || []).slice(0, 6).map(book => {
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

async function fetchLibriVox(query) {
  try {
    const url = `https://librivox.org/api/feed/audiobooks/?title=%5E${encodeURIComponent(query)}&format=json&limit=5`;
    const data = await fetchJson(url);
    return (data?.books || [])
      .filter(b => b?.url_zip_file)
      .map(b => ({
        source: 'librivox',
        id: String(b.id),
        title: decodeHtmlEntities(b.title || 'Audiobook'),
        creator: (b.authors || []).map(a => `${a.first_name || ''} ${a.last_name || ''}`.trim()).filter(Boolean).join(', '),
        year: '',
        popScore: 300,
        stat: b.totaltime ? `${b.totaltime} audiobook` : 'Public domain audiobook',
        pageUrl: b.url_librivox || b.url_zip_file,
        directLinks: [{ label: 'ZIP Audiobook', url: b.url_zip_file }]
      }));
  } catch {
    return [];
  }
}

async function fetchOpenAlex(query, page, sortKey) {
  try {
    const sortMap = {
      popular: 'cited_by_count:desc',
      newest: 'publication_year:desc',
      relevance: 'relevance_score:desc'
    };
    const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&filter=is_oa:true&sort=${sortMap[sortKey] || 'relevance_score:desc'}&per-page=10&page=${page}`;
    const data = await fetchJson(url);
    if (!data) return { items: [], hasMore: false };

    const items = (data.results || [])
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

    return { items, hasMore: page * 10 < (data.meta?.count || 0) };
  } catch {
    return { items: [], hasMore: false };
  }
}

async function fetchArxiv(query, sortKey) {
  try {
    const isArxivId = /^\d{4}\.\d{4,5}(?:v\d+)?$/.test(query.trim());
    const searchParam = isArxivId
      ? `id_list=${encodeURIComponent(query.trim())}`
      : `search_query=all:${encodeURIComponent(query)}`;
    const sortParam = sortKey === 'newest' ? '&sortBy=submittedDate&sortOrder=descending' : '&sortBy=relevance&sortOrder=descending';
    const url = `https://export.arxiv.org/api/query?${searchParam}&start=0&max_results=8${sortParam}`;

    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS)
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];

    return entries
      .map(block => {
        const idRaw = (block.match(/<id>([\s\S]*?)<\/id>/i)?.[1] || '').trim();
        const titleRaw = (block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
        const published = (block.match(/<published>([\s\S]*?)<\/published>/i)?.[1] || '').trim();
        const authors = [...block.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)]
          .slice(0, 3)
          .map(m => decodeHtmlEntities(m[1].trim()));

        if (!idRaw || !titleRaw) return null;
        const absUrl = idRaw.replace(/^http:\/\//i, 'https://');
        const pdfUrl = absUrl.includes('/abs/') ? `${absUrl.replace('/abs/', '/pdf/')}.pdf` : absUrl;

        return {
          source: 'arxiv',
          id: absUrl,
          title: decodeHtmlEntities(titleRaw),
          creator: authors.join(', '),
          year: published.slice(0, 4),
          popScore: 400,
          stat: 'arXiv Preprint',
          pageUrl: absUrl,
          directLinks: [{ label: 'Direct PDF', url: pdfUrl }]
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function fetchEuropePmc(query) {
  try {
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(`${query} AND OPEN_ACCESS:y`)}&format=json&pageSize=6`;
    const data = await fetchJson(url);
    return (data?.resultList?.result || [])
      .filter(r => r.pmcid)
      .map(r => ({
        source: 'europepmc',
        id: r.pmcid,
        title: decodeHtmlEntities(r.title || 'Open Access Article'),
        creator: r.authorString || '',
        year: r.pubYear || '',
        popScore: Number(r.citedByCount) || 0,
        stat: r.citedByCount ? `${Number(r.citedByCount).toLocaleString()} citations` : 'Open Access',
        pageUrl: `https://europepmc.org/article/PMC/${encodeURIComponent(r.pmcid)}`,
        directLinks: [
          {
            label: 'Direct PDF',
            url: `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${encodeURIComponent(r.pmcid)}&blobtype=pdf`
          }
        ]
      }));
  } catch {
    return [];
  }
}

async function fetchZenodo(query, zenodoType, sortKey) {
  try {
    const sortParam = sortKey === 'newest' ? 'mostrecent' : 'bestmatch';
    const typeParam = zenodoType ? `&type=${encodeURIComponent(zenodoType)}` : '';
    const url = `https://zenodo.org/api/records?q=${encodeURIComponent(query)}&access_status=open${typeParam}&sort=${sortParam}&size=8`;
    const data = await fetchJson(url);
    return (data?.hits?.hits || [])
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

async function fetchGitHub(query, sortKey) {
  try {
    const sortParam = sortKey === 'newest' ? '&sort=updated' : sortKey === 'popular' ? '&sort=stars' : '';
    const data = await fetchJson(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}${sortParam}&per_page=7`,
      SOURCE_TIMEOUT_MS,
      { Accept: 'application/vnd.github+json' }
    );
    return (data?.items || []).map(repo => ({
      source: 'github',
      id: repo.full_name,
      drawerType: 'github',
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

async function fetchGitLab(query) {
  try {
    const data = await fetchJson(
      `https://gitlab.com/api/v4/projects?search=${encodeURIComponent(query)}&order_by=star_count&sort=desc&per_page=5&visibility=public`
    );
    return (Array.isArray(data) ? data : []).map(repo => ({
      source: 'gitlab',
      id: String(repo.id),
      drawerType: 'gitlab',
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

async function fetchFDroid(query) {
  try {
    const data = await fetchJson(`https://search.f-droid.org/api/search_apps?q=${encodeURIComponent(query)}`);
    return (data?.apps || []).slice(0, 6).map(app => {
      const idMatch = (app.url || '').match(/\/packages\/([^/]+)/i);
      const appId = idMatch ? idMatch[1] : null;
      return {
        source: 'fdroid',
        id: appId || app.url,
        drawerType: appId ? 'fdroid' : null,
        title: app.name || appId || 'Android App',
        creator: app.summary || 'Open-source Android APK',
        year: '',
        popScore: 350,
        stat: 'Android APK',
        thumb: app.icon || '',
        pageUrl: app.url
      };
    });
  } catch {
    return [];
  }
}

async function fetchOpenverse(query, kind = 'images') {
  try {
    const endpoint = kind === 'audio' ? 'audio' : 'images';
    const url = `https://api.openverse.org/v1/${endpoint}/?q=${encodeURIComponent(query)}&page_size=7`;
    const data = await fetchJson(url);
    return (data?.results || [])
      .filter(r => r?.url)
      .map(r => ({
        source: 'openverse',
        id: r.id || r.url,
        title: r.title || 'Open-licensed media',
        creator: r.creator || r.source || '',
        year: '',
        popScore: 250,
        stat: [
          r.width && r.height ? `${r.width}x${r.height}` : '',
          r.duration ? formatDuration(Math.round(r.duration / 1000)) : '',
          r.license ? `CC ${String(r.license).toUpperCase()}` : ''
        ].filter(Boolean).join(' · '),
        thumb: r.thumbnail || (kind === 'images' ? r.url : ''),
        pageUrl: r.foreign_landing_url || r.url,
        directLinks: [{ label: kind === 'audio' ? 'Direct Audio' : 'Direct Image', url: r.url }]
      }));
  } catch {
    return [];
  }
}

async function fetchNasa(query, mediaType = 'image') {
  try {
    const url = `https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=${encodeURIComponent(mediaType)}&page_size=6`;
    const data = await fetchJson(url);
    return (data?.collection?.items || [])
      .map(entry => {
        const meta = entry.data?.[0];
        if (!meta?.nasa_id) return null;
        return {
          source: 'nasa',
          id: meta.nasa_id,
          drawerType: 'nasa',
          title: meta.title || meta.nasa_id,
          creator: meta.center || 'NASA',
          year: (meta.date_created || '').slice(0, 4),
          popScore: 300,
          stat: `NASA ${meta.media_type || mediaType}`,
          thumb: entry.links?.[0]?.href || '',
          pageUrl: `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id)}`
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function fetchCommons(query, mediaKind) {
  try {
    const filetypeClause =
      mediaKind === 'video'
        ? ' filetype:video'
        : mediaKind === 'audio'
        ? ' filetype:audio'
        : ' filetype:bitmap|drawing';
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query + filetypeClause)}&gsrlimit=6&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=160&format=json&formatversion=2`;
    const data = await fetchJson(url);
    const pages = (data?.query?.pages || []).sort((a, b) => (a.index || 99) - (b.index || 99));

    return pages
      .filter(p => p.imageinfo?.[0]?.url)
      .map(p => {
        const info = p.imageinfo[0];
        const cleanName = p.title.replace(/^File:/, '');
        const ext = (cleanName.split('.').pop() || '').toLowerCase();
        const label =
          mediaKind === 'video'
            ? 'Direct Video'
            : mediaKind === 'audio'
            ? 'Direct Audio'
            : 'Direct Image';
        return {
          source: 'commons',
          id: p.title,
          title: cleanName,
          creator: info.width && info.height ? `${info.width} x ${info.height} px` : (info.mime || ''),
          year: formatFileSize(info.size),
          popScore: 220,
          stat: '',
          thumb: info.thumburl || (IMAGE_EXTS.has(ext) ? info.url : ''),
          pageUrl: info.descriptionurl || info.url,
          directLinks: [{ label, url: info.url }]
        };
      });
  } catch {
    return [];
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

async function runMetaSearch({ query, cat = 'auto', sort = 'relevance', page = 1 }) {
  const parsed = parseSearchQuery(query);
  if (!parsed.cleanQuery) {
    return {
      query: '',
      cleanQuery: '',
      activeCat: 'all',
      suggestion: null,
      items: [],
      hasMore: false
    };
  }

  const pageNum = Math.max(1, Number(page) || 1);
  const sortKey = ['relevance', 'popular', 'newest'].includes(sort) ? sort : 'relevance';
  const cacheKey = `${parsed.original.toLowerCase()}|${cat}|${sortKey}|${pageNum}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  let activeCat = CATEGORIES[cat] ? cat : null;
  let suggestion = null;

  if (!activeCat) {
    const wikiRes = await queryWikipedia(parsed.titleQuery);
    suggestion = wikiRes.suggestion;
    activeCat = parsed.detectedCat || wikiRes.detectedCat || 'all';
  }

  const catObj = CATEGORIES[activeCat] || CATEGORIES.all;
  const q = parsed.cleanQuery;
  let items = [];
  let hasMore = false;

  if (pageNum > 1) {
    if (catObj.id === 'papers') {
      const oa = await fetchOpenAlex(q, pageNum, sortKey);
      items = oa.items;
      hasMore = oa.hasMore;
    } else {
      const ia = await fetchArchiveSmart(q, catObj.iaType, pageNum, { sortKey });
      items = ia.items;
      hasMore = ia.hasMore;
    }

    const ranked = rankSearchResults(items, parsed, catObj.id, sortKey, true);
    const payload = {
      query: parsed.original,
      cleanQuery: parsed.cleanQuery,
      activeCat: catObj.id,
      suggestion,
      items: ranked,
      hasMore
    };
    searchCache.set(cacheKey, payload);
    return payload;
  }

  const jobs = [];
  let iaJobIndex = -1;
  let oaJobIndex = -1;

  if (catObj.id === 'video') {
    jobs.push(fetchYtDlpSearch('ytsearch', 'youtube', parsed.original, 8));
    jobs.push(fetchDailymotion(q, sortKey));
    jobs.push(fetchPeerTube(q, sortKey));
    iaJobIndex = jobs.push(fetchArchiveSmart(q, 'movies', 1, { sortKey })) - 1;
    jobs.push(fetchCommons(q, 'video'));
    jobs.push(fetchNasa(q, 'video'));
    jobs.push(fetchZenodo(q, 'video', sortKey));
  } else if (catObj.id === 'audio') {
    jobs.push(fetchYtDlpSearch('ytsearch', 'youtube', parsed.original, 7));
    jobs.push(fetchYtDlpSearch('scsearch', 'soundcloud', q, 6));
    iaJobIndex = jobs.push(fetchArchiveSmart(q, 'audio', 1, { sortKey, librivoxOnly: parsed.isAudiobook })) - 1;
    jobs.push(fetchLibriVox(parsed.titleQuery));
    jobs.push(fetchOpenverse(q, 'audio'));
    jobs.push(fetchCommons(q, 'audio'));
  } else if (catObj.id === 'ebook') {
    iaJobIndex = jobs.push(fetchArchiveSmart(q, 'texts', 1, { sortKey })) - 1;
    jobs.push(fetchOpenLibrary(q));
    jobs.push(fetchGutendex(q));
    jobs.push(fetchZenodo(q, 'publication', sortKey));
    jobs.push(fetchLibriVox(parsed.titleQuery));
  } else if (catObj.id === 'papers') {
    oaJobIndex = jobs.push(fetchOpenAlex(q, 1, sortKey)) - 1;
    jobs.push(fetchArxiv(q, sortKey));
    jobs.push(fetchEuropePmc(q));
    jobs.push(fetchZenodo(q, 'publication', sortKey));
    iaJobIndex = jobs.push(fetchArchiveSmart(q, 'texts', 1, { sortKey })) - 1;
  } else if (catObj.id === 'software') {
    jobs.push(fetchGitHub(q, sortKey));
    jobs.push(fetchGitLab(q));
    jobs.push(fetchFDroid(q));
    iaJobIndex = jobs.push(fetchArchiveSmart(q, 'software', 1, { sortKey })) - 1;
    jobs.push(fetchZenodo(q, 'software', sortKey));
  } else if (catObj.id === 'picture') {
    jobs.push(fetchOpenverse(q, 'images'));
    jobs.push(fetchCommons(q, 'image'));
    jobs.push(fetchNasa(q, 'image'));
    iaJobIndex = jobs.push(fetchArchiveSmart(q, 'image', 1, { sortKey })) - 1;
    jobs.push(fetchZenodo(q, 'image', sortKey));
  } else {
    jobs.push(fetchYtDlpSearch('ytsearch', 'youtube', parsed.original, 6));
    iaJobIndex = jobs.push(fetchArchiveSmart(q, '', 1, { sortKey })) - 1;
    jobs.push(fetchOpenLibrary(q));
    jobs.push(fetchGutendex(q));
    oaJobIndex = jobs.push(fetchOpenAlex(q, 1, sortKey)) - 1;
    jobs.push(fetchArxiv(q, sortKey));
    jobs.push(fetchGitHub(q, sortKey));
    jobs.push(fetchZenodo(q, '', sortKey));
    jobs.push(fetchOpenverse(q, 'images'));
  }

  const settled = await Promise.allSettled(jobs);
  const collected = [];

  settled.forEach((res, idx) => {
    if (res.status !== 'fulfilled' || !res.value) return;
    if (idx === iaJobIndex || idx === oaJobIndex) {
      collected.push(...(res.value.items || []));
      if (res.value.hasMore) hasMore = true;
    } else if (Array.isArray(res.value)) {
      collected.push(...res.value);
    }
  });

  if (collected.length === 0 && catObj.iaType) {
    const broad = await fetchArchiveSmart(q, '', 1, { sortKey });
    collected.push(...broad.items);
    hasMore = broad.hasMore;
  }

  let effectiveCat = catObj.id;
  if (cat === 'auto' && effectiveCat === 'all' && iaJobIndex >= 0 && settled[iaJobIndex]?.status === 'fulfilled') {
    const inferred = detectFromArchiveDocs(settled[iaJobIndex].value?.items || []);
    if (inferred !== 'all') effectiveCat = inferred;
  }

  const ranked = rankSearchResults(collected, parsed, effectiveCat, sortKey, false);

  const payload = {
    query: parsed.original,
    cleanQuery: parsed.cleanQuery,
    activeCat: effectiveCat,
    suggestion,
    items: ranked,
    hasMore
  };

  searchCache.set(cacheKey, payload);
  return payload;
}

async function resolveItemFiles({ source, id, cat = 'all', query = '' }) {
  const safeId = String(id || '').trim();
  if (!safeId) return [];

  const cacheKey = `${source}:${safeId}:${cat}`;
  const cached = filesCache.get(cacheKey);
  if (cached) return cached;

  let files = [];

  if (source === 'archive') {
    const data = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(safeId)}/files`, 6000);
    const rawFiles = Array.isArray(data?.result) ? data.result : [];
    const preferredExts = (CATEGORIES[cat] || CATEGORIES.all).exts;
    const queryTokens = normalizeText(query).split(' ').filter(t => t.length >= 2);

    files = rawFiles
      .filter(f => f?.name && !SKIP_FILE_REGEX.test(f.name) && !SKIP_NAME_REGEX.test(f.name))
      .map(f => {
        const ext = (f.name.split('.').pop() || '').toLowerCase();
        const normName = normalizeText(f.name);
        const nameHits = queryTokens.reduce((acc, tok) => acc + (normName.includes(tok) ? 1 : 0), 0);
        const extScore = preferredExts.includes(ext) ? 4 : (f.source === 'original' ? 1 : 0);
        const safePath = f.name.split('/').map(encodeURIComponent).join('/');
        return {
          name: f.name,
          ext,
          size: Number(f.size) || 0,
          _score: extScore * 2 + nameHits,
          url: `https://archive.org/download/${encodeURIComponent(safeId)}/${safePath}`
        };
      })
      .sort((a, b) => b._score - a._score || b.size - a.size)
      .map(({ _score, ...clean }) => clean);
  } else if (source === 'github') {
    if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(safeId)) return [];
    const release = await fetchJson(
      `https://api.github.com/repos/${safeId}/releases/latest`,
      5000,
      { Accept: 'application/vnd.github+json' }
    );
    if (release) {
      const assets = release.assets || [];
      files = assets.length
        ? assets.slice(0, 25).map(a => ({
            name: a.name,
            ext: (a.name.split('.').pop() || '').toLowerCase(),
            size: a.size || 0,
            url: a.browser_download_url
          }))
        : [{ name: `${release.tag_name || 'Latest'} source (.zip)`, ext: 'zip', size: 0, url: release.zipball_url }];
    }
  } else if (source === 'gitlab') {
    if (!/^\d+$/.test(safeId)) return [];
    const releases = await fetchJson(`https://gitlab.com/api/v4/projects/${safeId}/releases?per_page=1`, 5000);
    const latest = Array.isArray(releases) ? releases[0] : null;
    if (latest) {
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
      files = [...links, ...sources];
    }
  } else if (source === 'fdroid') {
    if (!/^[a-zA-Z0-9._-]+$/.test(safeId)) return [];
    const pkgData = await fetchJson(`https://f-droid.org/api/v1/packages/${encodeURIComponent(safeId)}`, 5000);
    const pkgs = Array.isArray(pkgData?.packages) ? pkgData.packages : [];
    files = pkgs.slice(0, 8).map(p => ({
      name: `${safeId}_v${p.versionName || p.versionCode}.apk`,
      ext: 'apk',
      size: 0,
      url: `https://f-droid.org/repo/${encodeURIComponent(safeId)}_${encodeURIComponent(p.versionCode)}.apk`
    }));
  } else if (source === 'nasa') {
    if (!/^[a-zA-Z0-9._-]+$/.test(safeId)) return [];
    const manifest = await fetchJson(`https://images-api.nasa.gov/asset/${encodeURIComponent(safeId)}`, 5000);
    const assetItems = manifest?.collection?.items || [];
    files = assetItems
      .map(a => a?.href || '')
      .filter(href => /^https?:\/\//i.test(href) && /\.(mp4|mov|webm|mp3|wav|jpg|jpeg|png)$/i.test(href) && !/~thumb\./i.test(href))
      .slice(0, 15)
      .map(href => {
        const cleanHref = href.replace(/^http:\/\//i, 'https://');
        const name = decodeURIComponent(cleanHref.split('/').pop() || 'nasa-asset');
        return {
          name,
          ext: (name.split('.').pop() || '').toLowerCase(),
          size: 0,
          url: cleanHref
        };
      });
  }

  filesCache.set(cacheKey, files);
  return files;
}

module.exports = {
  CATEGORIES,
  runMetaSearch,
  resolveItemFiles
};