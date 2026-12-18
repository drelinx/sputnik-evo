'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const express = require('express');
const cheerio = require('cheerio');
const iconv = require('iconv-lite');
const FeedParser = require('feedparser');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

const app = express();
app.use(express.json({ limit: '25mb' }));

// Ensure runtime data directories exist
const dataDir = path.join(__dirname, 'data');
const faviconsDir = path.join(dataDir, 'favicons');
const backgroundsDir = path.join(dataDir, 'backgrounds');
const articlesDbFile = path.join(dataDir, 'articles.json');
const peapixCacheFile = path.join(dataDir, 'peapix-cache.json');
fs.mkdirSync(faviconsDir, { recursive: true });
fs.mkdirSync(backgroundsDir, { recursive: true });

//---------------------------------------------------------
// In-memory + JSON-backed Articles & Tags Store
//---------------------------------------------------------

let store = {
    articles: [],
    tags: [],
    rules: []
};

if (fs.existsSync(articlesDbFile)) {
    try {
        const parsed = JSON.parse(fs.readFileSync(articlesDbFile, 'utf8'));
        if (Array.isArray(parsed.articles) && Array.isArray(parsed.tags)) {
            store = {
                articles: parsed.articles,
                tags: parsed.tags,
                rules: Array.isArray(parsed.rules) ? parsed.rules : []
            };
        }
    } catch (err) {
        console.warn('Could not load existing articles.json, starting fresh:', err.message);
    }
}

let saveTimer = null;
function scheduleSave() {
    if (saveTimer) {
        clearTimeout(saveTimer);
    }
    saveTimer = setTimeout(() => {
        fs.writeFile(articlesDbFile, JSON.stringify(store), 'utf8', (err) => {
            if (err) {
                console.warn('Failed to persist articles.json:', err.message);
            }
        });
    }, 150);
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function purgeExpiredTrash() {
    const cutoff = Date.now() - SEVEN_DAYS_MS;
    const before = store.articles.length;
    store.articles = store.articles.filter((doc) => {
        if (doc.isDeleted && typeof doc.deletedAt === 'number' && doc.deletedAt <= cutoff) {
            return false;
        }
        return true;
    });
    if (store.articles.length !== before) {
        scheduleSave();
    }
}

purgeExpiredTrash();
setInterval(purgeExpiredTrash, 60 * 60 * 1000);

function generateId() {
    return crypto.randomBytes(8).toString('hex');
}

//---------------------------------------------------------
// Network & RSS/Atom Helpers
//---------------------------------------------------------

function normalizeFetchError(err) {
    const code = (err && (err.code || (err.cause && err.cause.code))) || '';
    if (err && err.name === 'TimeoutError') {
        return 'ETIMEDOUT';
    }
    if (err && err.name === 'AbortError') {
        return 'ETIMEDOUT';
    }
    if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'EAI_AGAIN') {
        return code;
    }
    return 'unknownError';
}

async function fetchUrlBuffer(targetUrl, timeoutMs, acceptHeader) {
    let parsedUrl;
    try {
        parsedUrl = new URL(targetUrl);
    } catch (e) {
        const err = new Error('Invalid URL');
        err.code = 'ENOTFOUND';
        throw err;
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        const err = new Error('Unsupported protocol');
        err.code = 'unknownError';
        throw err;
    }

    const timeout = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 20000;
    let response;
    try {
        response = await fetch(parsedUrl.href, {
            method: 'GET',
            redirect: 'follow',
            signal: AbortSignal.timeout(timeout),
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                'Accept': acceptHeader || 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html, */*'
            }
        });
    } catch (err) {
        const wrapped = new Error(err.message || 'Network error');
        wrapped.code = normalizeFetchError(err);
        throw wrapped;
    }

    if (response.status === 404) {
        const err = new Error('Not found');
        err.code = '404';
        throw err;
    }
    if (!response.ok) {
        const err = new Error('HTTP ' + response.status);
        err.code = 'unknownError';
        throw err;
    }

    const arrayBuf = await response.arrayBuffer();
    return Buffer.from(arrayBuf);
}

function normalizeEncoding(bodyBuf) {
    let body = bodyBuf.toString('utf8');
    let encoding;

    const xmlDeclaration = body.match(/^<\?xml .*\?>/);
    if (xmlDeclaration) {
        const encodingDeclaration = xmlDeclaration[0].match(/encoding=("|')([^"']+)("|')/);
        if (encodingDeclaration) {
            encoding = encodingDeclaration[2];
        }
    }

    if (encoding && encoding.toLowerCase() !== 'utf-8' && encoding.toLowerCase() !== 'utf8') {
        try {
            body = iconv.decode(bodyBuf, encoding);
        } catch (err) {
            // Leave UTF-8 if encoding unsupported
        }
    }

    return body;
}

function parseFeedBuffer(bodyBuf) {
    return new Promise((resolve, reject) => {
        const body = normalizeEncoding(bodyBuf);
        let meta = {};
        const articles = [];
        let settled = false;

        const stream = Readable.from([body]);
        const parser = new FeedParser();

        stream.on('error', (err) => {
            if (!settled) {
                settled = true;
                reject(err);
            }
        });

        parser.on('error', (err) => {
            if (!settled) {
                settled = true;
                reject(err);
            }
        });

        function pickAuthorString(val) {
            if (!val) {
                return '';
            }
            if (typeof val === 'string') {
                return val.trim();
            }
            if (Array.isArray(val)) {
                return val.map(pickAuthorString).filter(Boolean).join(', ').trim();
            }
            if (typeof val === 'object') {
                if (typeof val['#'] === 'string') { return val['#'].trim(); }
                if (typeof val.name === 'string') { return val.name.trim(); }
                if (val.name && typeof val.name['#'] === 'string') { return val.name['#'].trim(); }
            }
            return '';
        }

        parser.on('meta', (m) => {
            meta = {
                title: m.title,
                link: m.link,
                author: pickAuthorString(m.author)
            };
        });

        parser.on('readable', function () {
            let item;
            while ((item = this.read())) {
                const author = pickAuthorString(item.author)
                    || pickAuthorString(item['dc:creator'])
                    || pickAuthorString(item['itunes:author'])
                    || (meta && meta.author ? meta.author : '')
                    || '';
                articles.push({
                    guid: item.guid,
                    link: item.link,
                    title: item.title,
                    author: author,
                    description: item.description || item.summary || '',
                    pubDate: item.pubDate ? item.pubDate.toISOString() : null,
                    enclosures: Array.isArray(item.enclosures)
                        ? item.enclosures.map((enc) => ({ url: enc.url, type: enc.type }))
                        : []
                });
            }
        });

        parser.on('end', () => {
            if (!settled) {
                settled = true;
                resolve({ meta, articles });
            }
        });

        stream.pipe(parser);
    });
}

function findFeedUrlInHtml(html, baseUrl) {
    const $ = cheerio.load(html);
    let href = $('link[type="application/rss+xml"]').attr('href');
    if (!href) {
        href = $('link[type="application/atom+xml"]').attr('href');
    }
    if (!href) {
        href = $('link[rel="alternate"][type*="rss"]').attr('href') ||
               $('link[rel="alternate"][type*="atom"]').attr('href');
    }
    if (href) {
        try {
            return new URL(href, baseUrl).href;
        } catch (e) {
            return null;
        }
    }
    return null;
}

function discoverImageType(buf) {
    if (!buf || buf.length < 16) {
        return false;
    }
    if (buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1) {
        return 'ico';
    }
    if (buf.slice(1, 4).toString() === 'PNG') {
        return 'png';
    }
    if (buf.slice(0, 3).toString() === 'GIF') {
        return 'gif';
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
        return 'jpg';
    }
    if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') {
        return 'webp';
    }
    const head = buf.slice(0, 512).toString('utf8').trim().toLowerCase();
    if (head.includes('<svg')) {
        return 'svg';
    }
    return false;
}

function getPngDimensions(buf) {
    if (!buf || buf.length < 24 || buf.slice(1, 4).toString() !== 'PNG') {
        return null;
    }
    return {
        width: buf.readUInt32BE(16),
        height: buf.readUInt32BE(20)
    };
}

function decodeDataImageUri(uri) {
    if (!uri || typeof uri !== 'string') {
        return null;
    }
    const match = uri.trim().match(/^data:(image\/[a-z0-9.+-]+)((?:;[^,]*)*),(.*)$/i);
    if (!match) {
        return null;
    }
    try {
        const isBase64 = /(?:^|;)base64(?:$|;)/i.test(match[2] || '');
        const payload = match[3] || '';
        const buf = isBase64
            ? Buffer.from(payload, 'base64')
            : Buffer.from(decodeURIComponent(payload), 'utf8');
        if (!buf || buf.length === 0 || buf.length > 512 * 1024) {
            return null;
        }
        const imageType = discoverImageType(buf);
        return imageType ? { buf, imageType } : null;
    } catch (e) {
        return null;
    }
}

function scoreFaviconCandidate(relLower, sizesStr, hrefLower) {
    let score = 0;
    const tokens = relLower.split(/\s+/).filter(Boolean);
    if (tokens.includes('icon')) {
        score += 100;
    } else if (tokens.includes('apple-touch-icon') || tokens.includes('apple-touch-icon-precomposed')) {
        score += 75;
    } else if (tokens.includes('fluid-icon')) {
        score += 55;
    } else {
        score += 40;
    }

    if (sizesStr) {
        const sLower = sizesStr.toLowerCase().trim();
        if (sLower === 'any') {
            score += 24;
        } else {
            const m = sLower.match(/(\d+)\s*x\s*(\d+)/);
            if (m) {
                const dim = parseInt(m[1], 10);
                if (dim >= 32 && dim <= 192) {
                    score += 30;
                } else if (dim > 192) {
                    score += 18;
                } else if (dim >= 16) {
                    score += 10;
                }
            }
        }
    }

    if (/\.png(\?|$)/i.test(hrefLower)) {
        score += 15;
    } else if (/\.ico(\?|$)/i.test(hrefLower)) {
        score += 10;
    } else if (/\.svg(\?|$)/i.test(hrefLower)) {
        score += 8;
    } else if (/\.webp(\?|$)/i.test(hrefLower)) {
        score += 8;
    }

    return score;
}

function findFaviconCandidatesInHtml(siteUrl, html) {
    const $ = cheerio.load(html);
    const seen = new Set();
    const candidates = [];

    function pushCandidate(rawHref, relLower, sizesStr) {
        if (!rawHref) { return; }
        const trimmed = String(rawHref).trim();
        if (!trimmed) { return; }
        let resolved;
        if (/^data:image\//i.test(trimmed)) {
            resolved = trimmed;
        } else {
            try {
                resolved = new URL(trimmed, siteUrl).href;
            } catch (e) {
                return;
            }
            if (!/^https?:\/\//i.test(resolved)) {
                return;
            }
        }
        if (seen.has(resolved)) { return; }
        seen.add(resolved);
        candidates.push({
            url: resolved,
            score: scoreFaviconCandidate(relLower, sizesStr || '', resolved.toLowerCase())
        });
    }

    $('link[href]').each((_, el) => {
        const rel = ($(el).attr('rel') || '').toLowerCase().trim();
        if (!rel) { return; }
        const tokens = rel.split(/\s+/);
        if (tokens.includes('icon') ||
            tokens.includes('apple-touch-icon') ||
            tokens.includes('apple-touch-icon-precomposed') ||
            tokens.includes('fluid-icon')) {
            pushCandidate($(el).attr('href'), rel, $(el).attr('sizes'));
        }
    });

    $('meta[content]').each((_, el) => {
        const name = ($(el).attr('name') || '').toLowerCase().trim();
        if (name === 'msapplication-tileimage') {
            pushCandidate($(el).attr('content'), 'msapplication-tileimage', '');
        }
    });

    candidates.sort((a, b) => b.score - a.score);
    return candidates.map((c) => c.url);
}

function findFeedIconUrlsInXml(feedUrl, xmlText) {
    if (!xmlText || typeof xmlText !== 'string') {
        return [];
    }
    const $ = cheerio.load(xmlText, { xmlMode: true });
    const urls = [];
    const seen = new Set();

    function add(raw) {
        if (!raw) { return; }
        try {
            const abs = new URL(String(raw).trim(), feedUrl).href;
            if (/^https?:\/\//i.test(abs) && !seen.has(abs)) {
                seen.add(abs);
                urls.push(abs);
            }
        } catch (e) {
            // ignore
        }
    }

    add($('feed > icon').first().text());
    add($('channel > image > url').first().text());
    add($('feed > logo').first().text());
    const itunesImg = $('channel > itunes\\:image, feed > itunes\\:image').first().attr('href');
    add(itunesImg);

    return urls;
}

const GENERIC_FEED_HOSTS = new Set([
    'feeds.feedburner.com',
    'feedproxy.google.com',
    'feeds2.feedburner.com',
    'rss.app',
    'fetchrss.com',
    'feedburner.com'
]);

function getFaviconHostCandidates(siteUrl, feedUrl) {
    const hosts = [];
    const seen = new Set();

    function pushHost(rawUrl) {
        if (!rawUrl || String(rawUrl).startsWith('sample://')) { return; }
        try {
            const u = new URL(rawUrl);
            if (u.protocol !== 'http:' && u.protocol !== 'https:') { return; }
            const h = u.hostname.toLowerCase();
            if (!h || GENERIC_FEED_HOSTS.has(h)) { return; }
            if (!seen.has(h)) {
                seen.add(h);
                hosts.push({ host: h, origin: u.origin });
            }
            const stripped = h.replace(/^(feeds?|rss|www)\./, '');
            if (stripped && stripped !== h && stripped.includes('.') && !seen.has(stripped)) {
                seen.add(stripped);
                hosts.push({ host: stripped, origin: u.protocol + '//' + stripped });
            }
        } catch (e) {
            // ignore
        }
    }

    pushHost(siteUrl);
    pushHost(feedUrl);
    return hosts;
}

//---------------------------------------------------------
// Vendor & Static Routes
//---------------------------------------------------------

app.get('/bower_components/jquery/jquery.min.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'node_modules', 'jquery', 'dist', 'jquery.min.js'));
});
app.get('/bower_components/angular/angular.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'node_modules', 'angular', 'angular.js'));
});
app.get('/bower_components/angular-sanitize/angular-sanitize.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'node_modules', 'angular-sanitize', 'angular-sanitize.js'));
});
app.get('/bower_components/angular-route/angular-route.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'node_modules', 'angular-route', 'angular-route.js'));
});
app.get('/bower_components/angular-animate/angular-animate.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'node_modules', 'angular-animate', 'angular-animate.js'));
});
app.get('/bower_components/q/q.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'node_modules', 'q', 'q.js'));
});

app.use('/favicons', express.static(faviconsDir));
app.use('/backgrounds', express.static(backgroundsDir, {
    setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
    }
}));
app.use('/src/assets/images', express.static(path.join(__dirname, 'src', 'assets', 'images'), {
    setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
    }
}));
app.use(express.static(path.join(__dirname, 'app')));

//---------------------------------------------------------
// API Routes: Background Images (Peapix & Custom Upload)
//---------------------------------------------------------

const PEAPIX_COUNTRIES = new Set(['us', 'jp']);
let peapixCache = {};
if (fs.existsSync(peapixCacheFile)) {
    try {
        const parsedCache = JSON.parse(fs.readFileSync(peapixCacheFile, 'utf8'));
        if (parsedCache && typeof parsedCache === 'object') {
            peapixCache = parsedCache;
        }
    } catch (e) {
        peapixCache = {};
    }
}

function savePeapixCache() {
    fs.writeFile(peapixCacheFile, JSON.stringify(peapixCache, null, 2), 'utf8', () => {});
}

function isSafePeapixUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') {
        return false;
    }
    try {
        const u = new URL(rawUrl);
        if (u.protocol !== 'https:') {
            return false;
        }
        const host = u.hostname.toLowerCase();
        return host === 'peapix.com' || host.endsWith('.peapix.com');
    } catch (e) {
        return false;
    }
}

function extractPeapixId(entry) {
    if (entry && typeof entry.pageUrl === 'string') {
        const m = entry.pageUrl.match(/\/bing\/(\d+)/i) || entry.pageUrl.match(/\/(\d+)(?:[/?#]|$)/);
        if (m && m[1]) {
            return m[1];
        }
    }
    if (entry && typeof entry.fullUrl === 'string') {
        const m2 = entry.fullUrl.match(/\/([a-z0-9]+)(?:_\d+)?\.(?:jpg|jpeg|png|webp)/i);
        if (m2 && m2[1]) {
            return m2[1];
        }
    }
    return '';
}

function getPeapixRegionDate(country) {
    try {
        const tz = country === 'jp' ? 'Asia/Tokyo' : 'America/Los_Angeles';
        const formatted = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date());
        if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
            return formatted;
        }
    } catch (e) {
        // Fallback to UTC date string
    }
    return new Date().toISOString().slice(0, 10);
}

app.get('/api/background/peapix', async (req, res) => {
    const rawCountry = String((req.query && req.query.country) || 'us').toLowerCase().trim();
    const country = PEAPIX_COUNTRIES.has(rawCountry) ? rawCountry : 'us';
    const force = req.query && (req.query.force === '1' || req.query.force === 'true');
    const regionDate = getPeapixRegionDate(country);
    const cacheKey = `${country}_${regionDate}`;

    if (!force && peapixCache[cacheKey] && peapixCache[cacheKey].id && peapixCache[cacheKey].fullUrl) {
        return res.json(Object.assign({ ok: true, cached: true }, peapixCache[cacheKey]));
    }

    try {
        const apiUrl = `https://peapix.com/bing/feed?country=${encodeURIComponent(country)}&n=1`;
        const response = await fetch(apiUrl, {
            method: 'GET',
            headers: {
                'Accept': 'application/json',
                'User-Agent': 'SputnikEvo/1.99b'
            },
            signal: AbortSignal.timeout(12000)
        });
        if (!response.ok) {
            return res.status(502).json({ error: 'Peapix service returned status ' + response.status });
        }
        const payload = await response.json();
        const first = Array.isArray(payload) && payload.length > 0 ? payload[0] : null;
        if (!first) {
            return res.status(502).json({ error: 'Peapix returned an empty feed' });
        }
        const fullUrl = isSafePeapixUrl(first.fullUrl)
            ? first.fullUrl
            : (isSafePeapixUrl(first.imageUrl) ? first.imageUrl : '');
        const thumbUrl = isSafePeapixUrl(first.thumbUrl) ? first.thumbUrl : fullUrl;
        const pageUrl = isSafePeapixUrl(first.pageUrl) ? first.pageUrl : '';
        const imageId = extractPeapixId(first);
        const itemDate = (typeof first.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(first.date))
            ? first.date
            : regionDate;

        if (!fullUrl || !imageId) {
            return res.status(502).json({ error: 'Peapix response missing image URL or ID' });
        }

        const record = {
            id: imageId,
            date: itemDate,
            country: country,
            title: String(first.title || '').slice(0, 300),
            copyright: String(first.copyright || '').slice(0, 300),
            fullUrl: fullUrl,
            thumbUrl: thumbUrl,
            pageUrl: pageUrl
        };
        peapixCache[cacheKey] = record;
        peapixCache[`${country}_${itemDate}`] = record;
        savePeapixCache();
        return res.json(Object.assign({ ok: true, cached: false }, record));
    } catch (err) {
        if (peapixCache[cacheKey] && peapixCache[cacheKey].fullUrl) {
            return res.json(Object.assign({ ok: true, cached: true }, peapixCache[cacheKey]));
        }
        return res.status(502).json({ error: 'Could not reach Peapix API' });
    }
});

function detectImageSignature(buf, declaredSubType) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) {
        return null;
    }
    if (declaredSubType === 'jpeg' && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return 'jpg';
    }
    if (declaredSubType === 'png' && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        return 'png';
    }
    if (declaredSubType === 'gif' && buf.slice(0, 4).toString('ascii') === 'GIF8') {
        return 'gif';
    }
    if (declaredSubType === 'webp' && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
        return 'webp';
    }
    return null;
}

app.post('/api/background/upload', (req, res) => {
    const dataUrl = req.body && typeof req.body.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
    const match = dataUrl.match(/^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) {
        return res.status(400).json({ error: 'Unsupported image format. Please choose a JPG, PNG, WebP, or GIF image.' });
    }
    const declaredSubType = match[1].toLowerCase();
    const rawBase64 = match[2].replace(/\s+/g, '');
    const buffer = Buffer.from(rawBase64, 'base64');
    const MAX_BYTES = 8 * 1024 * 1024;
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
        return res.status(400).json({ error: 'Image must be smaller than 8 MB.' });
    }
    const ext = detectImageSignature(buffer, declaredSubType);
    if (!ext) {
        return res.status(400).json({ error: 'Invalid image file data.' });
    }

    const fileName = `custom-${crypto.randomBytes(8).toString('hex')}.${ext}`;
    const destPath = path.resolve(backgroundsDir, fileName);
    if (!destPath.startsWith(backgroundsDir + path.sep)) {
        return res.status(400).json({ error: 'Invalid destination path.' });
    }

    try {
        for (const existing of fs.readdirSync(backgroundsDir)) {
            if (existing.startsWith('custom-')) {
                const oldPath = path.resolve(backgroundsDir, existing);
                if (oldPath.startsWith(backgroundsDir + path.sep)) {
                    fs.unlinkSync(oldPath);
                }
            }
        }
        fs.writeFileSync(destPath, buffer);
        return res.json({ ok: true, url: `/backgrounds/${fileName}` });
    } catch (err) {
        return res.status(500).json({ error: 'Failed to store uploaded background image.' });
    }
});

//---------------------------------------------------------
// API Routes: Feed Fetching, Parsing, Scouting & Favicons
//---------------------------------------------------------

app.post('/api/net/fetch', async (req, res) => {
    const { url, timeout } = req.body || {};
    if (!url || typeof url !== 'string') {
        return res.status(400).json({ code: 'unknownError' });
    }
    try {
        const buf = await fetchUrlBuffer(url, timeout);
        res.json({ base64: buf.toString('base64') });
    } catch (err) {
        res.status(502).json({ code: err.code || 'unknownError' });
    }
});

app.post('/api/feed/parse', async (req, res) => {
    const { base64 } = req.body || {};
    if (!base64 || typeof base64 !== 'string') {
        return res.status(400).json({ error: 'Missing feed buffer' });
    }
    try {
        const buf = Buffer.from(base64, 'base64');
        const result = await parseFeedBuffer(buf);
        res.json(result);
    } catch (err) {
        res.status(422).json({ error: err.message || 'Parse error' });
    }
});

app.post('/api/feed/scout', async (req, res) => {
    let targetUrl = (req.body && req.body.url) ? String(req.body.url).trim() : '';
    if (!targetUrl) {
        return res.status(400).json({ code: 'noFeed' });
    }
    if (!targetUrl.match(/^https?:\/\//i)) {
        targetUrl = 'http://' + targetUrl;
    }

    try {
        const buf = await fetchUrlBuffer(targetUrl, 15000);
        try {
            const parsed = await parseFeedBuffer(buf);
            return res.json({
                feedUrl: targetUrl,
                title: (parsed && parsed.meta && parsed.meta.title) ? String(parsed.meta.title).trim() : '',
                siteUrl: (parsed && parsed.meta && parsed.meta.link) ? String(parsed.meta.link).trim() : ''
            });
        } catch (parseErr) {
            const foundUrl = findFeedUrlInHtml(buf.toString('utf8'), targetUrl);
            if (!foundUrl) {
                return res.status(400).json({ code: 'noFeed' });
            }
            const feedBuf = await fetchUrlBuffer(foundUrl, 15000);
            try {
                const parsed = await parseFeedBuffer(feedBuf);
                return res.json({
                    feedUrl: foundUrl,
                    title: (parsed && parsed.meta && parsed.meta.title) ? String(parsed.meta.title).trim() : '',
                    siteUrl: (parsed && parsed.meta && parsed.meta.link) ? String(parsed.meta.link).trim() : ''
                });
            } catch (e2) {
                return res.status(400).json({ code: 'noFeed' });
            }
        }
    } catch (err) {
        return res.status(400).json({ code: err.code || 'noFeed' });
    }
});

app.post('/api/feed/health', async (req, res) => {
    const rawUrl = (req.body && req.body.url) ? String(req.body.url).trim() : '';
    const checkedAt = Date.now();
    if (!rawUrl) {
        return res.status(400).json({ error: 'Feed URL required' });
    }
    if (rawUrl.indexOf('sample://') === 0) {
        return res.json({
            url: rawUrl,
            status: 'offline',
            code: 'offline',
            label: 'Offline edition',
            detail: 'Built-in sample feed (local)',
            checkedAt
        });
    }

    let buf;
    try {
        buf = await fetchUrlBuffer(rawUrl, 12000);
    } catch (err) {
        const code = err.code || 'unknownError';
        let label = 'Error';
        let detail = err.message || 'Failed to reach feed';
        if (code === '404') {
            label = '404 Not Found';
            detail = 'Server returned HTTP 404';
        } else if (code === 'ETIMEDOUT') {
            label = 'Timed out';
            detail = 'Feed server did not respond in time';
        } else if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'EAI_AGAIN') {
            label = 'Offline / Unreachable';
            detail = 'Could not reach host (' + code + ')';
        } else if (err.message && err.message.indexOf('HTTP ') === 0) {
            label = err.message;
            detail = 'Server returned ' + err.message;
        }
        return res.json({
            url: rawUrl,
            status: 'dead',
            code,
            label,
            detail,
            checkedAt
        });
    }

    try {
        const parsed = await parseFeedBuffer(buf);
        const articles = Array.isArray(parsed && parsed.articles) ? parsed.articles : [];
        let latestPubTime = null;
        for (const art of articles) {
            if (art && art.pubDate) {
                const t = new Date(art.pubDate).getTime();
                if (Number.isFinite(t) && (latestPubTime === null || t > latestPubTime)) {
                    latestPubTime = t;
                }
            }
        }
        const ninetyDaysAgo = checkedAt - (90 * 24 * 60 * 60 * 1000);
        if (articles.length === 0 || (latestPubTime !== null && latestPubTime < ninetyDaysAgo)) {
            return res.json({
                url: rawUrl,
                status: 'dormant',
                code: 'dormant',
                label: 'Dormant',
                detail: articles.length === 0 ? 'Feed reachable, 0 items' : 'Reachable, no posts in 90+ days',
                itemCount: articles.length,
                latestPubTime,
                checkedAt
            });
        }
        return res.json({
            url: rawUrl,
            status: 'healthy',
            code: '200',
            label: 'Healthy',
            detail: articles.length + ' items reachable',
            itemCount: articles.length,
            latestPubTime,
            checkedAt
        });
    } catch (parseErr) {
        return res.json({
            url: rawUrl,
            status: 'dead',
            code: 'parseError',
            label: 'Invalid feed',
            detail: 'URL responded, but XML is not valid RSS/Atom',
            checkedAt
        });
    }
});

app.post('/api/favicons/check', (req, res) => {
    const urls = Array.isArray(req.body && req.body.urls) ? req.body.urls : [];
    const missing = [];
    for (const rawUrl of urls) {
        if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/favicons/')) {
            continue;
        }
        const cleanName = path.basename(rawUrl.split('?')[0]);
        if (!cleanName || !fs.existsSync(path.join(faviconsDir, cleanName))) {
            missing.push(rawUrl);
        }
    }
    res.json({ missing });
});

app.post('/api/favicon/custom', async (req, res) => {
    const { feedUrl, dataUrl, imageUrl } = req.body || {};
    const IMAGE_ACCEPT = 'image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*,*/*;q=0.8';
    try {
        let iconResult = null;
        if (dataUrl && typeof dataUrl === 'string') {
            const match = dataUrl.trim().match(/^data:(image\/[a-z0-9.+-]+)((?:;[^,]*)*),(.*)$/i);
            if (!match) {
                return res.status(400).json({ error: 'Unsupported image format.' });
            }
            const isBase64 = /(?:^|;)base64(?:$|;)/i.test(match[2] || '');
            const payload = match[3] || '';
            const buf = isBase64
                ? Buffer.from(payload, 'base64')
                : Buffer.from(decodeURIComponent(payload), 'utf8');
            if (!buf || buf.length === 0 || buf.length > 1024 * 1024) {
                return res.status(400).json({ error: 'Icon must be smaller than 1 MB.' });
            }
            const imageType = discoverImageType(buf);
            if (!imageType) {
                return res.status(400).json({ error: 'File is not a supported icon image.' });
            }
            iconResult = { buf, imageType };
        } else if (imageUrl && typeof imageUrl === 'string') {
            const trimmed = imageUrl.trim();
            const parsed = new URL(trimmed);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                return res.status(400).json({ error: 'Enter a valid http:// or https:// image URL.' });
            }
            const buf = await fetchUrlBuffer(parsed.href, 8000, IMAGE_ACCEPT);
            if (!buf || buf.length > 1024 * 1024) {
                return res.status(400).json({ error: 'Remote icon is too large or empty.' });
            }
            const imageType = discoverImageType(buf);
            if (!imageType) {
                return res.status(400).json({ error: 'URL did not return a valid image (PNG, ICO, SVG, JPG, GIF, or WebP).' });
            }
            iconResult = { buf, imageType };
        } else {
            return res.status(400).json({ error: 'Provide an image file or URL.' });
        }

        const key = 'custom:' + String(feedUrl || Date.now());
        const hashBase = 'custom_' + crypto.createHash('md5').update(key).digest('hex');
        const filename = hashBase + '.' + iconResult.imageType;
        const filePath = path.join(faviconsDir, filename);

        for (const ext of ['ico', 'png', 'gif', 'jpg', 'webp', 'svg']) {
            if (ext !== iconResult.imageType) {
                const oldPath = path.join(faviconsDir, hashBase + '.' + ext);
                if (fs.existsSync(oldPath)) {
                    try { fs.unlinkSync(oldPath); } catch (e) {}
                }
            }
        }

        fs.writeFileSync(filePath, iconResult.buf);
        const contentHash = crypto.createHash('md5').update(iconResult.buf).digest('hex').slice(0, 6);
        res.json({ faviconUrl: '/favicons/' + filename + '?v=' + contentHash });
    } catch (err) {
        res.status(400).json({ error: (err && err.message) || 'Could not load custom favicon.' });
    }
});

app.post('/api/favicon', async (req, res) => {
    const { siteUrl, feedUrl } = req.body || {};
    const targetUrl = siteUrl || feedUrl;
    if (!targetUrl || String(targetUrl).startsWith('sample://')) {
        return res.json({ faviconUrl: null });
    }

    try {
        const parsed = new URL(targetUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return res.json({ faviconUrl: null });
        }
    } catch (e) {
        return res.json({ faviconUrl: null });
    }

    const IMAGE_ACCEPT = 'image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*,*/*;q=0.8';
    const HTML_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

    async function tryGetIcon(iconUrl) {
        if (String(iconUrl).startsWith('data:image/')) {
            const decoded = decodeDataImageUri(iconUrl);
            if (!decoded) {
                throw new Error('Invalid data image URI');
            }
            return decoded;
        }
        const buf = await fetchUrlBuffer(iconUrl, 7000, IMAGE_ACCEPT);
        const imageType = discoverImageType(buf);
        if (!imageType) {
            throw new Error('Not an image');
        }
        return { buf, imageType };
    }

    try {
        let iconResult = null;
        const hostEntries = getFaviconHostCandidates(siteUrl, feedUrl);

        // Tier 1: Direct HTML <link rel="icon" / "apple-touch-icon"> discovery on publication pages
        const pageUrls = [];
        const seenPages = new Set();
        if (siteUrl && !String(siteUrl).startsWith('sample://')) {
            try {
                const su = new URL(siteUrl);
                if (!GENERIC_FEED_HOSTS.has(su.hostname.toLowerCase())) {
                    seenPages.add(su.href);
                    pageUrls.push(su.href);
                }
            } catch (e) {}
        }
        for (const entry of hostEntries) {
            const homeUrl = entry.origin + '/';
            if (!seenPages.has(homeUrl)) {
                seenPages.add(homeUrl);
                pageUrls.push(homeUrl);
            }
        }

        for (const pageUrl of pageUrls.slice(0, 2)) {
            if (iconResult) { break; }
            try {
                const siteBuf = await fetchUrlBuffer(pageUrl, 7500, HTML_ACCEPT);
                const candidates = findFaviconCandidatesInHtml(pageUrl, siteBuf.toString('utf8'));
                for (const candidateUrl of candidates.slice(0, 5)) {
                    try {
                        iconResult = await tryGetIcon(candidateUrl);
                        if (iconResult) { break; }
                    } catch (e) {
                        iconResult = null;
                    }
                }
            } catch (e) {
                iconResult = null;
            }
        }

        // Tier 2: Direct /favicon.ico on publication origins
        if (!iconResult) {
            for (const entry of hostEntries.slice(0, 2)) {
                try {
                    const originIco = new URL('/favicon.ico', entry.origin).href;
                    iconResult = await tryGetIcon(originIco);
                    if (iconResult) { break; }
                } catch (e) {
                    iconResult = null;
                }
            }
        }

        // Tier 3: Feed XML declared <icon>, <logo>, or <image><url>
        if (!iconResult && feedUrl && !String(feedUrl).startsWith('sample://')) {
            try {
                const feedBuf = await fetchUrlBuffer(feedUrl, 7500);
                const feedIcons = findFeedIconUrlsInXml(feedUrl, feedBuf.toString('utf8'));
                for (const fiUrl of feedIcons.slice(0, 3)) {
                    try {
                        iconResult = await tryGetIcon(fiUrl);
                        if (iconResult) { break; }
                    } catch (e) {
                        iconResult = null;
                    }
                }
            } catch (e) {
                iconResult = null;
            }
        }

        // Tier 4: Google S2 (64px) & DuckDuckGo fallback (handles Cloudflare-blocked sites)
        let fallbackGenericIcon = null;
        if (!iconResult) {
            for (const entry of hostEntries) {
                if (iconResult) { break; }
                try {
                    const s2Url = 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(entry.host) + '&sz=64';
                    const s2Res = await tryGetIcon(s2Url);
                    const dims = getPngDimensions(s2Res.buf);
                    if (dims && dims.width <= 16 && dims.height <= 16) {
                        if (!fallbackGenericIcon) {
                            fallbackGenericIcon = s2Res;
                        }
                    } else {
                        iconResult = s2Res;
                        break;
                    }
                } catch (e) {
                    // try next
                }

                try {
                    const ddgUrl = 'https://icons.duckduckgo.com/ip3/' + encodeURIComponent(entry.host) + '.ico';
                    iconResult = await tryGetIcon(ddgUrl);
                    if (iconResult) { break; }
                } catch (e) {
                    iconResult = null;
                }
            }
        }

        if (!iconResult && fallbackGenericIcon) {
            iconResult = fallbackGenericIcon;
        }

        if (!iconResult) {
            return res.json({ faviconUrl: null });
        }

        const key = feedUrl || targetUrl;
        const hashBase = crypto.createHash('md5').update(key).digest('hex');
        const filename = hashBase + '.' + iconResult.imageType;
        const filePath = path.join(faviconsDir, filename);

        // Remove stale files for the same feed with a different extension
        for (const ext of ['ico', 'png', 'gif', 'jpg', 'webp', 'svg']) {
            if (ext !== iconResult.imageType) {
                const oldPath = path.join(faviconsDir, hashBase + '.' + ext);
                if (fs.existsSync(oldPath)) {
                    try { fs.unlinkSync(oldPath); } catch (e) {}
                }
            }
        }

        fs.writeFileSync(filePath, iconResult.buf);
        const contentHash = crypto.createHash('md5').update(iconResult.buf).digest('hex').slice(0, 6);
        res.json({ faviconUrl: '/favicons/' + filename + '?v=' + contentHash });
    } catch (err) {
        res.json({ faviconUrl: null });
    }
});

app.get('/api/check-updates', (req, res) => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'app', 'package.json'), 'utf8'));
    res.json({ version: pkg.version });
});

//---------------------------------------------------------
// API Routes: Articles & Tags Storage
//---------------------------------------------------------

function resolveAbsoluteHttpUrl(rawUrl, baseUrl) {
    if (!rawUrl) {
        return null;
    }
    const trimmed = String(rawUrl).trim();
    if (!trimmed || /^javascript:/i.test(trimmed) || /^data:/i.test(trimmed)) {
        return null;
    }
    try {
        const resolved = new URL(trimmed, baseUrl);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
            return resolved.href;
        }
    } catch (e) {
        return null;
    }
    return null;
}

function escapeHtmlAttr(val) {
    return String(val || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function extractFullArticleHtml(htmlStr, pageUrl, includeMainImage) {
    const $ = cheerio.load(htmlStr);

    let mainImageUrl = resolveAbsoluteHttpUrl(
        $('meta[property="og:image"]').attr('content') ||
        $('meta[name="twitter:image"]').attr('content') ||
        $('meta[property="twitter:image"]').attr('content') ||
        $('link[rel="image_src"]').attr('href'),
        pageUrl
    );

    $('script, style, noscript, iframe, svg, form, button, input, select, textarea, nav, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], .comments, #comments, .sidebar, .related, .share, .social-share, .newsletter, .advertisement').remove();

    const candidates = [
        'article',
        '[itemprop="articleBody"]',
        'main',
        '[role="main"]',
        '.post-content',
        '.entry-content',
        '.article-content',
        '.article-body',
        '.story-body',
        '#article-body',
        '#content'
    ];

    let $root = null;
    for (const sel of candidates) {
        const el = $(sel).first();
        if (el.length && el.text().replace(/\s+/g, ' ').trim().length >= 120) {
            $root = el;
            break;
        }
    }
    if (!$root || !$root.length) {
        $root = $('body').first();
    }
    if (!$root || !$root.length) {
        return null;
    }

    $root.find('*').each((_, elem) => {
        const $el = $(elem);
        const attribs = elem.attribs || {};
        for (const attrName of Object.keys(attribs)) {
            if (/^on/i.test(attrName)) {
                $el.removeAttr(attrName);
            }
        }
        if (elem.tagName === 'a') {
            const absHref = resolveAbsoluteHttpUrl($el.attr('href'), pageUrl);
            if (absHref) {
                $el.attr('href', absHref);
            } else {
                $el.removeAttr('href');
            }
        }
        if (elem.tagName === 'img') {
            const rawSrc = $el.attr('src') || $el.attr('data-src') || $el.attr('data-original');
            const absSrc = resolveAbsoluteHttpUrl(rawSrc, pageUrl);
            if (absSrc) {
                $el.attr('src', absSrc);
                if (!mainImageUrl) {
                    mainImageUrl = absSrc;
                }
            } else {
                $el.remove();
            }
        }
    });

    const plainText = $root.text().replace(/\s+/g, ' ').trim();
    if (plainText.length < 80) {
        return {
            html: null,
            mainImageUrl
        };
    }

    let bodyHtml = ($root.html() || '').trim();
    if (includeMainImage && mainImageUrl && !bodyHtml.includes(mainImageUrl)) {
        bodyHtml = '<p><img src="' + escapeHtmlAttr(mainImageUrl) + '" alt="" /></p>' + bodyHtml;
    }

    return {
        html: bodyHtml,
        mainImageUrl
    };
}

async function resolveArticleContentForEntry(incoming, entryContentMode) {
    const baseHtml = incoming.description || '';
    if (entryContentMode !== 'full-body' && entryContentMode !== 'full-body-image') {
        return baseHtml;
    }
    const includeMainImage = entryContentMode === 'full-body-image';
    const link = incoming.link ? resolveAbsoluteHttpUrl(incoming.link, incoming.link) : null;
    if (!link) {
        return baseHtml;
    }
    try {
        const buf = await fetchUrlBuffer(link, 8000);
        const extracted = extractFullArticleHtml(buf.toString('utf8'), link, includeMainImage);
        if (extracted && extracted.html) {
            return extracted.html;
        }
        if (includeMainImage && extracted && extracted.mainImageUrl && !/<img\b/i.test(baseHtml)) {
            return '<p><img src="' + escapeHtmlAttr(extracted.mainImageUrl) + '" alt="" /></p>' + baseHtml;
        }
    } catch (e) {
        // Fallback silently to feed description if target site blocks or times out
    }
    return baseHtml;
}

//---------------------------------------------------------
// Incoming Content Rules Engine
//---------------------------------------------------------

const VALID_RULE_FIELDS = new Set(['any', 'title', 'content', 'author', 'link']);
const VALID_RULE_OPERATORS = new Set(['contains', 'not_contains', 'equals', 'not_equals', 'starts_with', 'ends_with', 'regex']);
const VALID_SCOPE_TYPES = new Set(['all', 'category', 'feed']);

function stripHtmlPlainText(html) {
    return String(html || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, '\'')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeRuleCondition(raw) {
    const cond = raw && typeof raw === 'object' ? raw : {};
    const field = VALID_RULE_FIELDS.has(cond.field) ? cond.field : 'any';
    const operator = VALID_RULE_OPERATORS.has(cond.operator) ? cond.operator : 'contains';
    const value = (cond.value === null || cond.value === undefined) ? '' : String(cond.value).trim().slice(0, 500);
    return {
        field,
        operator,
        value,
        caseSensitive: Boolean(cond.caseSensitive)
    };
}

function normalizeRulePayload(raw, existingRule) {
    const body = raw && typeof raw === 'object' ? raw : {};
    const name = body.name ? String(body.name).trim().slice(0, 120) : '';
    if (!name) {
        return { error: 'Rule name is required' };
    }
    const scopeType = VALID_SCOPE_TYPES.has(body.scopeType) ? body.scopeType : 'all';
    const scopeValue = (scopeType === 'all' || body.scopeValue === null || body.scopeValue === undefined)
        ? ''
        : String(body.scopeValue).trim().slice(0, 500);
    if (scopeType !== 'all' && !scopeValue) {
        return { error: scopeType === 'category' ? 'Please choose a folder' : 'Please choose a feed' };
    }

    const matchMode = body.matchMode === 'any' ? 'any' : 'all';
    const rawConditions = Array.isArray(body.conditions) ? body.conditions : [];
    const conditions = rawConditions.map(normalizeRuleCondition).filter((c) => c.value.length > 0);
    if (conditions.length === 0) {
        return { error: 'Add at least one non-empty condition' };
    }

    for (const cond of conditions) {
        if (cond.operator === 'regex') {
            try {
                new RegExp(cond.value, cond.caseSensitive ? '' : 'i');
            } catch (e) {
                return { error: 'Invalid regular expression: ' + e.message };
            }
        }
    }

    const rawActions = body.actions && typeof body.actions === 'object' ? body.actions : {};
    const pointsParsed = parseInt(rawActions.points, 10);
    const points = (Number.isFinite(pointsParsed) && pointsParsed >= 1 && pointsParsed <= 5) ? pointsParsed : 0;
    const tagId = rawActions.tagId ? String(rawActions.tagId).trim() : '';

    const actions = {
        markRead: Boolean(rawActions.markRead),
        save: Boolean(rawActions.save),
        moveToTrash: Boolean(rawActions.moveToTrash),
        playSound: Boolean(rawActions.playSound),
        desktopNotification: Boolean(rawActions.desktopNotification),
        tagId,
        points
    };

    if (!actions.markRead && !actions.save && !actions.moveToTrash && !actions.playSound && !actions.desktopNotification && !actions.tagId && actions.points === 0) {
        return { error: 'Select at least one action to apply' };
    }

    const now = Date.now();
    return {
        rule: {
            id: existingRule ? existingRule.id : generateId(),
            name,
            enabled: body.enabled !== false,
            scopeType,
            scopeValue,
            matchMode,
            conditions,
            actions,
            matchCount: existingRule && typeof existingRule.matchCount === 'number' ? existingRule.matchCount : 0,
            lastMatchedAt: existingRule && typeof existingRule.lastMatchedAt === 'number' ? existingRule.lastMatchedAt : null,
            createdAt: existingRule && typeof existingRule.createdAt === 'number' ? existingRule.createdAt : now,
            updatedAt: now
        }
    };
}

function getArticleConditionHaystack(doc, field) {
    const title = String(doc.title || '');
    const author = String(doc.author || '');
    const link = String(doc.link || '');
    switch (field) {
        case 'title':
            return title;
        case 'author':
            return author;
        case 'link':
            return link;
        case 'content':
            return stripHtmlPlainText(doc.content);
        case 'any':
        default:
            return title + ' ' + stripHtmlPlainText(doc.content) + ' ' + author;
    }
}

function articleMatchesCondition(doc, cond) {
    const rawTarget = getArticleConditionHaystack(doc, cond.field);
    const needleRaw = String(cond.value || '');
    if (!needleRaw) {
        return false;
    }
    if (cond.operator === 'regex') {
        try {
            const re = new RegExp(needleRaw, cond.caseSensitive ? '' : 'i');
            return re.test(rawTarget);
        } catch (e) {
            return false;
        }
    }
    const target = cond.caseSensitive ? rawTarget : rawTarget.toLowerCase();
    const needle = cond.caseSensitive ? needleRaw : needleRaw.toLowerCase();
    const trimmedTarget = target.trim();
    const trimmedNeedle = needle.trim();
    switch (cond.operator) {
        case 'contains':
            return target.indexOf(needle) !== -1;
        case 'not_contains':
            return target.indexOf(needle) === -1;
        case 'equals':
            return trimmedTarget === trimmedNeedle;
        case 'not_equals':
            return trimmedTarget !== trimmedNeedle;
        case 'starts_with':
            return trimmedTarget.indexOf(trimmedNeedle) === 0;
        case 'ends_with':
            return trimmedNeedle.length > 0 && trimmedTarget.endsWith(trimmedNeedle);
        default:
            return false;
    }
}

function articleMatchesRule(doc, rule, feedCategory) {
    if (!doc || !rule) {
        return false;
    }
    if (rule.scopeType === 'feed' && rule.scopeValue) {
        if (doc.feedUrl !== rule.scopeValue) {
            return false;
        }
    } else if (rule.scopeType === 'category' && rule.scopeValue) {
        if ((feedCategory || '') !== rule.scopeValue) {
            return false;
        }
    }
    const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
    if (conditions.length === 0) {
        return false;
    }
    if (rule.matchMode === 'any') {
        return conditions.some((c) => articleMatchesCondition(doc, c));
    }
    return conditions.every((c) => articleMatchesCondition(doc, c));
}

function applyRuleActionsToDoc(doc, rule, now) {
    const actions = rule.actions || {};
    let changed = false;
    let trashed = false;

    if (actions.markRead && !doc.isRead) {
        doc.isRead = true;
        changed = true;
    }
    if (actions.save && !doc.isSaved) {
        doc.isSaved = true;
        doc.savedAt = doc.savedAt || now;
        changed = true;
    }
    if (actions.tagId) {
        const tagExists = store.tags.some((t) => t._id === actions.tagId);
        if (tagExists) {
            if (!Array.isArray(doc.tags)) {
                doc.tags = [];
            }
            if (!doc.tags.includes(actions.tagId)) {
                doc.tags.push(actions.tagId);
                changed = true;
            }
        }
    }
    if (typeof actions.points === 'number' && actions.points >= 1 && actions.points <= 5) {
        if (doc.points !== actions.points) {
            doc.points = actions.points;
            changed = true;
        }
    }
    if (actions.moveToTrash && !doc.isDeleted) {
        doc.isDeleted = true;
        doc.deletedAt = now;
        changed = true;
        trashed = true;
    }

    rule.matchCount = (typeof rule.matchCount === 'number' ? rule.matchCount : 0) + 1;
    rule.lastMatchedAt = now;
    return {
        changed,
        trashed,
        playSound: Boolean(actions.playSound),
        desktopNotification: Boolean(actions.desktopNotification),
        ruleName: rule.name || 'Rule'
    };
}

function evaluateRulesForNewArticle(doc, feedCategory, now) {
    const rules = Array.isArray(store.rules) ? store.rules : [];
    let matched = false;
    let trashed = false;
    let playSound = false;
    let desktopNotification = false;
    const matchedRuleNames = [];
    for (const rule of rules) {
        if (!rule || !rule.enabled) {
            continue;
        }
        if (articleMatchesRule(doc, rule, feedCategory)) {
            matched = true;
            const res = applyRuleActionsToDoc(doc, rule, now);
            if (res.trashed) {
                trashed = true;
            }
            if (res.playSound) {
                playSound = true;
            }
            if (res.desktopNotification) {
                desktopNotification = true;
            }
            if (res.ruleName) {
                matchedRuleNames.push(res.ruleName);
            }
        }
    }
    return { matched, trashed, playSound, desktopNotification, matchedRuleNames };
}

app.post('/api/articles/digest', async (req, res) => {
    const { feedUrl, feedCategory, articles, maxEntries, entryContentMode, excludePinnedFromCap, maxDeletedArticles } = req.body || {};
    if (!feedUrl || !Array.isArray(articles) || articles.length === 0) {
        return res.status(400).json({ error: 'No articles to digest' });
    }

    const cap = (typeof maxEntries === 'number' && Number.isFinite(maxEntries) && maxEntries >= 1)
        ? Math.min(1000, Math.floor(maxEntries))
        : null;
    const contentMode = (entryContentMode === 'full-body' || entryContentMode === 'full-body-image')
        ? entryContentMode
        : 'feed';

    const getGuid = (art) => art.guid || art.link;
    const newGuids = new Set(articles.map(getGuid));

    // Mark active articles for this feed that are no longer in XML as abandoned
    const existingActiveByGuid = new Map();
    for (const doc of store.articles) {
        if ((doc.feedUrl === feedUrl && !doc.isAbandoned) || newGuids.has(doc.guid)) {
            existingActiveByGuid.set(doc.guid, doc);
        }
    }

    const handledGuids = new Set();

    // If capped, prioritize newest articles for full-body fetching
    let incomingList = articles.slice();
    if (cap !== null && incomingList.length > cap) {
        incomingList.sort((a, b) => {
            const ta = a.pubDate ? new Date(a.pubDate).getTime() : 0;
            const tb = b.pubDate ? new Date(b.pubDate).getTime() : 0;
            return tb - ta;
        });
        incomingList = incomingList.slice(0, cap);
    }

    const newIncoming = incomingList.filter((inc) => !existingActiveByGuid.has(getGuid(inc)));
    const resolvedContentByGuid = new Map();

    if (contentMode !== 'feed' && newIncoming.length > 0) {
        const concurrency = 4;
        let cursor = 0;
        const workers = Array.from({ length: Math.min(concurrency, newIncoming.length) }, async () => {
            while (cursor < newIncoming.length) {
                const item = newIncoming[cursor];
                cursor += 1;
                const guid = getGuid(item);
                const html = await resolveArticleContentForEntry(item, contentMode);
                resolvedContentByGuid.set(guid, html);
            }
        });
        await Promise.all(workers);
    }

    const digestBaseNow = Date.now();
    let addedOffset = 0;
    let newCount = 0;
    let rulesMatchedCount = 0;
    let rulesTrashedAny = false;
    const ruleEffects = {
        playSound: false,
        desktopNotification: false,
        matchedArticles: []
    };

    for (const incoming of incomingList) {
        const guid = getGuid(incoming);
        const existing = existingActiveByGuid.get(guid);
        const incomingAuthor = incoming.author ? String(incoming.author).trim().slice(0, 200) : '';

        if (existing) {
            handledGuids.add(guid);
            if (contentMode === 'feed' && (existing.title !== incoming.title || existing.content !== incoming.description)) {
                existing.title = incoming.title;
                existing.content = incoming.description || '';
            } else if (existing.title !== incoming.title) {
                existing.title = incoming.title;
            }
            if (!existing.author && incomingAuthor) {
                existing.author = incomingAuthor;
            }
        } else {
            const pubTime = incoming.pubDate ? new Date(incoming.pubDate).getTime() : Date.now();
            const contentHtml = resolvedContentByGuid.has(guid)
                ? resolvedContentByGuid.get(guid)
                : (incoming.description || '');
            const art = {
                _id: generateId(),
                feedUrl: feedUrl,
                link: incoming.link,
                guid: guid,
                title: incoming.title,
                author: incomingAuthor,
                content: contentHtml,
                pubTime: Number.isFinite(pubTime) ? pubTime : Date.now(),
                addedAt: digestBaseNow + addedOffset,
                isRead: false,
                isAbandoned: false
            };
            addedOffset += 1;
            newCount += 1;

            if (Array.isArray(incoming.enclosures) && incoming.enclosures.length > 0) {
                const enclosures = [];
                for (const enc of incoming.enclosures) {
                    if (enc.url && enc.type === 'audio/mpeg') {
                        enclosures.push({ url: enc.url, type: enc.type });
                    }
                }
                if (enclosures.length > 0) {
                    art.enclosures = enclosures;
                }
            }

            const ruleOutcome = evaluateRulesForNewArticle(art, feedCategory || '', digestBaseNow);
            if (ruleOutcome.matched) {
                rulesMatchedCount += 1;
                if (ruleOutcome.playSound) {
                    ruleEffects.playSound = true;
                }
                if (ruleOutcome.desktopNotification) {
                    ruleEffects.desktopNotification = true;
                    if (ruleEffects.matchedArticles.length < 10) {
                        ruleEffects.matchedArticles.push({
                            title: art.title || 'Untitled',
                            feedUrl: art.feedUrl,
                            ruleNames: ruleOutcome.matchedRuleNames
                        });
                    }
                }
            }
            if (ruleOutcome.trashed) {
                rulesTrashedAny = true;
            }

            store.articles.push(art);
        }
    }

    for (const [guid, doc] of existingActiveByGuid.entries()) {
        if (!handledGuids.has(guid) && doc.feedUrl === feedUrl && !doc.isAbandoned) {
            doc.isAbandoned = true;
        }
    }

    if (cap !== null) {
        pruneArticlesForFeed(feedUrl, cap, {
            excludePinnedFromCap: Boolean(excludePinnedFromCap)
        });
    }

    if (rulesTrashedAny && typeof maxDeletedArticles === 'number') {
        enforceDeletedArticlesLimit(maxDeletedArticles);
    }

    scheduleSave();
    res.json({ ok: true, newCount, rulesMatchedCount, ruleEffects });
});

function pruneArticlesForFeed(feedUrl, cap, options) {
    if (!feedUrl || typeof cap !== 'number' || !Number.isFinite(cap) || cap < 1) {
        return 0;
    }
    const excludePinnedFromCap = Boolean(options && options.excludePinnedFromCap);
    const clampedCap = Math.min(1000, Math.floor(cap));
    const activeFeedDocs = store.articles
        .filter((doc) => doc.feedUrl === feedUrl && !doc.isDeleted)
        .sort((a, b) => (b.pubTime || 0) - (a.pubTime || 0));

    const isPinned = (doc) => Boolean(doc.isSaved) || (Array.isArray(doc.tags) && doc.tags.length > 0);
    const dropIds = new Set();

    if (excludePinnedFromCap) {
        const unpinnedDocs = activeFeedDocs.filter((doc) => !isPinned(doc));
        if (unpinnedDocs.length <= clampedCap) {
            return 0;
        }
        for (let i = clampedCap; i < unpinnedDocs.length; i += 1) {
            dropIds.add(unpinnedDocs[i]._id);
        }
    } else {
        if (activeFeedDocs.length <= clampedCap) {
            return 0;
        }
        let remaining = activeFeedDocs.length;
        for (let i = activeFeedDocs.length - 1; i >= 0 && remaining > clampedCap; i -= 1) {
            const doc = activeFeedDocs[i];
            if (!isPinned(doc)) {
                dropIds.add(doc._id);
                remaining -= 1;
            }
        }
    }

    if (dropIds.size > 0) {
        store.articles = store.articles.filter((doc) => !dropIds.has(doc._id));
    }
    return dropIds.size;
}

app.post('/api/articles/query', (req, res) => {
    purgeExpiredTrash();
    let { feedUrls, from, to, options } = req.body || {};
    if (!Array.isArray(feedUrls)) {
        feedUrls = feedUrls ? [feedUrls] : [];
    }
    const urlSet = new Set(feedUrls);
    const opts = options || {};
    const tagId = opts.tagId;
    const onlyUnread = Boolean(opts.onlyUnread);
    const onlySaved = Boolean(opts.onlySaved);
    const onlyTagged = Boolean(opts.onlyTagged);
    const onlyPoints = Boolean(opts.onlyPoints);
    const onlyDeleted = Boolean(opts.onlyDeleted);
    const pointsFilter = opts.pointsFilter;
    const sinceTime = typeof opts.sinceTime === 'number' ? opts.sinceTime : null;
    const untilTime = typeof opts.untilTime === 'number' ? opts.untilTime : null;
    const search = opts.search ? String(opts.search).trim().toLowerCase() : '';

    const docs = store.articles.filter((doc) => {
        if (onlyDeleted) {
            if (!doc.isDeleted) {
                return false;
            }
        } else {
            if (doc.isDeleted) {
                return false;
            }
        }
        if (urlSet.size > 0 && !opts.allFeeds && !urlSet.has(doc.feedUrl)) {
            return false;
        }
        if (urlSet.size === 0 && !opts.allFeeds) {
            return false;
        }
        if (tagId && (!Array.isArray(doc.tags) || !doc.tags.includes(tagId))) {
            return false;
        }
        if (onlyUnread && doc.isRead) {
            return false;
        }
        if (onlySaved && !doc.isSaved) {
            return false;
        }
        if (onlyTagged && (!Array.isArray(doc.tags) || doc.tags.length === 0)) {
            return false;
        }
        const docPoints = (typeof doc.points === 'number' && Number.isFinite(doc.points)) ? Math.max(0, Math.min(5, Math.round(doc.points))) : 0;
        if (onlyPoints && docPoints < 1) {
            return false;
        }
        if (pointsFilter === 'any') {
            if (docPoints < 1) {
                return false;
            }
        } else if (typeof pointsFilter === 'number' && pointsFilter >= 1 && pointsFilter <= 5) {
            if (docPoints !== pointsFilter) {
                return false;
            }
        }
        if (sinceTime !== null && doc.pubTime < sinceTime) {
            return false;
        }
        if (untilTime !== null && doc.pubTime > untilTime) {
            return false;
        }
        if (search) {
            const hay = ((doc.title || '') + ' ' + (doc.content || '').replace(/<[^>]+>/g, ' ') + ' ' + (doc.note || '') + ' ' + (doc.feedUrl || '')).toLowerCase();
            if (!hay.includes(search)) {
                return false;
            }
        }
        return true;
    });

    if (onlyDeleted) {
        docs.sort((a, b) => (b.deletedAt || b.pubTime || 0) - (a.deletedAt || a.pubTime || 0));
    } else {
        const sortBy = (opts.sortBy === 'added' || opts.sortBy === 'author' || opts.sortBy === 'subject' || opts.sortBy === 'points') ? opts.sortBy : 'published';
        const dir = opts.sortDir === 'asc' ? 1 : -1;
        const feedTitles = (opts.feedTitles && typeof opts.feedTitles === 'object') ? opts.feedTitles : {};
        docs.sort((a, b) => {
            let cmp = 0;
            if (sortBy === 'added') {
                const ta = Number(a.addedAt) || Number(a.pubTime) || 0;
                const tb = Number(b.addedAt) || Number(b.pubTime) || 0;
                cmp = ta - tb;
            } else if (sortBy === 'author') {
                const authA = String(a.author || feedTitles[a.feedUrl] || a.feedUrl || '').trim();
                const authB = String(b.author || feedTitles[b.feedUrl] || b.feedUrl || '').trim();
                cmp = authA.localeCompare(authB, undefined, { sensitivity: 'base', numeric: true });
            } else if (sortBy === 'subject') {
                const subjA = String(a.title || '').trim();
                const subjB = String(b.title || '').trim();
                cmp = subjA.localeCompare(subjB, undefined, { sensitivity: 'base', numeric: true });
            } else if (sortBy === 'points') {
                const ptA = (typeof a.points === 'number' && Number.isFinite(a.points)) ? a.points : 0;
                const ptB = (typeof b.points === 'number' && Number.isFinite(b.points)) ? b.points : 0;
                cmp = ptA - ptB;
            } else {
                const pa = Number(a.pubTime) || 0;
                const pb = Number(b.pubTime) || 0;
                cmp = pa - pb;
            }
            if (cmp !== 0) {
                return cmp * dir;
            }
            const fallback = (Number(a.pubTime) || 0) - (Number(b.pubTime) || 0);
            if (fallback !== 0) {
                return fallback * dir;
            }
            return String(a._id || '').localeCompare(String(b._id || ''));
        });
    }

    const sliceFrom = typeof from === 'number' ? from : 0;
    const sliceTo = typeof to === 'number' ? to : docs.length;

    let unreadBefore = 0;
    let unreadAfter = 0;
    let countMode = 'before';
    for (let i = 0; i < docs.length; i += 1) {
        if (i === sliceFrom) {
            countMode = 'gap';
        }
        if (i === sliceTo) {
            countMode = 'after';
        }
        if (countMode === 'before' && !docs[i].isRead) {
            unreadBefore += 1;
        }
        if (countMode === 'after' && !docs[i].isRead) {
            unreadAfter += 1;
        }
    }

    res.json({
        articles: docs.slice(sliceFrom, sliceTo),
        numAll: docs.length,
        unreadBefore,
        unreadAfter
    });
});

app.post('/api/articles/read-state', (req, res) => {
    const { guid, isRead } = req.body || {};
    for (const doc of store.articles) {
        if (doc.guid === guid) {
            doc.isRead = Boolean(isRead);
        }
    }
    scheduleSave();
    res.json({ ok: true });
});

app.post('/api/articles/save-state', (req, res) => {
    const { guid, isSaved } = req.body || {};
    let updated = null;
    for (const doc of store.articles) {
        if (doc.guid === guid) {
            doc.isSaved = Boolean(isSaved);
            doc.savedAt = doc.isSaved ? Date.now() : null;
            updated = doc;
        }
    }
    scheduleSave();
    res.json({ ok: true, article: updated });
});

app.post('/api/articles/note', (req, res) => {
    const { guid, note } = req.body || {};
    const cleanNote = note ? String(note).trim() : '';
    let updated = null;
    for (const doc of store.articles) {
        if (doc.guid === guid) {
            if (cleanNote) {
                doc.note = cleanNote;
            } else {
                delete doc.note;
            }
            updated = doc;
        }
    }
    scheduleSave();
    res.json({ ok: true, article: updated });
});

app.post('/api/articles/points', (req, res) => {
    const { guid, points } = req.body || {};
    const parsed = parseInt(points, 10);
    const nextPoints = (Number.isFinite(parsed) && parsed >= 1) ? Math.min(5, parsed) : 0;
    let updated = null;
    for (const doc of store.articles) {
        if (doc.guid === guid) {
            if (nextPoints >= 1) {
                doc.points = nextPoints;
            } else {
                delete doc.points;
            }
            updated = doc;
        }
    }
    scheduleSave();
    res.json({ ok: true, article: updated });
});

app.get('/api/articles/stats', (req, res) => {
    purgeExpiredTrash();
    const sinceTime = Date.now() - (30 * 60 * 60 * 1000);
    const byFeed = {};
    let totalArticles = 0;
    let totalUnread = 0;
    let totalSaved = 0;
    let totalTagged = 0;
    let totalPoints = 0;
    let totalDeleted = 0;
    let todayCount = 0;

    for (const doc of store.articles) {
        if (doc.isDeleted) {
            totalDeleted += 1;
            continue;
        }
        totalArticles += 1;
        if (!byFeed[doc.feedUrl]) {
            byFeed[doc.feedUrl] = { total: 0, unread: 0 };
        }
        byFeed[doc.feedUrl].total += 1;
        if (!doc.isRead) {
            totalUnread += 1;
            byFeed[doc.feedUrl].unread += 1;
        }
        if (doc.isSaved) {
            totalSaved += 1;
        }
        if (Array.isArray(doc.tags) && doc.tags.length > 0) {
            totalTagged += 1;
        }
        if (typeof doc.points === 'number' && Number.isFinite(doc.points) && doc.points >= 1) {
            totalPoints += 1;
        }
        if (doc.pubTime >= sinceTime) {
            todayCount += 1;
        }
    }

    res.json({
        byFeed,
        totalArticles,
        totalUnread,
        totalSaved,
        totalTagged,
        totalPoints,
        totalDeleted,
        todayCount
    });
});

app.get('/api/articles/detailed-stats', (req, res) => {
    purgeExpiredTrash();
    const now = Date.now();
    const cut24h = now - (24 * 60 * 60 * 1000);
    const cut7d = now - (7 * 24 * 60 * 60 * 1000);
    const cut30d = now - (30 * 24 * 60 * 60 * 1000);

    const byFeed = {};
    const byTagId = {};
    let totalArticles = 0;
    let totalRead = 0;
    let totalUnread = 0;
    let totalSaved = 0;
    let totalNotes = 0;
    let totalTaggedArticles = 0;
    let totalWithImages = 0;
    let totalAudio = 0;
    let totalAbandoned = 0;
    let totalDeleted = 0;
    let totalWords = 0;
    let unreadWords = 0;
    let last24h = 0;
    let last7d = 0;
    let last30d = 0;
    let oldestPubTime = null;
    let newestPubTime = null;

    for (const doc of store.articles) {
        if (doc.isDeleted) {
            totalDeleted += 1;
            continue;
        }
        totalArticles += 1;
        const pubTime = Number(doc.pubTime) || 0;
        if (pubTime > 0) {
            if (oldestPubTime === null || pubTime < oldestPubTime) {
                oldestPubTime = pubTime;
            }
            if (newestPubTime === null || pubTime > newestPubTime) {
                newestPubTime = pubTime;
            }
        }
        if (pubTime >= cut24h) last24h += 1;
        if (pubTime >= cut7d) last7d += 1;
        if (pubTime >= cut30d) last30d += 1;

        const plain = String(doc.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const words = plain ? plain.split(/\s+/).length : 0;
        const hasImage = /<img[^>]+src=["'][^"']+["']/i.test(String(doc.content || ''));
        const hasAudio = Array.isArray(doc.enclosures) && doc.enclosures.some((e) => e && e.url && e.type === 'audio/mpeg');
        const hasNote = Boolean(doc.note && String(doc.note).trim());
        const docTags = Array.isArray(doc.tags) ? doc.tags : [];

        totalWords += words;
        if (doc.isRead) {
            totalRead += 1;
        } else {
            totalUnread += 1;
            unreadWords += words;
        }
        if (doc.isSaved) totalSaved += 1;
        if (hasNote) totalNotes += 1;
        if (docTags.length > 0) totalTaggedArticles += 1;
        if (hasImage) totalWithImages += 1;
        if (hasAudio) totalAudio += 1;
        if (doc.isAbandoned) totalAbandoned += 1;

        for (const tid of docTags) {
            byTagId[tid] = (byTagId[tid] || 0) + 1;
        }

        if (!byFeed[doc.feedUrl]) {
            byFeed[doc.feedUrl] = {
                total: 0,
                read: 0,
                unread: 0,
                saved: 0,
                notes: 0,
                tagged: 0,
                withImages: 0,
                last7d: 0,
                totalWords: 0,
                latestPubTime: null,
                oldestPubTime: null
            };
        }
        const f = byFeed[doc.feedUrl];
        f.total += 1;
        if (doc.isRead) f.read += 1;
        else f.unread += 1;
        if (doc.isSaved) f.saved += 1;
        if (hasNote) f.notes += 1;
        if (docTags.length > 0) f.tagged += 1;
        if (hasImage) f.withImages += 1;
        if (pubTime >= cut7d) f.last7d += 1;
        f.totalWords += words;
        if (pubTime > 0) {
            if (f.latestPubTime === null || pubTime > f.latestPubTime) f.latestPubTime = pubTime;
            if (f.oldestPubTime === null || pubTime < f.oldestPubTime) f.oldestPubTime = pubTime;
        }
    }

    let dbSize = 0;
    if (fs.existsSync(articlesDbFile)) {
        dbSize = fs.statSync(articlesDbFile).size;
    } else {
        dbSize = Buffer.byteLength(JSON.stringify(store), 'utf8');
    }

    // 14-day daily publication cadence (oldest -> today)
    const dayMs = 24 * 60 * 60 * 1000;
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const todayStartMs = todayStart.getTime();
    const dailyVolume14d = [];
    for (let i = 13; i >= 0; i -= 1) {
        const start = todayStartMs - (i * dayMs);
        const end = start + dayMs;
        const d = new Date(start);
        const label = (d.getMonth() + 1) + '/' + d.getDate();
        let count = 0;
        for (const doc of store.articles) {
            if (!doc.isDeleted && doc.pubTime >= start && doc.pubTime < end) {
                count += 1;
            }
        }
        dailyVolume14d.push({ label, count, start });
    }

    res.json({
        totalArticles,
        totalRead,
        totalUnread,
        totalSaved,
        totalNotes,
        totalTaggedArticles,
        totalWithImages,
        totalAudio,
        totalAbandoned,
        totalDeleted,
        totalTags: store.tags.length,
        totalWords,
        unreadWords,
        avgWordsPerArticle: totalArticles > 0 ? Math.round(totalWords / totalArticles) : 0,
        last24h,
        last7d,
        last30d,
        oldestPubTime,
        newestPubTime,
        dbSize,
        byFeed,
        byTagId,
        dailyVolume14d
    });
});

function enforceDeletedArticlesLimit(maxCount) {
    if (typeof maxCount !== 'number' || !Number.isFinite(maxCount) || maxCount < 1) {
        return 0;
    }
    const clamped = Math.min(10000, Math.floor(maxCount));
    const deletedDocs = store.articles
        .filter((doc) => Boolean(doc.isDeleted))
        .sort((a, b) => (b.deletedAt || b.pubTime || 0) - (a.deletedAt || a.pubTime || 0));
    if (deletedDocs.length <= clamped) {
        return 0;
    }
    const dropIds = new Set();
    for (let i = clamped; i < deletedDocs.length; i += 1) {
        dropIds.add(deletedDocs[i]._id);
    }
    store.articles = store.articles.filter((doc) => !dropIds.has(doc._id));
    return dropIds.size;
}

app.post('/api/articles/delete', (req, res) => {
    const { guid, isDeleted, maxDeletedArticles } = req.body || {};
    const deletedFlag = isDeleted !== false;
    let updated = null;
    for (const doc of store.articles) {
        if (doc.guid === guid) {
            doc.isDeleted = deletedFlag;
            doc.deletedAt = deletedFlag ? Date.now() : null;
            updated = doc;
        }
    }
    let trimmedCount = 0;
    if (deletedFlag && typeof maxDeletedArticles === 'number') {
        trimmedCount = enforceDeletedArticlesLimit(maxDeletedArticles);
    }
    scheduleSave();
    res.json({ ok: true, article: updated, trimmedCount });
});

app.post('/api/articles/delete-forever', (req, res) => {
    const { guid } = req.body || {};
    store.articles = store.articles.filter((doc) => doc.guid !== guid);
    scheduleSave();
    res.json({ ok: true });
});

app.post('/api/articles/empty-trash', (req, res) => {
    const before = store.articles.length;
    store.articles = store.articles.filter((doc) => !doc.isDeleted);
    const numRemoved = before - store.articles.length;
    if (numRemoved > 0) {
        scheduleSave();
    }
    res.json({ ok: true, numRemoved });
});

app.post('/api/articles/enforce-trash-limit', (req, res) => {
    const maxDeletedArticles = req.body ? req.body.maxDeletedArticles : null;
    const numRemoved = enforceDeletedArticlesLimit(maxDeletedArticles);
    if (numRemoved > 0) {
        scheduleSave();
    }
    res.json({ ok: true, numRemoved });
});

app.post('/api/articles/clean', (req, res) => {
    const feedUrls = Array.isArray(req.body && req.body.feedUrls) ? req.body.feedUrls : [];
    const olderThanTime = (req.body && typeof req.body.olderThanTime === 'number') ? req.body.olderThanTime : null;
    const maxDeletedArticles = req.body ? req.body.maxDeletedArticles : null;
    const keepTagged = Boolean(req.body && req.body.keepTagged);
    const keepSaved = Boolean(req.body && req.body.keepSaved);
    const urlSet = new Set(feedUrls);
    const now = Date.now();
    let cleanedCount = 0;
    let preservedCount = 0;
    for (const doc of store.articles) {
        if (!doc.isDeleted && urlSet.has(doc.feedUrl)) {
            if (olderThanTime === null || doc.pubTime < olderThanTime) {
                const isTagged = Array.isArray(doc.tags) && doc.tags.length > 0;
                const isSaved = Boolean(doc.isSaved);
                if ((keepTagged && isTagged) || (keepSaved && isSaved)) {
                    preservedCount += 1;
                    continue;
                }
                doc.isDeleted = true;
                doc.deletedAt = now;
                cleanedCount += 1;
            }
        }
    }
    let trimmedCount = 0;
    if (cleanedCount > 0 && typeof maxDeletedArticles === 'number') {
        trimmedCount = enforceDeletedArticlesLimit(maxDeletedArticles);
    }
    if (cleanedCount > 0 || trimmedCount > 0) {
        scheduleSave();
    }
    res.json({ ok: true, cleanedCount, preservedCount, trimmedCount });
});

app.post('/api/articles/mark-all-read', (req, res) => {
    const feedUrls = Array.isArray(req.body && req.body.feedUrls) ? req.body.feedUrls : [];
    const olderThanTime = (req.body && typeof req.body.olderThanTime === 'number') ? req.body.olderThanTime : null;
    const urlSet = new Set(feedUrls);
    const markedGuids = [];
    for (const doc of store.articles) {
        if (!doc.isDeleted && urlSet.has(doc.feedUrl) && !doc.isRead) {
            if (olderThanTime === null || doc.pubTime < olderThanTime) {
                doc.isRead = true;
                if (doc.guid) {
                    markedGuids.push(doc.guid);
                }
            }
        }
    }
    if (markedGuids.length > 0) {
        scheduleSave();
    }
    res.json({ ok: true, updatedCount: markedGuids.length, markedGuids });
});

app.post('/api/articles/mark-guids-unread', (req, res) => {
    const guids = Array.isArray(req.body && req.body.guids) ? req.body.guids : [];
    const guidSet = new Set(guids);
    let restoredCount = 0;
    const affectedFeedUrls = new Set();
    for (const doc of store.articles) {
        if (!doc.isDeleted && guidSet.has(doc.guid) && doc.isRead) {
            doc.isRead = false;
            restoredCount += 1;
            if (doc.feedUrl) {
                affectedFeedUrls.add(doc.feedUrl);
            }
        }
    }
    if (restoredCount > 0) {
        scheduleSave();
    }
    res.json({ ok: true, restoredCount, feedUrls: Array.from(affectedFeedUrls) });
});

app.get('/api/articles/unread-count', (req, res) => {
    const feedUrl = req.query.feedUrl;
    let count = 0;
    for (const doc of store.articles) {
        if (doc.feedUrl === feedUrl && !doc.isRead && !doc.isDeleted) {
            count += 1;
        }
    }
    res.json({ count });
});

app.post('/api/articles/remove-for-feed', (req, res) => {
    const { feedUrl } = req.body || {};
    store.articles = store.articles.filter((doc) => doc.feedUrl !== feedUrl);
    scheduleSave();
    res.json({ ok: true });
});

app.post('/api/articles/prune', (req, res) => {
    const { feedUrl, maxEntries, excludePinnedFromCap } = req.body || {};
    if (!feedUrl || typeof maxEntries !== 'number') {
        return res.status(400).json({ error: 'feedUrl and maxEntries required' });
    }
    const prunedCount = pruneArticlesForFeed(feedUrl, maxEntries, {
        excludePinnedFromCap: Boolean(excludePinnedFromCap)
    });
    if (prunedCount > 0) {
        scheduleSave();
    }
    res.json({ ok: true, prunedCount });
});

app.post('/api/articles/update-feed-url', (req, res) => {
    const { oldUrl, newUrl } = req.body || {};
    if (!oldUrl || !newUrl) {
        return res.status(400).json({ error: 'oldUrl and newUrl required' });
    }
    let updatedCount = 0;
    if (oldUrl !== newUrl) {
        for (const doc of store.articles) {
            if (doc.feedUrl === oldUrl) {
                doc.feedUrl = newUrl;
                updatedCount += 1;
            }
        }
        if (updatedCount > 0) {
            scheduleSave();
        }
    }
    res.json({ ok: true, updatedCount });
});

app.post('/api/articles/remove-older-than', (req, res) => {
    const { time, leaveTagged, leaveSaved } = req.body || {};
    const keepSaved = leaveSaved === undefined ? true : Boolean(leaveSaved);
    const beforeLen = store.articles.length;
    store.articles = store.articles.filter((doc) => {
        const shouldRemove = !doc.isDeleted && doc.isAbandoned && doc.pubTime < time &&
            (!leaveTagged || !Array.isArray(doc.tags) || doc.tags.length === 0) &&
            (!keepSaved || !doc.isSaved);
        return !shouldRemove;
    });
    const numRemoved = beforeLen - store.articles.length;
    if (numRemoved > 0) {
        scheduleSave();
    }
    res.json({ numRemoved });
});

app.get('/api/articles/db-size', (req, res) => {
    let size = 0;
    if (fs.existsSync(articlesDbFile)) {
        size = fs.statSync(articlesDbFile).size;
    } else {
        size = Buffer.byteLength(JSON.stringify(store), 'utf8');
    }
    res.json({ size });
});

app.get('/api/articles/export-all', (req, res) => {
    res.json({
        articles: store.articles,
        tags: store.tags,
        rules: Array.isArray(store.rules) ? store.rules : []
    });
});

app.post('/api/workspace/restore', (req, res) => {
    const { articles, tags, rules } = req.body || {};
    if (!Array.isArray(articles) || !Array.isArray(tags)) {
        return res.status(400).json({ error: 'Invalid workspace payload' });
    }
    store = {
        articles: articles,
        tags: tags,
        rules: Array.isArray(rules) ? rules : []
    };
    scheduleSave();
    res.json({ ok: true });
});

app.post('/api/workspace/seed-sample', (req, res) => {
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const sampleTags = [
        { _id: 'sample-tag-radio', type: 'tag', name: 'Telemetry', colorIndex: 0 },
        { _id: 'sample-tag-design', type: 'tag', name: 'Typography', colorIndex: 1 },
        { _id: 'sample-tag-systems', type: 'tag', name: 'Local-First', colorIndex: 2 }
    ];
    const sampleFeeds = [
        { url: 'sample://apogeereview.example.org/rss.xml', siteUrl: 'https://apogeereview.example.org', title: 'Apogee Review', category: 'Science & Space', paused: false, lastChecked: now },
        { url: 'sample://highlatitude.example.org/feed.xml', siteUrl: 'https://highlatitude.example.org', title: 'High Latitude Notes', category: 'Science & Space', paused: false, lastChecked: now },
        { url: 'sample://colophongrid.example.org/rss.xml', siteUrl: 'https://colophongrid.example.org', title: 'Colophon & Grid', category: 'Design & Type', paused: false, lastChecked: now },
        { url: 'sample://formwerk.example.org/feed.xml', siteUrl: 'https://formwerk.example.org', title: 'Formwerk Studio', category: 'Design & Type', paused: false, lastChecked: now },
        { url: 'sample://quietsystems.example.org/rss.xml', siteUrl: 'https://quietsystems.example.org', title: 'Quiet Systems', category: 'Engineering', paused: false, lastChecked: now },
        { url: 'sample://bytewise.example.org/feed.xml', siteUrl: 'https://bytewise.example.org', title: 'Bytewise Journal', category: 'Engineering', paused: false, lastChecked: now }
    ];
    const sampleArticles = [
        {
            _id: generateId(),
            feedUrl: 'sample://apogeereview.example.org/rss.xml',
            link: 'https://apogeereview.example.org/quiet-band',
            guid: 'sample-apogee-1',
            title: 'Listening to the Quiet Band: How High-Desert Arrays Still Track Deep-Space Signals',
            author: 'Elena Vance',
            content: '<p>Seven decades after the first orbital radio beep crossed the night sky, modern interferometers trade brute transmitter power for mathematical patience and cold aluminum.</p><p>Across arid plateaus far from terrestrial interference, cryogenic receivers listen at microkelvin thresholds for whispers emitted billions of kilometers away. Every pulse is timestamped by hydrogen masers and correlated across continents.</p><blockquote>Patience in signal processing means waiting longer so noise cancels itself out while the carrier quietly emerges.</blockquote><p>What remains remarkable is how much of this instrumentation still relies on deterministic timing buses and carefully shielded analog front-ends.</p>',
            pubTime: now - 2 * hour,
            addedAt: now - 10 * 60 * 1000,
            isRead: false,
            isAbandoned: false,
            isSaved: true,
            savedAt: now - hour,
            tags: ['sample-tag-radio'],
            note: 'Great overview of hydrogen maser timing and cryogenic receiver front-ends.'
        },
        {
            _id: generateId(),
            feedUrl: 'sample://colophongrid.example.org/rss.xml',
            link: 'https://colophongrid.example.org/optical-sizing',
            guid: 'sample-colophon-1',
            title: 'Optical Sizing and the Return of Honest Reading Measures on the Web',
            author: 'Marcus Lind',
            content: '<p>Why letterpress punchcutters never scaled a single outline from footnote to headline—and how variable axes bring optical discipline back to long-form digital reading.</p><p>When a reader sits with a twelve-minute essay, line measure, vertical rhythm, and contrast ratio determine fatigue far earlier than decorative chrome ever could.</p>',
            pubTime: now - 4 * hour,
            addedAt: now - 25 * 60 * 1000,
            isRead: false,
            isAbandoned: false,
            isSaved: false,
            tags: ['sample-tag-design']
        },
        {
            _id: generateId(),
            feedUrl: 'sample://quietsystems.example.org/rss.xml',
            link: 'https://quietsystems.example.org/local-first-reading',
            guid: 'sample-quiet-1',
            title: 'Local-First Readers and the Quiet Economics of Small Servers',
            author: 'Clara Sato',
            content: '<p>Moving reading state, search indexes, and bookmarks closer to the reader shrinks server complexity while making every keyboard shortcut instantaneous.</p><p>By treating OPML subscriptions and Markdown digests as plain portable files, users retain full custody of their reading archive across decades.</p>',
            pubTime: now - 6 * hour,
            addedAt: now - 45 * 60 * 1000,
            isRead: false,
            isAbandoned: false,
            isSaved: true,
            savedAt: now - 2 * hour,
            tags: ['sample-tag-systems'],
            note: 'Remember to test OPML 2.0 round-trip export.'
        },
        {
            _id: generateId(),
            feedUrl: 'sample://formwerk.example.org/feed.xml',
            link: 'https://formwerk.example.org/single-purpose-instruments',
            guid: 'sample-formwerk-1',
            title: 'One Vermilion Dial: Designing Single-Purpose Instruments After a Decade of Glass',
            author: 'Henrik Meyer',
            content: '<p>Why industrial studios are returning to knurled aluminum, physical detents, and focused task tools that never beg for attention.</p><p>A clear boundary between navigation and reading lets the eye settle immediately on what matters.</p>',
            pubTime: now - 9 * hour,
            addedAt: now - 70 * 60 * 1000,
            isRead: false,
            isAbandoned: false,
            isSaved: false,
            tags: ['sample-tag-design']
        },
        {
            _id: generateId(),
            feedUrl: 'sample://highlatitude.example.org/feed.xml',
            link: 'https://highlatitude.example.org/polar-observatory',
            guid: 'sample-highlat-1',
            title: 'Winter Calibration Logs from the 78th Parallel Observatory',
            author: 'Nadia Lindqvist',
            content: '<p>Field engineers document three months of auroral radio backscatter measurements during polar night, relying on low-power serial telemetry and local disk buffers.</p>',
            pubTime: now - 27 * hour,
            addedAt: now - 110 * 60 * 1000,
            isRead: true,
            isAbandoned: false,
            isSaved: false,
            tags: ['sample-tag-radio']
        },
        {
            _id: generateId(),
            feedUrl: 'sample://bytewise.example.org/feed.xml',
            link: 'https://bytewise.example.org/portable-archives',
            guid: 'sample-bytewise-1',
            title: 'Why Plain XML and Markdown Outlive Every Cloud Reader',
            author: 'Tomas Novak',
            content: '<p>Formats built from human-readable text survive platform shifts effortlessly. Ten years later, an OPML outline from 2013 still imports cleanly.</p>',
            pubTime: now - 36 * hour,
            addedAt: now - 160 * 60 * 1000,
            isRead: false,
            isAbandoned: false,
            isSaved: true,
            savedAt: now - 5 * hour,
            tags: ['sample-tag-systems']
        }
    ];

    store = {
        articles: sampleArticles,
        tags: sampleTags,
        rules: []
    };
    scheduleSave();
    res.json({
        categories: ['Science & Space', 'Design & Type', 'Engineering'],
        feeds: sampleFeeds
    });
});

const TAG_PALETTE_SIZE = 10;

function pickNextTagColorIndex(existingTags) {
    const counts = new Array(TAG_PALETTE_SIZE).fill(0);
    for (const t of existingTags) {
        if (typeof t.colorIndex === 'number' && t.colorIndex >= 0) {
            counts[t.colorIndex % TAG_PALETTE_SIZE] += 1;
        }
    }
    let bestIdx = 0;
    for (let i = 1; i < TAG_PALETTE_SIZE; i += 1) {
        if (counts[i] < counts[bestIdx]) {
            bestIdx = i;
        }
    }
    return bestIdx;
}

// Tags
app.get('/api/tags', (req, res) => {
    const sorted = store.tags.slice().sort((a, b) => a.name.localeCompare(b.name));
    res.json(sorted);
});

app.post('/api/tags', (req, res) => {
    const name = req.body && req.body.name;
    if (!name) {
        return res.status(400).json({ error: 'Tag name required' });
    }
    let existing = store.tags.find((t) => t.name === name);
    if (!existing) {
        existing = {
            _id: generateId(),
            type: 'tag',
            name: name,
            colorIndex: pickNextTagColorIndex(store.tags)
        };
        store.tags.push(existing);
        scheduleSave();
    }
    res.json(existing);
});

app.put('/api/tags/:id', (req, res) => {
    const { id } = req.params;
    const { name } = req.body || {};
    const tag = store.tags.find((t) => t._id === id);
    if (tag && name) {
        tag.name = name;
        scheduleSave();
    }
    res.json({ ok: true });
});

app.delete('/api/tags/:id', (req, res) => {
    const { id } = req.params;
    for (const doc of store.articles) {
        if (Array.isArray(doc.tags)) {
            doc.tags = doc.tags.filter((tid) => tid !== id);
            if (doc.tags.length === 0) {
                delete doc.tags;
            }
        }
    }
    store.tags = store.tags.filter((t) => t._id !== id);
    scheduleSave();
    res.json({ ok: true });
});

app.post('/api/articles/tag', (req, res) => {
    const { guid, tagId } = req.body || {};
    const doc = store.articles.find((a) => a.guid === guid);
    if (doc) {
        if (!Array.isArray(doc.tags)) {
            doc.tags = [];
        }
        if (!doc.tags.includes(tagId)) {
            doc.tags.push(tagId);
        }
        scheduleSave();
    }
    res.json(doc || null);
});

app.post('/api/articles/untag', (req, res) => {
    const { guid, tagId } = req.body || {};
    const doc = store.articles.find((a) => a.guid === guid);
    if (doc && Array.isArray(doc.tags)) {
        doc.tags = doc.tags.filter((tid) => tid !== tagId);
        if (doc.tags.length === 0) {
            delete doc.tags;
        }
        scheduleSave();
    }
    res.json(doc || null);
});

// Rules CRUD & Execution
app.get('/api/rules', (req, res) => {
    if (!Array.isArray(store.rules)) {
        store.rules = [];
    }
    res.json(store.rules);
});

app.post('/api/rules', (req, res) => {
    if (!Array.isArray(store.rules)) {
        store.rules = [];
    }
    const parsed = normalizeRulePayload(req.body, null);
    if (parsed.error) {
        return res.status(400).json({ error: parsed.error });
    }
    store.rules.push(parsed.rule);
    scheduleSave();
    res.json(parsed.rule);
});

app.put('/api/rules/:id', (req, res) => {
    if (!Array.isArray(store.rules)) {
        store.rules = [];
    }
    const { id } = req.params;
    const idx = store.rules.findIndex((r) => r.id === id);
    if (idx === -1) {
        return res.status(404).json({ error: 'Rule not found' });
    }
    const existing = store.rules[idx];
    // Support quick enable/disable toggle without requiring full payload re-validation
    if (req.body && Object.keys(req.body).length === 1 && typeof req.body.enabled === 'boolean') {
        existing.enabled = req.body.enabled;
        existing.updatedAt = Date.now();
        scheduleSave();
        return res.json(existing);
    }
    const parsed = normalizeRulePayload(req.body, existing);
    if (parsed.error) {
        return res.status(400).json({ error: parsed.error });
    }
    store.rules[idx] = parsed.rule;
    scheduleSave();
    res.json(parsed.rule);
});

app.delete('/api/rules/:id', (req, res) => {
    const { id } = req.params;
    if (!Array.isArray(store.rules)) {
        store.rules = [];
    }
    const before = store.rules.length;
    store.rules = store.rules.filter((r) => r.id !== id);
    if (store.rules.length !== before) {
        scheduleSave();
    }
    res.json({ ok: true });
});

app.post('/api/rules/import', (req, res) => {
    if (!Array.isArray(store.rules)) {
        store.rules = [];
    }
    const body = req.body;
    const rawRules = Array.isArray(body) ? body : (body && Array.isArray(body.rules) ? body.rules : null);
    if (!rawRules) {
        return res.status(400).json({ error: 'Invalid rules JSON payload: expected a rules array' });
    }
    const mode = (body && body.mode === 'replace') ? 'replace' : 'merge';
    const rawTagNames = (body && body.tagNamesById && typeof body.tagNamesById === 'object') ? body.tagNamesById : {};

    const nextRules = mode === 'replace' ? [] : store.rules.slice();
    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let tagsCreated = 0;

    function resolveImportedTagId(sourceTagId) {
        if (!sourceTagId) {
            return '';
        }
        const byId = store.tags.find((t) => t._id === sourceTagId);
        if (byId) {
            return byId._id;
        }
        const hintName = rawTagNames[sourceTagId] ? String(rawTagNames[sourceTagId]).trim() : '';
        if (hintName) {
            const byName = store.tags.find((t) => t.name && t.name.toLowerCase() === hintName.toLowerCase());
            if (byName) {
                return byName._id;
            }
            const createdTag = {
                _id: generateId(),
                type: 'tag',
                name: hintName,
                colorIndex: pickNextTagColorIndex(store.tags)
            };
            store.tags.push(createdTag);
            tagsCreated += 1;
            return createdTag._id;
        }
        return '';
    }

    for (const item of rawRules) {
        if (!item || typeof item !== 'object') {
            skippedCount += 1;
            continue;
        }
        const clone = JSON.parse(JSON.stringify(item));
        if (clone.actions && clone.actions.tagId) {
            clone.actions.tagId = resolveImportedTagId(String(clone.actions.tagId));
        }

        const existingIdx = (typeof item.id === 'string' && item.id)
            ? nextRules.findIndex((r) => r.id === item.id)
            : -1;
        const existingRule = existingIdx !== -1 ? nextRules[existingIdx] : null;
        const parsed = normalizeRulePayload(clone, existingRule);
        if (parsed.error) {
            skippedCount += 1;
            continue;
        }
        if (typeof item.id === 'string' && item.id && !existingRule) {
            parsed.rule.id = String(item.id).slice(0, 64);
        }
        if (typeof item.matchCount === 'number' && Number.isFinite(item.matchCount) && item.matchCount >= 0) {
            parsed.rule.matchCount = Math.floor(item.matchCount);
        }
        if (typeof item.lastMatchedAt === 'number' && Number.isFinite(item.lastMatchedAt)) {
            parsed.rule.lastMatchedAt = item.lastMatchedAt;
        }

        if (existingIdx !== -1) {
            nextRules[existingIdx] = parsed.rule;
            updatedCount += 1;
        } else {
            nextRules.push(parsed.rule);
            importedCount += 1;
        }
    }

    if (rawRules.length > 0 && importedCount === 0 && updatedCount === 0) {
        return res.status(400).json({ error: 'No valid rules found in JSON file' });
    }

    store.rules = nextRules;
    scheduleSave();
    res.json({
        ok: true,
        importedCount,
        updatedCount,
        skippedCount,
        tagsCreated,
        totalRules: store.rules.length
    });
});

app.post('/api/rules/run', (req, res) => {
    if (!Array.isArray(store.rules)) {
        store.rules = [];
    }
    const { ruleId, feedCategories, maxDeletedArticles } = req.body || {};
    const categoryMap = (feedCategories && typeof feedCategories === 'object') ? feedCategories : {};
    const targetRules = ruleId
        ? store.rules.filter((r) => r.id === ruleId)
        : store.rules.filter((r) => r && r.enabled);

    if (ruleId && targetRules.length === 0) {
        return res.status(404).json({ error: 'Rule not found' });
    }

    const now = Date.now();
    let matchedCount = 0;
    let updatedCount = 0;
    let trashedCount = 0;
    const affectedFeedUrls = new Set();
    const ruleEffects = {
        playSound: false,
        desktopNotification: false,
        matchedArticles: []
    };

    for (const doc of store.articles) {
        if (!doc || doc.isDeleted) {
            continue;
        }
        const feedCat = categoryMap[doc.feedUrl] || '';
        let docMatched = false;
        let docChanged = false;
        let docTrashed = false;
        let docNotify = false;
        const docMatchedRuleNames = [];

        for (const rule of targetRules) {
            if (articleMatchesRule(doc, rule, feedCat)) {
                docMatched = true;
                const outcome = applyRuleActionsToDoc(doc, rule, now);
                if (outcome.changed) {
                    docChanged = true;
                }
                if (outcome.trashed) {
                    docTrashed = true;
                }
                if (outcome.playSound) {
                    ruleEffects.playSound = true;
                }
                if (outcome.desktopNotification) {
                    ruleEffects.desktopNotification = true;
                    docNotify = true;
                }
                if (outcome.ruleName) {
                    docMatchedRuleNames.push(outcome.ruleName);
                }
            }
        }

        if (docMatched) {
            matchedCount += 1;
            if (docNotify && ruleEffects.matchedArticles.length < 10) {
                ruleEffects.matchedArticles.push({
                    title: doc.title || 'Untitled',
                    feedUrl: doc.feedUrl,
                    ruleNames: docMatchedRuleNames
                });
            }
        }
        if (docChanged) {
            updatedCount += 1;
            if (doc.feedUrl) {
                affectedFeedUrls.add(doc.feedUrl);
            }
        }
        if (docTrashed) {
            trashedCount += 1;
        }
    }

    let trimmedCount = 0;
    if (trashedCount > 0 && typeof maxDeletedArticles === 'number') {
        trimmedCount = enforceDeletedArticlesLimit(maxDeletedArticles);
    }

    if (matchedCount > 0 || updatedCount > 0 || trimmedCount > 0) {
        scheduleSave();
    }

    res.json({
        ok: true,
        matchedCount,
        updatedCount,
        trashedCount,
        trimmedCount,
        affectedFeedUrls: Array.from(affectedFeedUrls),
        ruleEffects
    });
});

app.listen(PORT, HOST, () => {
    console.log(`Sputnik running at http://${HOST}:${PORT}`);
});
