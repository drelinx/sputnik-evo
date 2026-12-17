'use strict';

sputnik.factory('faviconsService', function ($rootScope) {
    
    var Q = require('q');
    var GENERIC_GLOBE_URL = 'visual/images/globe-favicon.svg';
    var NIK_ICON_URL = 'visual/images/nik-favicon.svg';
    
    function deleteFaviconIfHas(feed) {
        if (feed && feed.favicon) {
            feed.favicon = undefined;
        }
    }
    
    function updateOne(feed, forceRefetch) {
        var deferred = Q.defer();
        
        if (!feed) {
            deferred.resolve();
            return deferred.promise;
        }
        
        var mode = feed.faviconMode || 'auto';
        if (mode === 'none') {
            if (feed.favicon !== undefined) {
                feed.favicon = undefined;
                $rootScope.$broadcast('faviconUpdated');
            }
            deferred.resolve();
            return deferred.promise;
        }
        if (mode === 'generic') {
            if (feed.favicon !== GENERIC_GLOBE_URL) {
                feed.favicon = GENERIC_GLOBE_URL;
                $rootScope.$broadcast('faviconUpdated');
            }
            deferred.resolve();
            return deferred.promise;
        }
        if (mode === 'nik') {
            if (feed.favicon !== NIK_ICON_URL) {
                feed.favicon = NIK_ICON_URL;
                $rootScope.$broadcast('faviconUpdated');
            }
            deferred.resolve();
            return deferred.promise;
        }
        if (mode === 'custom') {
            if (feed.customFavicon && feed.favicon !== feed.customFavicon) {
                feed.favicon = feed.customFavicon;
                $rootScope.$broadcast('faviconUpdated');
            }
            deferred.resolve();
            return deferred.promise;
        }
        
        if ((!feed.siteUrl && !feed.url) || (feed.url && feed.url.indexOf('sample://') === 0)) {
            if (!feed.favicon) {
                feed.favicon = GENERIC_GLOBE_URL;
                $rootScope.$broadcast('faviconUpdated');
            }
            deferred.resolve();
            return deferred.promise;
        }
        
        jQuery.ajax({
            url: '/api/favicon',
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({
                siteUrl: feed.siteUrl || feed.url,
                feedUrl: feed.url
            }),
            dataType: 'json'
        }).done(function (res) {
            if (res && res.faviconUrl) {
                feed.favicon = res.faviconUrl;
                $rootScope.$broadcast('faviconUpdated');
            } else if (!feed.favicon || forceRefetch) {
                feed.favicon = GENERIC_GLOBE_URL;
                $rootScope.$broadcast('faviconUpdated');
            }
            deferred.resolve();
        }).fail(function () {
            if (!feed.favicon || forceRefetch) {
                feed.favicon = GENERIC_GLOBE_URL;
                $rootScope.$broadcast('faviconUpdated');
            }
            deferred.resolve();
        });
        
        return deferred.promise;
    }
    
    function refetchPreview(siteUrl, feedUrl) {
        var deferred = Q.defer();
        if ((!siteUrl && !feedUrl) || (feedUrl && feedUrl.indexOf('sample://') === 0)) {
            deferred.resolve({ faviconUrl: GENERIC_GLOBE_URL, found: false });
            return deferred.promise;
        }
        jQuery.ajax({
            url: '/api/favicon',
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({
                siteUrl: siteUrl || feedUrl,
                feedUrl: feedUrl
            }),
            dataType: 'json'
        }).done(function (res) {
            if (res && res.faviconUrl) {
                deferred.resolve({ faviconUrl: res.faviconUrl, found: true });
            } else {
                deferred.resolve({ faviconUrl: GENERIC_GLOBE_URL, found: false });
            }
        }).fail(function () {
            deferred.resolve({ faviconUrl: GENERIC_GLOBE_URL, found: false });
        });
        return deferred.promise;
    }
    
    function saveCustomFavicon(payload) {
        var deferred = Q.defer();
        jQuery.ajax({
            url: '/api/favicon/custom',
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify(payload || {}),
            dataType: 'json'
        }).done(function (res) {
            if (res && res.faviconUrl) {
                deferred.resolve(res.faviconUrl);
            } else {
                deferred.reject(new Error('Could not save custom favicon.'));
            }
        }).fail(function (xhr) {
            var msg = 'Could not load custom favicon.';
            try {
                var parsed = xhr && xhr.responseJSON;
                if (parsed && parsed.error) {
                    msg = parsed.error;
                }
            } catch (e) {}
            deferred.reject(new Error(msg));
        });
        return deferred.promise;
    }
    
    function updateMany(feeds) {
        var queue = (feeds || []).concat();
        if (queue.length === 0) {
            return;
        }
        var concurrency = Math.min(4, queue.length);
        
        function next() {
            if (queue.length > 0) {
                return updateOne(queue.pop()).then(next);
            }
        }
        
        for (var i = 0; i < concurrency; i += 1) {
            next();
        }
    }
    
    function repairMissing(feeds) {
        var liveFeeds = (feeds || []).filter(function (f) {
            return f && f.url && f.url.indexOf('sample://') !== 0;
        });
        if (liveFeeds.length === 0) {
            return;
        }
        
        // Enforce non-auto modes locally without remote requests
        liveFeeds.forEach(function (f) {
            if (f.faviconMode === 'none') {
                if (f.favicon !== undefined) {
                    f.favicon = undefined;
                }
            } else if (f.faviconMode === 'generic') {
                if (f.favicon !== GENERIC_GLOBE_URL) {
                    f.favicon = GENERIC_GLOBE_URL;
                }
            } else if (f.faviconMode === 'nik') {
                if (f.favicon !== NIK_ICON_URL) {
                    f.favicon = NIK_ICON_URL;
                }
            } else if (f.faviconMode === 'custom' && f.customFavicon) {
                if (f.favicon !== f.customFavicon) {
                    f.favicon = f.customFavicon;
                }
            }
        });
        
        var autoFeeds = liveFeeds.filter(function (f) {
            return (f.faviconMode || 'auto') === 'auto';
        });
        if (autoFeeds.length === 0) {
            return;
        }
        
        var refreshAllOnce = !localStorage.faviconPipelineV3;
        if (refreshAllOnce) {
            localStorage.faviconPipelineV3 = '1';
            var needInitial = autoFeeds.filter(function (f) {
                return !f.favicon;
            });
            if (needInitial.length > 0) {
                updateMany(needInitial);
            }
        }
        
        var localPaths = [];
        autoFeeds.forEach(function (f) {
            if (f.favicon && f.favicon.indexOf('/favicons/') === 0) {
                localPaths.push(f.favicon.split('?')[0]);
            }
        });
        
        if (localPaths.length === 0) {
            var missingOnly = autoFeeds.filter(function (f) { return !f.favicon; });
            if (missingOnly.length > 0) {
                updateMany(missingOnly);
            }
            return;
        }
        
        jQuery.ajax({
            url: '/api/favicons/check',
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({ urls: localPaths }),
            dataType: 'json'
        }).done(function (res) {
            var missingMap = {};
            if (res && Array.isArray(res.missing)) {
                res.missing.forEach(function (u) {
                    missingMap[u] = true;
                });
            }
            var toFetch = autoFeeds.filter(function (f) {
                if (!f.favicon) {
                    return true;
                }
                if (f.favicon.indexOf('/favicons/') === 0) {
                    return Boolean(missingMap[f.favicon.split('?')[0]]);
                }
                return false;
            });
            updateMany(toFetch);
        }).fail(function () {
            var missingOnly = autoFeeds.filter(function (f) { return !f.favicon; });
            updateMany(missingOnly);
        });
    }
    
    return {
        GENERIC_GLOBE_URL: GENERIC_GLOBE_URL,
        NIK_ICON_URL: NIK_ICON_URL,
        updateOne: updateOne,
        updateMany: updateMany,
        refetchPreview: refetchPreview,
        saveCustomFavicon: saveCustomFavicon,
        repairMissing: repairMissing,
        deleteFaviconIfHas: deleteFaviconIfHas
    };
    
});