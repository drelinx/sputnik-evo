'use strict';

sputnik.factory('downloadService', function ($rootScope, net, feedParser, config, feedsService, articlesService, feedsWaitingRoom) {
    
    var Q = require('q');
    
    var isWorking = false;
    var cancelRequested = false;
    var activeDownloadDeferred = null;
    var activeFetchQueue = null;
    var activeFetchDeferred = null;
    
    //-----------------------------------------------------
    // Helper functions
    //-----------------------------------------------------
    
    function daysToMs(days) {
        return days * 24 * 60 * 60 * 1000;
    }
    
    function getActivityBaskets() {
        var hi = [];
        var lo = [];
        
        var now = Date.now();
        var lastDownload = config.lastFeedsDownload;
        
        // if lastDownload was more than 3 days ago we want to download everything as hi basket
        // because if someone launches the app every 3 days or less often he/she can see the article 6 days after its publication
        if (now - lastDownload > daysToMs(3)) {
            lastDownload = 0;
        }
        
        // force lastDownload to be at least 24 hours ago even if it was 1 minute ago
        if (now - lastDownload < daysToMs(1)) {
            lastDownload = now - daysToMs(1);
        }
        
        var hoursSinceLast = (now - lastDownload) / (60 * 60 * 1000);
        
        feedsService.feeds.forEach(function (feed) {
            if (feed.paused || (feed.url && feed.url.indexOf('sample://') === 0)) {
                return;
            }
            var intervalMin = typeof feed.updateIntervalMinutes === 'number' ? feed.updateIntervalMinutes : 360;
            // Manual refresh only (0): skip automatic/bulk download once initial check has occurred
            if (intervalMin === 0 && feed.lastChecked) {
                return;
            }
            if (!feed.lastChecked) {
                hi.push(feed.url);
                return;
            }
            var elapsedMin = (now - feed.lastChecked) / (60 * 1000);
            if (intervalMin > 0 && elapsedMin >= intervalMin) {
                hi.push(feed.url);
                return;
            }
            // if probability that there is something new on this feed is greater than 33%
            // put it into hi basket, otherwise into lo
            var feedAverageActivity = feed.averageActivity || 0;
            if (hoursSinceLast >= feedAverageActivity * 0.33) {
                hi.push(feed.url);
            } else {
                lo.push(feed.url);
            }
        });
        
        // if hi basket is empty switch lo as hi (only among non-manual feeds)
        if (hi.length === 0) {
            hi = lo;
            lo = [];
        }
        
        return {
            hi: hi,
            lo: lo
        };
    }
    
    /**
     * Returns average time gap (in hours) between most recent articles publications.
     */
    function calculateAverageActivity(articles) {
        var index = 0;
        // count gap for 5 latest articles, or less if list not that long
        var endIndex = Math.min(5, articles.length);
        // now as the reference point to first article
        var prev = Date.now();
        var gaps = [];
        
        while (index < endIndex) {
            if (!articles[index].pubDate) {
                // if feed doesn't specify pubDate of rticles assume super active 
                return 0;
            }
            var curr = articles[index].pubDate.getTime();
            gaps.push(prev - curr);
            prev = curr;
            index += 1;
        }
        
        if (gaps.length === 0) {
            return 0;
        }
        var sum = gaps.reduce(function(a, b) { return a + b }, 0);
        // average in miliseconds
        var avg = sum / gaps.length;
        
        // avarage in hours
        return Math.round(avg / (1000 * 60 * 60));
    }
    
    function fetchFeeds(feedUrls) {
        var deferred = Q.defer();
        var completed = 0;
        var total = feedUrls.length;
        var simultaneousTasks = 5;
        var workingTasks = 0;
        var timeoutsInARow = 0;
        activeFetchQueue = feedUrls;
        activeFetchDeferred = deferred;
        
        function notify(url, status) {
            if (cancelRequested) {
                workingTasks -= 1;
                return;
            }
            
            workingTasks -= 1;
            completed += 1;
            
            if (timeoutsInARow >= 5 || timeoutsInARow === total) {
                deferred.reject('No connection');
                return;
            }
            
            deferred.notify({
                completed: completed,
                total: total,
                url: url,
                status: status
            });
            
            if (completed < total && !cancelRequested) {
                next();
            } else {
                deferred.resolve();
            }
        }
        
        function fetch(url) {
            if (cancelRequested) {
                return;
            }
            workingTasks += 1;
            
            net.getUrl(url, { timeout: 10000 }).then(function (buff) {
                if (cancelRequested) {
                    workingTasks -= 1;
                    return;
                }
                timeoutsInARow = 0;
                
                parseFeed(url, buff).then(function () {
                    notify(url, 'ok');
                }, function () {
                    var badFeed = feedsService.getFeedByUrl(url);
                    if (badFeed) {
                        badFeed.healthStatus = 'dead';
                        badFeed.healthLabel = 'Invalid feed';
                        badFeed.healthDetail = 'URL responded, but XML is not valid RSS/Atom';
                        badFeed.healthCheckedAt = Date.now();
                        $rootScope.$broadcast('feedHealthUpdated', badFeed);
                    }
                    notify(url, 'parseError');
                });
                
            }, function (err) {
                if (cancelRequested) {
                    workingTasks -= 1;
                    return;
                }
                var failFeed = feedsService.getFeedByUrl(url);
                var nowTs = Date.now();
                switch (err && err.code) {
                    case '404':
                        if (failFeed) {
                            failFeed.healthStatus = 'dead';
                            failFeed.healthLabel = '404 Not Found';
                            failFeed.healthDetail = 'Feed address returned HTTP 404 (not found)';
                            failFeed.healthCheckedAt = nowTs;
                            $rootScope.$broadcast('feedHealthUpdated', failFeed);
                        }
                        notify(url, '404');
                        break;
                    default:
                        if (failFeed) {
                            failFeed.healthStatus = 'dead';
                            failFeed.healthLabel = (err && err.message && err.message.indexOf('HTTP ') === 0) ? err.message : 'Offline / Unreachable';
                            failFeed.healthDetail = (err && err.message) ? ('Could not reach feed: ' + err.message) : 'Could not reach feed server';
                            failFeed.healthCheckedAt = nowTs;
                            $rootScope.$broadcast('feedHealthUpdated', failFeed);
                        }
                        timeoutsInARow += 1;
                        notify(url, 'connectionError');
                        break;
                }
            });
        }
        
        function next() {
            if (!cancelRequested && feedUrls.length > 0) {
                fetch(feedUrls.pop());
                if (workingTasks < simultaneousTasks) {
                    next();
                }
            }
        }
        
        if (feedUrls.length === 0) {
            deferred.resolve();
        } else {
            next();
        }
        
        return deferred.promise;
    }
    
    function fetchFeedsBackground(feedUrls) {
        var deferred = Q.defer();
        var completed = 0;
        var total = feedUrls.length;
        var simultaneousTasks = 3;
        var workingTasks = 0;
        
        function notify() {
            workingTasks -= 1;
            completed += 1;
            if (completed < total) {
                next();
            } else {
                deferred.resolve();
            }
        }
        
        function fetch(url) {
            workingTasks += 1;
            net.getUrl(url)
            .then(function (buff) {
                feedsWaitingRoom.storeOne(url, buff)
                .then(notify);
            }, notify);
            
        }
        
        function next() {
            if (feedUrls.length > 0) {
                fetch(feedUrls.pop());
                if (workingTasks < simultaneousTasks) {
                    next();
                }
            }
        }
        
        if (feedUrls.length === 0) {
            deferred.resolve();
        } else {
            next();
        }
        
        return deferred.promise;
    }
    
    function parseFeed(url, feedBuff) {
        var def = Q.defer();
        
        feedParser.parse(feedBuff)
        .then(function (result) {
            feedsService.digestFeedMeta(url, result.meta);
            var feed = feedsService.getFeedByUrl(url);
            var digestOptions = {};
            if (feed) {
                var nowTs = Date.now();
                feed.averageActivity = calculateAverageActivity(result.articles);
                feed.lastChecked = nowTs;
                var latestPubTime = null;
                (result.articles || []).forEach(function (a) {
                    if (a && a.pubDate) {
                        var t = new Date(a.pubDate).getTime();
                        if (Number.isFinite(t) && (latestPubTime === null || t > latestPubTime)) {
                            latestPubTime = t;
                        }
                    }
                });
                var ninetyDaysAgo = nowTs - (90 * 24 * 60 * 60 * 1000);
                if (!result.articles || result.articles.length === 0 || (latestPubTime !== null && latestPubTime < ninetyDaysAgo)) {
                    feed.healthStatus = 'dormant';
                    feed.healthLabel = 'Dormant';
                    feed.healthDetail = (!result.articles || result.articles.length === 0)
                        ? 'Feed reachable, 0 items'
                        : 'Reachable, no posts in 90+ days';
                } else {
                    feed.healthStatus = 'healthy';
                    feed.healthLabel = 'Healthy';
                    feed.healthDetail = result.articles.length + ' items reachable';
                }
                feed.healthCheckedAt = nowTs;
                $rootScope.$broadcast('feedHealthUpdated', feed);
                digestOptions.feedCategory = feed.category || '';
                digestOptions.maxDeletedArticles = config.limitDeletedArticles ? config.maxDeletedArticles : null;
                if (typeof feed.maxEntries === 'number' && feed.maxEntries >= 1) {
                    digestOptions.maxEntries = feed.maxEntries;
                    digestOptions.excludePinnedFromCap = Boolean(config.excludePinnedFromFeedCap);
                }
                if (feed.entryContentMode) {
                    digestOptions.entryContentMode = feed.entryContentMode;
                }
            }
            return articlesService.digest(url, result.articles, digestOptions);
        }, def.reject)
        .then(def.resolve);
        
        return def.promise;
    }
    
    function parseWaitingRoom() {
        var def = Q.defer();
        
        function tick() {
            feedsWaitingRoom.getOne()
            .then(function (result) {
                parseFeed(result.url, result.data).then(tick, tick);
            }, def.resolve);
            // resolve on error, because waiting room returns error when has no feeds left
        }
        
        tick();
        
        return def.promise;
    }
    
    //-----------------------------------------------------
    // API methods
    //-----------------------------------------------------
    
    function download() {
        var deferred = Q.defer();
        var baskets = getActivityBaskets();
        
        console.log('Baskets to download ->');
        console.log('HI: ' + baskets.hi.length);
        console.log('LO: ' + baskets.lo.length);
        
        cancelRequested = false;
        isWorking = true;
        activeDownloadDeferred = deferred;
        
        config.lastFeedsDownload = Date.now();
        
        var parseWaitingPromise = parseWaitingRoom();
        
        var downloadPromise = fetchFeeds(baskets.hi);
        
        downloadPromise.then(null,
        function (message) {
            isWorking = false;
            activeDownloadDeferred = null;
            deferred.reject(message);
        },
        function (progress) {
            if (progress.status === 'connectionError') {
                // if timeout occured try to download again with lo basket,
                // which is more timeout friendly
                console.log('TIMEOUT: ' + progress.url);
                baskets.lo.push(progress.url);
            }
            deferred.notify(progress);
        });
        
        Q.all([ parseWaitingPromise, downloadPromise ])
        .then(function () {
            isWorking = false;
            activeDownloadDeferred = null;
            if (cancelRequested) {
                deferred.reject('Cancelled');
                return;
            }
            // after main job start lo basket in background
            deferred.resolve({
                backgroundJob: fetchFeedsBackground(baskets.lo)
            });
        });
        
        return deferred.promise;
    }
    
    function stop() {
        if (!isWorking) {
            return;
        }
        cancelRequested = true;
        isWorking = false;
        if (Array.isArray(activeFetchQueue)) {
            activeFetchQueue.length = 0;
        }
        if (activeFetchDeferred) {
            activeFetchDeferred.reject('Cancelled');
            activeFetchDeferred = null;
        }
        if (activeDownloadDeferred) {
            activeDownloadDeferred.reject('Cancelled');
            activeDownloadDeferred = null;
        }
    }
    
    function downloadFeedsSubset(feedUrls) {
        var deferred = Q.defer();
        var liveUrls = (feedUrls || []).filter(function (url) {
            var feed = feedsService.getFeedByUrl(url);
            return url && url.indexOf('sample://') !== 0 && (!feed || !feed.paused);
        });
        if (liveUrls.length === 0) {
            deferred.resolve({ updated: 0 });
            return deferred.promise;
        }
        cancelRequested = false;
        isWorking = true;
        fetchFeeds(liveUrls).then(function () {
            isWorking = false;
            deferred.resolve({ updated: liveUrls.length });
        }, function (err) {
            isWorking = false;
            deferred.reject(err);
        }, function (progress) {
            deferred.notify(progress);
        });
        return deferred.promise;
    }
    
    function downloadDueFeeds() {
        var deferred = Q.defer();
        if (isWorking) {
            deferred.resolve({ updated: 0 });
            return deferred.promise;
        }
        var now = Date.now();
        var dueUrls = [];
        feedsService.feeds.forEach(function (feed) {
            if (feed.paused || (feed.url && feed.url.indexOf('sample://') === 0)) {
                return;
            }
            var intervalMin = typeof feed.updateIntervalMinutes === 'number' ? feed.updateIntervalMinutes : 360;
            if (intervalMin <= 0) {
                return;
            }
            var last = feed.lastChecked || 0;
            if ((now - last) >= intervalMin * 60 * 1000) {
                dueUrls.push(feed.url);
            }
        });
        if (dueUrls.length === 0) {
            deferred.resolve({ updated: 0 });
            return deferred.promise;
        }
        return downloadFeedsSubset(dueUrls);
    }
    
    return  {
        download: download,
        stop: stop,
        downloadFeedsSubset: downloadFeedsSubset,
        downloadDueFeeds: downloadDueFeeds,
        get isWorking() {
            return isWorking;
        },
        
        // exposed only for testing
        calculateAverageActivity: calculateAverageActivity,
        getActivityBaskets: getActivityBaskets
    };
});