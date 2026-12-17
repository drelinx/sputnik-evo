'use strict';

function StatsCtrl($scope, feedsService, articlesService) {

    $scope.activeTab = 'overview'; // 'overview' | 'breakdown'
    $scope.loading = true;
    $scope.checkingHealth = false;
    $scope.sortKey = 'unread';
    $scope.sortDesc = true;
    $scope.summary = {};
    $scope.feedRows = [];
    $scope.dormantDeadRows = [];
    $scope.topFeedBars = [];
    $scope.dailyBars = [];
    $scope.folderRows = [];
    $scope.tagRows = [];
    $scope.charts = {};

    var DORMANT_DAYS = 90;
    var DAY_MS = 24 * 60 * 60 * 1000;

    $scope.setActiveTab = function (tab) {
        if (tab === 'overview' || tab === 'breakdown') {
            $scope.activeTab = tab;
        }
    };

    function safeApply() {
        if (!$scope.$$phase && !$scope.$root.$$phase) {
            $scope.$apply();
        }
    }

    function formatBytes(bytes) {
        var b = Number(bytes) || 0;
        if (b < 1024) {
            return b + ' B';
        }
        var kb = b / 1024;
        if (kb < 1024) {
            return kb.toFixed(1) + ' KB';
        }
        return (kb / 1024).toFixed(2) + ' MB';
    }

    function formatDurationFromWords(words) {
        var mins = Math.round((Number(words) || 0) / 210);
        if (mins <= 0) {
            return '0 min';
        }
        if (mins < 60) {
            return '~' + mins + ' min';
        }
        var hrs = Math.floor(mins / 60);
        var rem = mins % 60;
        return '~' + hrs + 'h ' + rem + 'm';
    }

    function formatShortDate(ts) {
        if (!ts) {
            return '—';
        }
        try {
            return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        } catch (e) {
            return '—';
        }
    }

    function formatRelative(ts) {
        if (!ts) {
            return '—';
        }
        var diff = Math.max(0, Date.now() - ts);
        var mins = Math.floor(diff / 60000);
        if (mins < 1) { return 'just now'; }
        if (mins < 60) { return mins + 'm ago'; }
        var hrs = Math.floor(mins / 60);
        if (hrs < 24) { return hrs + 'h ago'; }
        var days = Math.floor(hrs / 24);
        if (days < 14) { return days + 'd ago'; }
        return formatShortDate(ts);
    }

    function makeMonogram(title) {
        var clean = String(title || '').replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
        if (!clean) { return '?'; }
        var parts = clean.split(/\s+/);
        if (parts.length >= 2) {
            return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
        }
        return clean.slice(0, 2).toUpperCase();
    }

    function classifyFeedActivity(feed, latestPubTime, totalStories) {
        if (feed.healthStatus === 'dead') {
            return {
                bucket: 'dead',
                badgeClass: 'dead',
                label: feed.healthLabel || 'Unreachable',
                reason: feed.healthDetail || 'Last health check failed'
            };
        }
        if (feed.paused) {
            return {
                bucket: 'paused',
                badgeClass: 'paused',
                label: 'Paused',
                reason: 'Updates paused by user'
            };
        }
        if (feed.healthStatus === 'dormant') {
            return {
                bucket: 'dormant',
                badgeClass: 'dormant',
                label: 'Dormant',
                reason: feed.healthDetail || 'No posts in 90+ days'
            };
        }
        if (latestPubTime) {
            var daysSince = Math.floor((Date.now() - latestPubTime) / DAY_MS);
            if (daysSince >= DORMANT_DAYS) {
                return {
                    bucket: 'dormant',
                    badgeClass: 'dormant',
                    label: 'Dormant',
                    reason: 'No new stories in ' + daysSince + ' days'
                };
            }
        } else if (totalStories === 0) {
            return {
                bucket: 'dormant',
                badgeClass: 'dormant',
                label: 'Dormant',
                reason: '0 stories archived so far'
            };
        }
        if (feed.healthStatus === 'offline') {
            return {
                bucket: 'healthy',
                badgeClass: 'offline',
                label: 'Offline edition',
                reason: 'Built-in sample feed'
            };
        }
        return {
            bucket: 'healthy',
            badgeClass: 'healthy',
            label: feed.healthStatus === 'healthy' ? 'Healthy' : 'Active',
            reason: latestPubTime ? ('Last post ' + formatRelative(latestPubTime)) : 'Active'
        };
    }

    function buildDonutSegments(segments, radius) {
        var circumference = 2 * Math.PI * radius;
        var total = segments.reduce(function (acc, s) { return acc + s.value; }, 0);
        var offset = 0;
        if (total <= 0) {
            return [];
        }
        return segments.filter(function (s) { return s.value > 0; }).map(function (s) {
            var len = (s.value / total) * circumference;
            var seg = {
                label: s.label,
                value: s.value,
                color: s.color,
                dashArray: len.toFixed(2) + ' ' + Math.max(0, circumference - len).toFixed(2),
                dashOffset: (-offset).toFixed(2)
            };
            offset += len;
            return seg;
        });
    }

    function buildStatsView(data) {
        var feeds = feedsService.feeds || [];
        var tags = articlesService.allTags || [];
        var byFeed = (data && data.byFeed) || {};
        var byTagId = (data && data.byTagId) || {};

        var activeFeeds = 0;
        var pausedFeeds = 0;
        var liveFeeds = 0;
        var offlineFeeds = 0;
        var healthyFeedsCount = 0;
        var dormantFeedsCount = 0;
        var deadFeedsCount = 0;
        var uncategorizedFeeds = 0;
        var folderMap = {};
        var dormantDeadRows = [];

        var feedRows = feeds.map(function (feed) {
            var fStats = byFeed[feed.url] || {};
            var isPaused = Boolean(feed.paused);
            var isLive = Boolean(feed.url && feed.url.indexOf('sample://') !== 0);
            var folderName = feed.category || 'Uncategorized';

            if (isPaused) { pausedFeeds += 1; } else { activeFeeds += 1; }
            if (isLive) { liveFeeds += 1; } else { offlineFeeds += 1; }
            if (!feed.category) { uncategorizedFeeds += 1; }

            var total = fStats.total || 0;
            var read = fStats.read || 0;
            var unread = fStats.unread || 0;
            var readPercent = total > 0 ? Math.round((read / total) * 100) : 0;
            var avgWords = total > 0 ? Math.round((fStats.totalWords || 0) / total) : 0;
            var latestPubTime = fStats.latestPubTime || 0;
            var daysSincePost = latestPubTime ? Math.floor((Date.now() - latestPubTime) / DAY_MS) : null;

            var statusInfo = classifyFeedActivity(feed, latestPubTime, total);
            if (statusInfo.bucket === 'dead') { deadFeedsCount += 1; }
            else if (statusInfo.bucket === 'dormant') { dormantFeedsCount += 1; }
            else if (statusInfo.bucket === 'healthy') { healthyFeedsCount += 1; }

            if (statusInfo.bucket === 'dead' || statusInfo.bucket === 'dormant') {
                dormantDeadRows.push({
                    title: feed.title || feed.url,
                    url: feed.url,
                    category: folderName,
                    favicon: feed.favicon,
                    faviconUnderlay: feed.faviconUnderlay,
                    monogram: makeMonogram(feed.title || feed.url),
                    statusBucket: statusInfo.bucket,
                    statusLabel: statusInfo.label,
                    reason: statusInfo.reason,
                    total: total,
                    latestPubLabel: formatRelative(latestPubTime)
                });
            }

            if (!folderMap[folderName]) {
                folderMap[folderName] = {
                    name: folderName,
                    isUncategorized: !feed.category,
                    feedsCount: 0,
                    total: 0,
                    read: 0,
                    unread: 0,
                    saved: 0
                };
            }
            folderMap[folderName].feedsCount += 1;
            folderMap[folderName].total += total;
            folderMap[folderName].read += read;
            folderMap[folderName].unread += unread;
            folderMap[folderName].saved += (fStats.saved || 0);

            return {
                title: feed.title || feed.url,
                url: feed.url,
                siteUrl: feed.siteUrl,
                category: folderName,
                paused: isPaused,
                isLive: isLive,
                favicon: feed.favicon,
                faviconUnderlay: feed.faviconUnderlay,
                monogram: makeMonogram(feed.title || feed.url),
                statusBucket: statusInfo.bucket,
                statusBadgeClass: statusInfo.badgeClass,
                statusLabel: statusInfo.label,
                statusReason: statusInfo.reason,
                daysSincePost: daysSincePost,
                total: total,
                read: read,
                unread: unread,
                readPercent: readPercent,
                saved: fStats.saved || 0,
                notes: fStats.notes || 0,
                tagged: fStats.tagged || 0,
                withImages: fStats.withImages || 0,
                last7d: fStats.last7d || 0,
                avgWords: avgWords,
                latestPubTime: latestPubTime,
                latestPubLabel: formatRelative(latestPubTime),
                lastCheckedLabel: formatRelative(feed.lastChecked)
            };
        });

        dormantDeadRows.sort(function (a, b) {
            if (a.statusBucket !== b.statusBucket) {
                return a.statusBucket === 'dead' ? -1 : 1;
            }
            return a.title.localeCompare(b.title);
        });

        var totalArticles = (data && data.totalArticles) || 0;
        var totalRead = (data && data.totalRead) || 0;
        var totalUnread = (data && data.totalUnread) || 0;
        var readPercent = totalArticles > 0 ? Math.round((totalRead / totalArticles) * 100) : 0;

        // 14-day daily chart bars
        var rawDaily = (data && Array.isArray(data.dailyVolume14d)) ? data.dailyVolume14d : [];
        var maxDaily = 1;
        rawDaily.forEach(function (d) {
            if (d.count > maxDaily) { maxDaily = d.count; }
        });
        $scope.dailyBars = rawDaily.map(function (d, idx) {
            var heightPx = d.count > 0 ? Math.max(8, Math.round((d.count / maxDaily) * 86)) : 3;
            return {
                label: d.label,
                shortLabel: (idx % 3 === 0 || idx === rawDaily.length - 1) ? d.label : '',
                count: d.count,
                x: idx * 24 + 4,
                y: 94 - heightPx,
                height: heightPx,
                isZero: d.count === 0
            };
        });

        // Read vs Unread & Feed Health SVG Donuts (radius = 32)
        var readCirc = 2 * Math.PI * 32;
        var readLen = (readPercent / 100) * readCirc;
        var healthSegments = buildDonutSegments([
            { label: 'Active', value: healthyFeedsCount, color: '#1a93a0' },
            { label: 'Dormant', value: dormantFeedsCount, color: '#dc8b1e' },
            { label: 'Dead / Error', value: deadFeedsCount, color: '#d50b49' },
            { label: 'Paused', value: pausedFeeds, color: '#9c969a' }
        ], 32);

        $scope.charts = {
            readDashArray: readLen.toFixed(2) + ' ' + Math.max(0, readCirc - readLen).toFixed(2),
            healthSegments: healthSegments,
            healthyFeedsCount: healthyFeedsCount,
            dormantFeedsCount: dormantFeedsCount,
            deadFeedsCount: deadFeedsCount,
            pausedFeeds: pausedFeeds
        };

        // Top 6 feeds by total stories (stacked Read vs Unread)
        var sortedByVol = feedRows.slice().sort(function (a, b) {
            if (b.total !== a.total) { return b.total - a.total; }
            return b.unread - a.unread;
        }).slice(0, 6);
        var maxFeedVol = sortedByVol.length > 0 && sortedByVol[0].total > 0 ? sortedByVol[0].total : 1;
        $scope.topFeedBars = sortedByVol.map(function (r) {
            return {
                title: r.title,
                total: r.total,
                read: r.read,
                unread: r.unread,
                readWidthPct: Math.round((r.read / maxFeedVol) * 100),
                unreadWidthPct: Math.round((r.unread / maxFeedVol) * 100)
            };
        });

        var folderRows = Object.keys(folderMap).map(function (key) {
            var item = folderMap[key];
            item.readPercent = item.total > 0 ? Math.round((item.read / item.total) * 100) : 0;
            item.sharePercent = totalArticles > 0 ? Math.round((item.total / totalArticles) * 100) : 0;
            return item;
        });
        folderRows.sort(function (a, b) {
            if (a.isUncategorized !== b.isUncategorized) {
                return a.isUncategorized ? 1 : -1;
            }
            if (b.total !== a.total) {
                return b.total - a.total;
            }
            return a.name.localeCompare(b.name);
        });

        var maxTagCount = 0;
        var tagRows = tags.map(function (t) {
            var count = byTagId[t._id] || byTagId[t.id] || 0;
            if (count > maxTagCount) {
                maxTagCount = count;
            }
            return {
                id: t._id || t.id,
                name: t.name,
                colorStyle: t.colorStyle,
                count: count
            };
        });
        tagRows.forEach(function (tr) {
            tr.barPercent = maxTagCount > 0 ? Math.round((tr.count / maxTagCount) * 100) : 0;
        });
        tagRows.sort(function (a, b) {
            if (b.count !== a.count) {
                return b.count - a.count;
            }
            return a.name.localeCompare(b.name);
        });

        $scope.summary = {
            totalFeeds: feeds.length,
            activeFeeds: activeFeeds,
            pausedFeeds: pausedFeeds,
            liveFeeds: liveFeeds,
            offlineFeeds: offlineFeeds,
            healthyFeedsCount: healthyFeedsCount,
            dormantFeedsCount: dormantFeedsCount,
            deadFeedsCount: deadFeedsCount,
            dormantAndDeadCount: dormantFeedsCount + deadFeedsCount,
            foldersCount: (feedsService.categoriesNames || []).length,
            uncategorizedFeeds: uncategorizedFeeds,
            totalArticles: totalArticles,
            totalRead: totalRead,
            totalUnread: totalUnread,
            readPercent: readPercent,
            totalSaved: (data && data.totalSaved) || 0,
            totalNotes: (data && data.totalNotes) || 0,
            totalTaggedArticles: (data && data.totalTaggedArticles) || 0,
            totalWithImages: (data && data.totalWithImages) || 0,
            totalAudio: (data && data.totalAudio) || 0,
            totalAbandoned: (data && data.totalAbandoned) || 0,
            totalDeleted: (data && data.totalDeleted) || 0,
            totalTags: (data && data.totalTags) || tags.length,
            totalWords: (data && data.totalWords) || 0,
            unreadWords: (data && data.unreadWords) || 0,
            avgWordsPerArticle: (data && data.avgWordsPerArticle) || 0,
            unreadDuration: formatDurationFromWords(data && data.unreadWords),
            last24h: (data && data.last24h) || 0,
            last7d: (data && data.last7d) || 0,
            last30d: (data && data.last30d) || 0,
            oldestPubDate: formatShortDate(data && data.oldestPubTime),
            newestPubDate: formatShortDate(data && data.newestPubTime),
            dbSizeFormatted: formatBytes(data && data.dbSize)
        };

        $scope.feedRows = feedRows;
        $scope.dormantDeadRows = dormantDeadRows;
        $scope.folderRows = folderRows;
        $scope.tagRows = tagRows;
        sortFeedRows();
    }

    function sortFeedRows() {
        var key = $scope.sortKey;
        var dir = $scope.sortDesc ? -1 : 1;
        $scope.feedRows.sort(function (a, b) {
            if (key === 'title') {
                return a.title.localeCompare(b.title) * dir;
            }
            var va = Number(a[key]) || 0;
            var vb = Number(b[key]) || 0;
            if (va !== vb) {
                return (va - vb) * dir;
            }
            return a.title.localeCompare(b.title);
        });
    }

    $scope.setSort = function (key) {
        if ($scope.sortKey === key) {
            $scope.sortDesc = !$scope.sortDesc;
        } else {
            $scope.sortKey = key;
            $scope.sortDesc = key !== 'title';
        }
        sortFeedRows();
    };

    $scope.checkAllFeedsHealth = function () {
        if ($scope.checkingHealth || !feedsService.feeds || feedsService.feeds.length === 0) {
            return;
        }
        $scope.checkingHealth = true;
        feedsService.checkAllFeedsHealth().then(function () {
            $scope.checkingHealth = false;
            $scope.loadStats();
            $scope.$emit('showNotification', 'Feed health check complete.');
        }, function () {
            $scope.checkingHealth = false;
            safeApply();
        });
    };

    $scope.loadStats = function () {
        $scope.loading = true;
        articlesService.getDetailedStats().then(function (data) {
            buildStatsView(data);
            $scope.loading = false;
            safeApply();
        }, function () {
            $scope.loading = false;
            safeApply();
        });
    };

    $scope.$on('changed', $scope.loadStats);
    $scope.$on('statsUpdated', $scope.loadStats);
    $scope.$on('tagsListChanged', $scope.loadStats);
    $scope.$on('workspaceReplaced', $scope.loadStats);
    $scope.$on('feedHealthUpdated', function () {
        $scope.loadStats();
    });

    $scope.loadStats();
}
