'use strict';

(function (global) {
    // Provide Node-like process.nextTick for directives
    global.process = global.process || {
        nextTick: function (fn) {
            setTimeout(fn, 0);
        }
    };

    var APP_CONFIG = {
        targetPlatform: 'web',
        websiteUrl: 'https://github.com/drelinx/sputnik',
        websiteUrlUpdate: 'https://github.com/drelinx/sputnik',
        websiteUrlDonate: 'https://github.com/drelinx/sputnik',
        analyticsUrl: '',
        checkUpdatesUrl: '/api/check-updates'
    };

    var fileCache = {};

    function fetchSyncText(url) {
        if (Object.prototype.hasOwnProperty.call(fileCache, url)) {
            return fileCache[url];
        }
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, false);
        xhr.send(null);
        if (xhr.status >= 200 && xhr.status < 300) {
            fileCache[url] = xhr.responseText;
            return xhr.responseText;
        }
        throw new Error('Failed to load ' + url + ': HTTP ' + xhr.status);
    }

    function getStorageKeyForPath(filePath) {
        var norm = String(filePath || '').replace(/\\/g, '/');
        if (norm.indexOf('feeds.json') !== -1) {
            return 'sputnik_feeds_json';
        }
        if (norm.indexOf('config.json') !== -1) {
            return 'sputnik_user_config';
        }
        return 'sputnik_file_' + norm;
    }

    var fsShim = {
        existsSync: function (filePath) {
            var norm = String(filePath || '').replace(/\\/g, '/');
            if (norm === './appConfig.json' || norm === './views/read/article.html' || norm === 'sputnik_data') {
                return true;
            }
            return global.localStorage.getItem(getStorageKeyForPath(norm)) !== null;
        },
        mkdirSync: function () {
            // No-op in browser
        },
        readFileSync: function (filePath) {
            var norm = String(filePath || '').replace(/\\/g, '/');
            if (norm === './appConfig.json') {
                return JSON.stringify(APP_CONFIG);
            }
            if (norm === './views/read/article.html') {
                return fetchSyncText('./views/read/article.html');
            }
            var stored = global.localStorage.getItem(getStorageKeyForPath(norm));
            return stored !== null ? stored : '';
        },
        writeFileSync: function (filePath, data) {
            global.localStorage.setItem(getStorageKeyForPath(filePath), String(data));
        },
        writeFile: function (filePath, data, opts, cb) {
            if (typeof opts === 'function') {
                cb = opts;
            }
            try {
                global.localStorage.setItem(getStorageKeyForPath(filePath), String(data));
                if (cb) { cb(null); }
            } catch (err) {
                if (cb) { cb(err); }
            }
        },
        unlink: function (filePath, cb) {
            global.localStorage.removeItem(getStorageKeyForPath(filePath));
            if (cb) { cb(null); }
        }
    };

    var cryptoShim = {
        randomBytes: function (size) {
            var arr = new Uint8Array(size);
            if (global.crypto && global.crypto.getRandomValues) {
                global.crypto.getRandomValues(arr);
            } else {
                for (var i = 0; i < size; i += 1) {
                    arr[i] = Math.floor(Math.random() * 256);
                }
            }
            return {
                toString: function (enc) {
                    if (enc === 'hex') {
                        var hex = '';
                        for (var j = 0; j < arr.length; j += 1) {
                            hex += ('0' + arr[j].toString(16)).slice(-2);
                        }
                        return hex;
                    }
                    return String(arr);
                }
            };
        },
        createHash: function () {
            var seed = '';
            return {
                update: function (str) {
                    seed += String(str);
                    return this;
                },
                digest: function () {
                    var hash = 0;
                    for (var i = 0; i < seed.length; i += 1) {
                        hash = ((hash << 5) - hash) + seed.charCodeAt(i);
                        hash |= 0;
                    }
                    return Math.abs(hash).toString(16) + Date.now().toString(16);
                }
            };
        }
    };

    var nwGuiShim = {
        App: {
            dataPath: 'sputnik_data',
            manifest: {
                version: '1.99b build 2651/001'
            }
        },
        Window: {
            get: function () {
                return {
                    x: 0,
                    y: 0,
                    width: global.innerWidth,
                    height: global.innerHeight,
                    window: global,
                    on: function () {},
                    show: function () {},
                    hide: function () {},
                    close: function () {},
                    maximize: function () {},
                    resizeTo: function () {},
                    moveTo: function () {}
                };
            }
        },
        Shell: {
            openExternal: function () {}
        },
        Clipboard: {
            get: function () {
                return {
                    get: function () { return ''; }
                };
            }
        },
        Menu: function () {
            this.append = function () {};
            this.popup = function () {};
        },
        MenuItem: function () {}
    };

    function apiPost(url, payload) {
        var deferred = global.Q.defer();
        global.jQuery.ajax({
            url: url,
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify(payload || {}),
            dataType: 'json'
        }).done(function (data) {
            deferred.resolve(data);
        }).fail(function (jqXHR) {
            var errData = {};
            try {
                errData = JSON.parse(jqXHR.responseText || '{}');
            } catch (e) {
                errData = { code: 'unknownError' };
            }
            deferred.reject(errData);
        });
        return deferred.promise;
    }

    function apiGet(url) {
        var deferred = global.Q.defer();
        global.jQuery.ajax({
            url: url,
            type: 'GET',
            dataType: 'json'
        }).done(function (data) {
            deferred.resolve(data);
        }).fail(function (jqXHR) {
            deferred.reject({ status: jqXHR.status });
        });
        return deferred.promise;
    }

    function apiMethod(url, method, payload) {
        var deferred = global.Q.defer();
        global.jQuery.ajax({
            url: url,
            type: method,
            contentType: 'application/json',
            data: payload ? JSON.stringify(payload) : undefined,
            dataType: 'json'
        }).done(function (data) {
            deferred.resolve(data);
        }).fail(function (jqXHR) {
            deferred.reject({ status: jqXHR.status });
        });
        return deferred.promise;
    }

    var netShim = {
        getUrl: function (url, options) {
            options = options || {};
            return apiPost('/api/net/fetch', {
                url: url,
                timeout: options.timeout || 20000
            });
        },
        checkHealth: function (url) {
            return apiPost('/api/feed/health', { url: url });
        }
    };

    var feedParserShim = {
        parse: function (buff) {
            var payload = (buff && buff.base64) ? { base64: buff.base64 } : { base64: '' };
            return apiPost('/api/feed/parse', payload).then(function (result) {
                if (result && Array.isArray(result.articles)) {
                    result.articles.forEach(function (art) {
                        if (art.pubDate) {
                            art.pubDate = new Date(art.pubDate);
                        }
                    });
                }
                return result;
            });
        }
    };

    var feedScoutShim = {
        scout: function (url) {
            return apiPost('/api/feed/scout', { url: url }).then(function (res) {
                return res.feedUrl;
            });
        },
        scoutDetails: function (url) {
            return apiPost('/api/feed/scout', { url: url });
        }
    };

    var feedsWaitingRoomShim = {
        init: function () {
            var queue = [];
            return {
                storeOne: function (url, data) {
                    var def = global.Q.defer();
                    queue.push({ url: url, data: data });
                    def.resolve();
                    return def.promise;
                },
                getOne: function () {
                    var def = global.Q.defer();
                    if (queue.length > 0) {
                        def.resolve(queue.shift());
                    } else {
                        def.reject();
                    }
                    return def.promise;
                }
            };
        }
    };

    var opmlShim = {
        isOpml: function (fileContent) {
            try {
                var doc = new DOMParser().parseFromString(fileContent, 'text/xml');
                return Boolean(doc && doc.documentElement && doc.documentElement.nodeName === 'opml');
            } catch (e) {
                return false;
            }
        },
        import: function (fileContent, feedsStorage) {
            var doc = new DOMParser().parseFromString(fileContent, 'text/xml');
            if (!doc || !doc.documentElement || doc.documentElement.nodeName !== 'opml') {
                return;
            }
            var body = doc.documentElement.getElementsByTagName('body')[0];
            if (!body) {
                return;
            }

            function addFeed(xmlNode, categoryName) {
                var xmlUrl = xmlNode.getAttribute('xmlUrl');
                if (!xmlUrl) {
                    return;
                }
                feedsStorage.addFeed({
                    url: xmlUrl,
                    siteUrl: xmlNode.getAttribute('htmlUrl') || undefined,
                    title: xmlNode.getAttribute('title') || xmlNode.getAttribute('text') || undefined,
                    category: categoryName
                });
            }

            function getElementChildren(node) {
                var children = [];
                for (var i = 0; i < node.childNodes.length; i += 1) {
                    if (node.childNodes[i].nodeType === 1) {
                        children.push(node.childNodes[i]);
                    }
                }
                return children;
            }

            function addCategory(categoryNode, categoryName) {
                getElementChildren(categoryNode).forEach(function (subOutline) {
                    if (subOutline.getAttribute('type') === 'rss' || subOutline.getAttribute('xmlUrl')) {
                        addFeed(subOutline, categoryName);
                    } else if (getElementChildren(subOutline).length > 0) {
                        addCategory(subOutline, categoryName);
                    }
                });
            }

            getElementChildren(body).forEach(function (outline) {
                if (outline.getAttribute('type') === 'rss' || outline.getAttribute('xmlUrl')) {
                    addFeed(outline, undefined);
                } else if (getElementChildren(outline).length > 0) {
                    var categoryName = outline.getAttribute('title') || outline.getAttribute('text');
                    addCategory(outline, categoryName);
                }
            });
        },
        export: function (feedsStorage) {
            function esc(str) {
                return String(str || '')
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;')
                    .replace(/'/g, '&apos;');
            }
            function feedAttrs(feed) {
                var title = esc(feed.title || 'Feed');
                var attrs = 'text="' + title + '" title="' + title + '" type="rss" xmlUrl="' + esc(feed.url) + '"';
                if (feed.siteUrl) {
                    attrs += ' htmlUrl="' + esc(feed.siteUrl) + '"';
                }
                return attrs;
            }

            var categories = {};
            var uncategorizedFeeds = [];
            feedsStorage.feeds.forEach(function (feed) {
                if (feed.category) {
                    if (!categories[feed.category]) {
                        categories[feed.category] = [];
                    }
                    categories[feed.category].push(feed);
                } else {
                    uncategorizedFeeds.push(feed);
                }
            });

            var lines = [];
            lines.push('<?xml version="1.0" encoding="UTF-8"?>');
            lines.push('<opml version="1.0">');
            lines.push('  <head><title>Subscriptions from Sputnik</title></head>');
            lines.push('  <body>');

            Object.keys(categories).forEach(function (categoryName) {
                var catEsc = esc(categoryName);
                lines.push('    <outline title="' + catEsc + '" text="' + catEsc + '">');
                categories[categoryName].forEach(function (feed) {
                    lines.push('      <outline ' + feedAttrs(feed) + '/>');
                });
                lines.push('    </outline>');
            });

            uncategorizedFeeds.forEach(function (feed) {
                lines.push('    <outline ' + feedAttrs(feed) + '/>');
            });

            lines.push('  </body>');
            lines.push('</opml>');
            return lines.join('\n');
        }
    };

    var articlesStorageShim = {
        make: function () {
            var cachedDbSize = 0;

            function refreshDbSize() {
                apiGet('/api/articles/db-size').then(function (res) {
                    if (res && typeof res.size === 'number') {
                        cachedDbSize = res.size;
                    }
                });
            }
            refreshDbSize();

            return {
                getDbSize: function () {
                    return cachedDbSize;
                },
                digest: function (feedUrl, harvestedArticles, options) {
                    if (!harvestedArticles || harvestedArticles.length === 0) {
                        var d = global.Q.defer();
                        d.reject();
                        return d.promise;
                    }
                    options = options || {};
                    return apiPost('/api/articles/digest', {
                        feedUrl: feedUrl,
                        feedCategory: options.feedCategory || '',
                        articles: harvestedArticles,
                        maxEntries: options.maxEntries,
                        entryContentMode: options.entryContentMode,
                        excludePinnedFromCap: Boolean(options.excludePinnedFromCap),
                        maxDeletedArticles: typeof options.maxDeletedArticles === 'number' ? options.maxDeletedArticles : null
                    }).then(function (res) {
                        refreshDbSize();
                        return res;
                    });
                },
                getArticles: function (feedUrls, from, to, options) {
                    return apiPost('/api/articles/query', {
                        feedUrls: feedUrls,
                        from: from,
                        to: to,
                        options: options || {}
                    });
                },
                setArticleReadState: function (guid, readState) {
                    return apiPost('/api/articles/read-state', {
                        guid: guid,
                        isRead: readState
                    });
                },
                setArticleSaveState: function (guid, saveState) {
                    return apiPost('/api/articles/save-state', {
                        guid: guid,
                        isSaved: saveState
                    });
                },
                setArticleNote: function (guid, note) {
                    return apiPost('/api/articles/note', {
                        guid: guid,
                        note: note
                    });
                },
                setArticlePoints: function (guid, points) {
                    return apiPost('/api/articles/points', {
                        guid: guid,
                        points: points
                    });
                },
                getStats: function () {
                    return apiGet('/api/articles/stats');
                },
                getDetailedStats: function () {
                    return apiGet('/api/articles/detailed-stats');
                },
                exportAll: function () {
                    return apiGet('/api/articles/export-all');
                },
                restoreWorkspace: function (articles, tags, rules) {
                    return apiPost('/api/workspace/restore', {
                        articles: articles,
                        tags: tags,
                        rules: Array.isArray(rules) ? rules : []
                    });
                },
                seedSampleWorkspace: function () {
                    return apiPost('/api/workspace/seed-sample', {});
                },
                setArticleDeleteState: function (guid, isDeleted, maxDeletedArticles) {
                    return apiPost('/api/articles/delete', {
                        guid: guid,
                        isDeleted: isDeleted,
                        maxDeletedArticles: maxDeletedArticles
                    });
                },
                deleteArticleForever: function (guid) {
                    return apiPost('/api/articles/delete-forever', {
                        guid: guid
                    });
                },
                emptyTrash: function () {
                    return apiPost('/api/articles/empty-trash', {});
                },
                enforceTrashLimit: function (maxDeletedArticles) {
                    return apiPost('/api/articles/enforce-trash-limit', {
                        maxDeletedArticles: maxDeletedArticles
                    });
                },
                cleanArticles: function (feedUrls, olderThanTime, maxDeletedArticles, options) {
                    options = options || {};
                    return apiPost('/api/articles/clean', {
                        feedUrls: feedUrls,
                        olderThanTime: olderThanTime,
                        maxDeletedArticles: maxDeletedArticles,
                        keepTagged: Boolean(options.keepTagged),
                        keepSaved: Boolean(options.keepSaved)
                    });
                },
                markAllAsRead: function (feedUrls, olderThanTime) {
                    return apiPost('/api/articles/mark-all-read', {
                        feedUrls: feedUrls,
                        olderThanTime: olderThanTime
                    });
                },
                markGuidsUnread: function (guids) {
                    return apiPost('/api/articles/mark-guids-unread', {
                        guids: guids
                    });
                },
                countUnread: function (feedUrl) {
                    return apiGet('/api/articles/unread-count?feedUrl=' + encodeURIComponent(feedUrl))
                        .then(function (res) {
                            return res.count;
                        });
                },
                removeAllForFeed: function (feedUrl) {
                    return apiPost('/api/articles/remove-for-feed', {
                        feedUrl: feedUrl
                    });
                },
                pruneFeed: function (feedUrl, maxEntries, excludePinnedFromCap) {
                    return apiPost('/api/articles/prune', {
                        feedUrl: feedUrl,
                        maxEntries: maxEntries,
                        excludePinnedFromCap: Boolean(excludePinnedFromCap)
                    }).then(function (res) {
                        refreshDbSize();
                        return res;
                    });
                },
                updateFeedUrl: function (oldUrl, newUrl) {
                    return apiPost('/api/articles/update-feed-url', {
                        oldUrl: oldUrl,
                        newUrl: newUrl
                    });
                },
                removeOlderThan: function (time, leaveTagged, leaveSaved) {
                    return apiPost('/api/articles/remove-older-than', {
                        time: time,
                        leaveTagged: leaveTagged,
                        leaveSaved: leaveSaved
                    }).then(function (res) {
                        return res.numRemoved;
                    });
                },
                getTags: function () {
                    return apiGet('/api/tags');
                },
                addTag: function (tagName) {
                    return apiPost('/api/tags', { name: tagName });
                },
                changeTagName: function (tagId, name) {
                    return apiMethod('/api/tags/' + encodeURIComponent(tagId), 'PUT', { name: name });
                },
                tagArticle: function (artGuid, tagId) {
                    return apiPost('/api/articles/tag', { guid: artGuid, tagId: tagId });
                },
                untagArticle: function (artGuid, tagId) {
                    return apiPost('/api/articles/untag', { guid: artGuid, tagId: tagId });
                },
                removeTag: function (tagId) {
                    return apiMethod('/api/tags/' + encodeURIComponent(tagId), 'DELETE');
                },
                getRules: function () {
                    return apiGet('/api/rules');
                },
                createRule: function (rule) {
                    return apiPost('/api/rules', rule);
                },
                updateRule: function (ruleId, rule) {
                    return apiMethod('/api/rules/' + encodeURIComponent(ruleId), 'PUT', rule);
                },
                deleteRule: function (ruleId) {
                    return apiMethod('/api/rules/' + encodeURIComponent(ruleId), 'DELETE');
                },
                runRules: function (payload) {
                    return apiPost('/api/rules/run', payload || {});
                },
                importRules: function (payload) {
                    return apiPost('/api/rules/import', payload || {});
                }
            };
        }
    };

    var cheerioShim = {
        load: function (html) {
            var tpl = document.createElement('template');
            tpl.innerHTML = String(html || '');
            var root = tpl.content;

            var api = function (selectorOrElem) {
                if (typeof selectorOrElem === 'string') {
                    return global.jQuery(root).find(selectorOrElem);
                }
                return global.jQuery(selectorOrElem);
            };
            api.html = function () {
                var container = document.createElement('div');
                container.appendChild(root.cloneNode(true));
                return container.innerHTML;
            };
            return api;
        }
    };

    var moduleCache = {};
    function loadCommonJsModule(url) {
        if (moduleCache[url]) {
            return moduleCache[url];
        }
        var code = fetchSyncText(url);
        var mod = { exports: {} };
        var fn = new Function('exports', 'require', 'module', code);
        fn(mod.exports, global.require, mod);
        moduleCache[url] = mod.exports;
        return mod.exports;
    }

    global.require = function (name) {
        switch (name) {
            case 'q':
                return global.Q;
            case 'fs':
                return fsShim;
            case 'crypto':
                return cryptoShim;
            case 'nw.gui':
                return nwGuiShim;
            case 'os':
                return {
                    platform: function () { return 'web'; },
                    type: function () { return 'Browser'; },
                    release: function () { return ''; }
                };
            case 'url':
                return {
                    resolve: function (base, rel) {
                        try { return new URL(rel, base).href; } catch (e) { return rel; }
                    }
                };
            case 'cheerio':
                return cheerioShim;
            case './helpers/analytics':
                return {
                    init: function () {},
                    dailyHit: function () {},
                    monthlyReaport: function () {}
                };
            case './helpers/articlesOrganizer':
                return loadCommonJsModule('./helpers/articlesOrganizer.js');
            case './models/feedsStorage':
                return loadCommonJsModule('./models/feedsStorage.js');
            case './models/articlesStorage':
                return articlesStorageShim;
            case './helpers/feedsWaitingRoom':
                return feedsWaitingRoomShim;
            case './helpers/opml':
                return opmlShim;
            case './helpers/net':
                return netShim;
            case './helpers/feedParser':
                return feedParserShim;
            case './helpers/feedScout':
                return feedScoutShim;
            default:
                throw new Error('Unsupported require module in browser: ' + name);
        }
    };
}(window));
