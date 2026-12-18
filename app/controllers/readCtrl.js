'use strict';

function ReadCtrl($scope, $window, feedsService, articlesService, downloadService, config, net, feedParser, faviconsService) {
    
    var Q = require('q');
    var scout = require('./helpers/feedScout');
    
    var pageIndex = 0;
    var articlesPerPage = config.articlesPerPage;
    var presentedArticles = [];
    $scope.unreadBeforeThisPage = 0;
    $scope.unreadAfterThisPage = 0;
    $scope.config = config;
    $scope.stats = articlesService.stats;
    $scope.smartView = 'all'; // 'today' | 'unread' | 'saved' | 'tagged' | 'points' | 'trash' | 'all' | 'category'
    $scope.onlyUnreadFilter = false;
    $scope.timeFilter = 'all'; // 'all' | 'week' | 'month'
    $scope.searchQuery = '';
    $scope.showTypographyMenu = false;
    $scope.showTimeMenu = false;
    $scope.showTagMenu = false;
    $scope.showPointsMenu = false;
    $scope.showSortMenu = false;
    $scope.pointsFilter = null;
    $scope.pointScale = [1, 2, 3, 4, 5];
    $scope.pointsDescScale = [5, 4, 3, 2, 1];
    $scope.articleSortBy = config.articleSortBy || 'published';
    $scope.articleSortDir = config.articleSortDir || 'desc';
    $scope.selectedArticle = null;
    $scope.detailOpenInListMode = false;
    $scope.showNoteEditor = false;
    $scope.ui = { noteDraft: '' };
    $scope.contextMenu = null;
    $scope.articleContextMenu = null;
    $scope.feedProps = null;
    $scope.magazineColumns = [[], [], [], []];
    $scope.refreshProgress = { completed: 0, total: 0, percent: 0 };
    
    var searchDebounceTimer = null;
    var autoMarkReadTimer = null;
    var propsCheckUrlTimeout = null;
    var lastMagColCount = 0;
    var enterStartedInField = false;
    var altEnterHandled = false;
    var lastMarkAllReadUndo = null;
    
    function clearAutoMarkReadTimer() {
        if (autoMarkReadTimer) {
            clearTimeout(autoMarkReadTimer);
            autoMarkReadTimer = null;
        }
    }
    
    function scheduleAutoMarkRead(art) {
        clearAutoMarkReadTimer();
        if (!config.autoMarkReadOnOpen || !art || art.isRead) {
            return;
        }
        if ($scope.smartView === 'trash' || $scope.state !== 'articles') {
            return;
        }
        if (config.streamViewMode !== 'split' && !$scope.detailOpenInListMode) {
            return;
        }
        autoMarkReadTimer = setTimeout(function () {
            autoMarkReadTimer = null;
            if (!config.autoMarkReadOnOpen || $scope.state !== 'articles' || $scope.smartView === 'trash') {
                return;
            }
            if ($scope.selectedArticle !== art || art.isRead) {
                return;
            }
            if (config.streamViewMode !== 'split' && !$scope.detailOpenInListMode) {
                return;
            }
            art.setIsRead(true).then(function () {
                safeApply();
            });
        }, 5000);
    }
    
    function safeApply() {
        if (!$scope.$$phase && !$scope.$root.$$phase) {
            $scope.$apply();
        }
    }
    
    function getActiveFeedUrls() {
        if ($scope.smartView === 'today' || $scope.smartView === 'unread' || $scope.smartView === 'saved' || $scope.smartView === 'tagged' || $scope.smartView === 'points' || $scope.smartView === 'trash' || $scope.smartView === 'all') {
            return feedsService.feeds.map(function (feed) {
                return feed.url;
            });
        }
        if ($scope.selectedCategory.type === 'feed') {
            return [$scope.selectedCategory.url];
        }
        return $scope.selectedCategory.feeds.map(function (feed) {
            return feed.url;
        });
    }
    
    function downloadFeeds() {
        if (feedsService.feeds.length === 0 || downloadService.isWorking) {
            return;
        }
        clearAutoMarkReadTimer();
        
        var hasLiveFeeds = feedsService.feeds.some(function (feed) {
            return !feed.paused && (!feed.url || feed.url.indexOf('sample://') !== 0);
        });
        if (!hasLiveFeeds) {
            showArticles();
            return;
        }
        
        $scope.refreshProgress = { completed: 0, total: 0, percent: 0 };
        
        downloadService.download()
        .then(showArticles,
        function (failMessage) {
            if (failMessage === 'No connection') {
                $scope.$emit('showNotification', "I couldn't load new articles. It looks like there is no internet connection.");
            } else if (failMessage === 'Cancelled') {
                $scope.$emit('showNotification', 'Feed refresh stopped.');
            }
            showArticles();
        },
        function (progress) {
            var ratio = progress.total ? Math.round(progress.completed / progress.total * 100) : 0;
            $scope.refreshProgress = {
                completed: progress.completed || 0,
                total: progress.total || 0,
                percent: ratio
            };
            angular.element('.refreshing__progress-bar').css('width', ratio + '%');
        });
        
        $scope.state = 'refreshing';
        angular.element('.refreshing__progress-bar').css('width', '0%');
    }
    
    $scope.stopRefresh = function () {
        if (!downloadService.isWorking && $scope.state !== 'refreshing') {
            return;
        }
        downloadService.stop();
        $scope.$emit('showNotification', 'Feed refresh stopped.');
        showArticles();
    };
    
    function showArticles() {
        var from = pageIndex * articlesPerPage;
        var to = from + articlesPerPage;
        
        var feedUrls = getActiveFeedUrls();
        
        var options = {};
        if ($scope.selectedTag) {
            options.tagId = $scope.selectedTag._id;
        }
        if ($scope.smartView === 'unread' || ($scope.onlyUnreadFilter && $scope.smartView !== 'trash')) {
            options.onlyUnread = true;
        }
        if ($scope.smartView === 'saved') {
            options.onlySaved = true;
        }
        if ($scope.smartView === 'tagged') {
            options.onlyTagged = true;
        }
        if ($scope.smartView === 'points') {
            options.onlyPoints = true;
        }
        if ($scope.pointsFilter && $scope.smartView !== 'trash') {
            options.pointsFilter = $scope.pointsFilter;
        }
        if ($scope.smartView === 'trash') {
            options.onlyDeleted = true;
            options.allFeeds = true;
        }
        var now = Date.now();
        var dayMs = 24 * 60 * 60 * 1000;
        if ($scope.smartView === 'today') {
            options.sinceTime = now - (30 * 60 * 60 * 1000);
        } else if ($scope.timeFilter === 'week') {
            options.sinceTime = now - (7 * dayMs);
        } else if ($scope.timeFilter === 'lastWeek') {
            options.sinceTime = now - (14 * dayMs);
            options.untilTime = now - (7 * dayMs);
        } else if ($scope.timeFilter === 'month') {
            options.sinceTime = now - (30 * dayMs);
        } else if ($scope.timeFilter === 'lastMonth') {
            options.sinceTime = now - (60 * dayMs);
            options.untilTime = now - (30 * dayMs);
        }
        if ($scope.searchQuery && $scope.searchQuery.trim() !== '') {
            options.search = $scope.searchQuery.trim();
        }
        options.sortBy = $scope.articleSortBy || 'published';
        options.sortDir = $scope.articleSortDir || 'desc';
        if (options.sortBy === 'author') {
            var feedTitles = {};
            feedsService.feeds.forEach(function (f) {
                feedTitles[f.url] = f.title || f.url;
            });
            options.feedTitles = feedTitles;
        }
        
        articlesService.getArticles(feedUrls, from, to, options)
        .then(function (result) {
            $scope.isPrevPage = (from > 0);
            $scope.isNextPage = (to < result.numAll);
            $scope.totalMatchingCount = result.numAll;
            
            $scope.unreadBeforeThisPage = result.unreadBefore;
            $scope.unreadAfterThisPage = result.unreadAfter;
            
            renderArticles(result.articles);
        });
    }
    
    function getMagazineColumnCount() {
        var w = $window.innerWidth || 1280;
        if (w >= 960) { return 4; }
        if (w >= 720) { return 3; }
        if (w >= 500) { return 2; }
        return 1;
    }
    
    function estimatePinHeight(art) {
        var h = 95;
        if (config.streamThumbnails && art.thumbnail) {
            h += 190;
        }
        if (art.title) {
            h += Math.min(90, Math.ceil(art.title.length / 26) * 22);
        }
        if (config.streamExcerpts && art.excerpt) {
            h += Math.min(85, Math.ceil(art.excerpt.length / 38) * 18);
        }
        if (art.note || art.points > 0 || (art.tags && art.tags.length > 0)) {
            h += 28;
        }
        return h;
    }
    
    function rebuildMagazineColumns(articles) {
        var colCount = getMagazineColumnCount();
        lastMagColCount = colCount;
        var cols = [];
        var heights = [];
        var i;
        for (i = 0; i < colCount; i += 1) {
            cols.push([]);
            heights.push(0);
        }
        var list = articles || [];
        for (i = 0; i < list.length; i += 1) {
            var art = list[i];
            var targetCol = 0;
            if (i < colCount) {
                targetCol = i;
            } else {
                for (var c = 1; c < colCount; c += 1) {
                    if (heights[c] < heights[targetCol]) {
                        targetCol = c;
                    }
                }
            }
            cols[targetCol].push(art);
            heights[targetCol] += estimatePinHeight(art);
        }
        $scope.magazineColumns = cols;
    }
    
    function renderArticles(articles) {
        presentedArticles = articles || [];
        $scope.presentedArticles = presentedArticles;
        rebuildMagazineColumns(presentedArticles);
        $scope.state = 'articles';
        $scope.showNoteEditor = false;
        
        if (presentedArticles.length === 0) {
            $scope.selectedArticle = null;
            $scope.detailOpenInListMode = false;
            clearAutoMarkReadTimer();
        } else {
            var keep = null;
            if ($scope.selectedArticle) {
                for (var i = 0; i < presentedArticles.length; i += 1) {
                    if (presentedArticles[i].guid === $scope.selectedArticle.guid) {
                        keep = presentedArticles[i];
                        break;
                    }
                }
            }
            $scope.selectedArticle = keep || presentedArticles[0];
            scheduleAutoMarkRead($scope.selectedArticle);
        }
        
        safeApply();
        
        var listEl = document.querySelector('.js-list-scroll');
        if (listEl) {
            listEl.scrollTop = 0;
        }
    }
    
    function markAllAsRead() {
        if ($scope.smartView === 'trash') {
            return;
        }
        var feedUrls = getActiveFeedUrls();
        if (!feedUrls || feedUrls.length === 0) {
            return;
        }
        articlesService.markAllAsReadInFeeds(feedUrls)
        .then(function (res) {
            var markedGuids = (res && Array.isArray(res.markedGuids)) ? res.markedGuids : [];
            if (markedGuids.length > 0) {
                lastMarkAllReadUndo = {
                    guids: markedGuids,
                    feedUrls: feedUrls.slice()
                };
            }
            var guidSet = {};
            markedGuids.forEach(function (g) { guidSet[g] = true; });
            presentedArticles.forEach(function (art) {
                if (guidSet[art.guid] || !art.isRead) {
                    art.isRead = true;
                }
            });
            $scope.unreadBeforeThisPage = 0;
            $scope.unreadAfterThisPage = 0;
            if (markedGuids.length > 0) {
                $scope.$emit('showNotification', 'Marked ' + markedGuids.length + ' articles as read. Press Alt+Enter to undo.');
            } else {
                $scope.$emit('showNotification', 'All articles are already marked as read.');
            }
            if ($scope.onlyUnreadFilter || $scope.smartView === 'unread') {
                showArticles();
            } else {
                safeApply();
            }
        });
    }
    
    function undoMarkAllAsRead() {
        if (!lastMarkAllReadUndo || !Array.isArray(lastMarkAllReadUndo.guids) || lastMarkAllReadUndo.guids.length === 0) {
            $scope.$emit('showNotification', 'Nothing to undo.');
            safeApply();
            return;
        }
        var undo = lastMarkAllReadUndo;
        lastMarkAllReadUndo = null;
        articlesService.restoreUnreadByGuids(undo.guids, undo.feedUrls)
        .then(function (res) {
            var restoredCount = (res && typeof res.restoredCount === 'number') ? res.restoredCount : undo.guids.length;
            var guidSet = {};
            undo.guids.forEach(function (g) { guidSet[g] = true; });
            presentedArticles.forEach(function (art) {
                if (guidSet[art.guid]) {
                    art.isRead = false;
                }
            });
            $scope.$emit('showNotification', 'Undid mark all as read (' + restoredCount + ' articles restored to unread).');
            showArticles();
        });
    }
    
    $scope.feedsTree = feedsService.tree;
    $scope.all = feedsService;
    $scope.presentedArticles = [];
    $scope.collapsedCategories = config.collapsedCategories;
    
    $scope.refresh = downloadFeeds;
    $scope.markAllAsRead = markAllAsRead;
    
    $scope.selectedCategory = $scope.all;
    $scope.selectCategory = function (cat) {
        $scope.selectedCategory = cat;
        $scope.smartView = (cat === $scope.all) ? 'all' : 'category';
        $scope.detailOpenInListMode = false;
        pageIndex = 0;
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.selectSmartView = function (viewName) {
        $scope.smartView = viewName;
        if (viewName === 'today' || viewName === 'trash') {
            $scope.timeFilter = 'all';
        }
        $scope.selectedCategory = $scope.all;
        $scope.detailOpenInListMode = false;
        pageIndex = 0;
        if (viewName === 'trash') {
            $scope.state = 'articles';
            showArticles();
            return;
        }
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.getHeaderTitle = function () {
        switch ($scope.smartView) {
            case 'today': return 'Today';
            case 'unread': return 'Unread';
            case 'saved': return 'Saved';
            case 'tagged': return 'Tagged';
            case 'points': return 'Points';
            case 'trash': return 'Recycle Bin';
            case 'all': return 'Everything';
            default: return $scope.selectedCategory ? $scope.selectedCategory.title : 'Everything';
        }
    };
    
    $scope.getHeaderUnreadCount = function () {
        if ($scope.smartView === 'trash') {
            return 0;
        }
        if ($scope.smartView === 'today' || $scope.smartView === 'unread' || $scope.smartView === 'saved' || $scope.smartView === 'tagged' || $scope.smartView === 'points' || $scope.smartView === 'all') {
            return $scope.stats.totalUnread || 0;
        }
        return $scope.selectedCategory ? ($scope.selectedCategory.unreadArticlesCount || 0) : 0;
    };
    
    $scope.setUnreadFilter = function (onlyUnread) {
        $scope.onlyUnreadFilter = Boolean(onlyUnread);
        pageIndex = 0;
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.toggleTimeFilter = function (range) {
        if ($scope.timeFilter === range) {
            $scope.timeFilter = 'all';
        } else {
            $scope.timeFilter = range;
            if ($scope.smartView === 'today') {
                $scope.smartView = 'all';
            }
        }
        pageIndex = 0;
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.selectTimeFilter = function (range) {
        $scope.timeFilter = range || 'all';
        if ($scope.timeFilter !== 'all' && $scope.smartView === 'today') {
            $scope.smartView = 'all';
        }
        $scope.showTimeMenu = false;
        pageIndex = 0;
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.getTimeFilterLabel = function () {
        switch ($scope.timeFilter) {
            case 'week': return 'This week';
            case 'lastWeek': return 'Last week';
            case 'month': return 'This month';
            case 'lastMonth': return 'Last month';
            default: return 'All time';
        }
    };
    
    $scope.toggleTimeMenu = function (evt) {
        if (evt) {
            evt.stopPropagation();
        }
        $scope.contextMenu = null;
        $scope.articleContextMenu = null;
        $scope.showTypographyMenu = false;
        $scope.showTagMenu = false;
        $scope.showPointsMenu = false;
        $scope.showSortMenu = false;
        $scope.showTimeMenu = !$scope.showTimeMenu;
    };
    
    $scope.toggleTagFilterMenu = function (evt) {
        if (evt) {
            evt.stopPropagation();
        }
        $scope.contextMenu = null;
        $scope.articleContextMenu = null;
        $scope.showTypographyMenu = false;
        $scope.showTimeMenu = false;
        $scope.showPointsMenu = false;
        $scope.showSortMenu = false;
        $scope.showTagMenu = !$scope.showTagMenu;
    };
    
    $scope.selectTagFilter = function (tag) {
        $scope.selectedTag = tag || null;
        $scope.showTagMenu = false;
        $scope.onTagSelected();
    };
    
    $scope.togglePointsFilterMenu = function (evt) {
        if (evt) {
            evt.stopPropagation();
        }
        $scope.contextMenu = null;
        $scope.articleContextMenu = null;
        $scope.showTypographyMenu = false;
        $scope.showTimeMenu = false;
        $scope.showTagMenu = false;
        $scope.showSortMenu = false;
        $scope.showPointsMenu = !$scope.showPointsMenu;
    };
    
    $scope.selectPointsFilter = function (value) {
        if (value === 'any') {
            $scope.pointsFilter = 'any';
        } else if (typeof value === 'number' && value >= 1 && value <= 5) {
            $scope.pointsFilter = value;
        } else {
            $scope.pointsFilter = null;
        }
        $scope.showPointsMenu = false;
        pageIndex = 0;
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.getPointsFilterTitle = function () {
        if ($scope.pointsFilter === 'any') {
            return 'Filtered by points: Any rated';
        }
        if (typeof $scope.pointsFilter === 'number') {
            return 'Filtered by points: ' + $scope.pointsFilter + ($scope.pointsFilter === 1 ? ' point' : ' points');
        }
        return 'Filter by points';
    };
    
    $scope.toggleSortMenu = function (evt) {
        if (evt) {
            evt.stopPropagation();
        }
        $scope.contextMenu = null;
        $scope.articleContextMenu = null;
        $scope.showTypographyMenu = false;
        $scope.showTimeMenu = false;
        $scope.showTagMenu = false;
        $scope.showPointsMenu = false;
        $scope.showSortMenu = !$scope.showSortMenu;
    };
    
    $scope.selectArticleSort = function (field) {
        $scope.articleSortBy = field || 'published';
        config.articleSortBy = $scope.articleSortBy;
        $scope.showSortMenu = false;
        pageIndex = 0;
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.selectArticleSortDir = function (dir) {
        $scope.articleSortDir = (dir === 'asc') ? 'asc' : 'desc';
        config.articleSortDir = $scope.articleSortDir;
        $scope.showSortMenu = false;
        pageIndex = 0;
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.setViewMode = function (mode) {
        config.streamViewMode = mode;
        $scope.detailOpenInListMode = false;
        if (mode === 'pinboard') {
            rebuildMagazineColumns(presentedArticles);
        }
        if (mode === 'split') {
            scheduleAutoMarkRead($scope.selectedArticle);
        } else {
            clearAutoMarkReadTimer();
        }
    };
    
    $scope.selectArticle = function (art, openDetail) {
        if (!art) { return; }
        $scope.selectedArticle = art;
        $scope.showNoteEditor = false;
        $scope.ui.noteDraft = art.note || '';
        if (openDetail || config.streamViewMode !== 'split') {
            $scope.detailOpenInListMode = true;
        }
        scheduleAutoMarkRead(art);
    };
    
    $scope.closeDetailInListMode = function () {
        $scope.detailOpenInListMode = false;
        clearAutoMarkReadTimer();
    };
    
    $scope.stepArticle = function (delta) {
        if (!presentedArticles || presentedArticles.length === 0) {
            return;
        }
        var idx = presentedArticles.indexOf($scope.selectedArticle);
        if (idx === -1) {
            $scope.selectArticle(presentedArticles[0], $scope.detailOpenInListMode);
            return;
        }
        var nextIdx = idx + delta;
        if (nextIdx >= 0 && nextIdx < presentedArticles.length) {
            $scope.selectArticle(presentedArticles[nextIdx], $scope.detailOpenInListMode);
            scrollSelectedCardIntoView(presentedArticles[nextIdx]);
        } else if (delta > 0 && $scope.isNextPage) {
            $scope.nextPage();
        } else if (delta < 0 && $scope.isPrevPage) {
            $scope.prevPage();
        }
    };
    
    function scrollSelectedCardIntoView(art, alignToTop) {
        if (!art) { return; }
        setTimeout(function () {
            var el = document.getElementById('list-' + art.id);
            if (!el) { return; }
            var listEl = document.querySelector('.js-list-scroll');
            if (alignToTop && listEl) {
                var elRect = el.getBoundingClientRect();
                var listRect = listEl.getBoundingClientRect();
                listEl.scrollTop += (elRect.top - listRect.top);
            } else if (el.scrollIntoView) {
                el.scrollIntoView({ block: 'nearest' });
            }
        }, 0);
    }
    
    $scope.hasPrevArticle = function () {
        if (!presentedArticles || presentedArticles.length === 0) { return false; }
        var idx = presentedArticles.indexOf($scope.selectedArticle);
        return idx > 0 || $scope.isPrevPage;
    };
    
    $scope.hasNextArticle = function () {
        if (!presentedArticles || presentedArticles.length === 0) { return false; }
        var idx = presentedArticles.indexOf($scope.selectedArticle);
        return (idx >= 0 && idx < presentedArticles.length - 1) || $scope.isNextPage;
    };
    
    $scope.toggleRead = function (art, evt) {
        if (evt) { evt.stopPropagation(); }
        if (!art) { return; }
        art.setIsRead(!art.isRead).then(function () {
            if (art === $scope.selectedArticle) {
                if (art.isRead) {
                    clearAutoMarkReadTimer();
                } else {
                    scheduleAutoMarkRead(art);
                }
            }
            if (($scope.onlyUnreadFilter || $scope.smartView === 'unread') && art.isRead) {
                removeArticleFromList(art);
            }
            safeApply();
        });
    };
    
    $scope.toggleSave = function (art, evt) {
        if (evt) { evt.stopPropagation(); }
        if (!art) { return; }
        art.setIsSaved(!art.isSaved).then(function () {
            $scope.$emit('showNotification', art.isSaved ? 'Article saved.' : 'Removed from saved.');
            if ($scope.smartView === 'saved' && !art.isSaved) {
                removeArticleFromList(art);
            }
            safeApply();
        });
    };
    
    function removeArticleFromList(art) {
        var idx = presentedArticles.indexOf(art);
        if (idx === -1) { return; }
        presentedArticles.splice(idx, 1);
        rebuildMagazineColumns(presentedArticles);
        $scope.totalMatchingCount = Math.max(0, ($scope.totalMatchingCount || 1) - 1);
        if ($scope.selectedArticle === art) {
            if (presentedArticles.length > 0) {
                var nextIdx = Math.min(idx, presentedArticles.length - 1);
                $scope.selectedArticle = presentedArticles[nextIdx];
            } else {
                $scope.selectedArticle = null;
                $scope.detailOpenInListMode = false;
            }
        }
    }
    
    $scope.deleteArticle = function (art, evt) {
        if (evt) { evt.stopPropagation(); }
        if (!art) { return; }
        art.setIsDeleted(true).then(function () {
            removeArticleFromList(art);
            $scope.$emit('showNotification', 'Moved to Recycle Bin (auto-emptied in 7 days).');
            safeApply();
        });
    };
    
    $scope.restoreArticle = function (art, evt) {
        if (evt) { evt.stopPropagation(); }
        if (!art) { return; }
        art.setIsDeleted(false).then(function () {
            removeArticleFromList(art);
            $scope.$emit('showNotification', 'Article restored from Recycle Bin.');
            safeApply();
        });
    };
    
    $scope.deleteArticleForever = function (art, evt) {
        if (evt) { evt.stopPropagation(); }
        if (!art) { return; }
        art.deleteForever().then(function () {
            removeArticleFromList(art);
            $scope.$emit('showNotification', 'Article permanently deleted.');
            safeApply();
        });
    };
    
    $scope.emptyTrashNow = function () {
        articlesService.emptyTrash().then(function () {
            presentedArticles = [];
            $scope.presentedArticles = [];
            $scope.selectedArticle = null;
            $scope.detailOpenInListMode = false;
            $scope.totalMatchingCount = 0;
            $scope.$emit('showNotification', 'Recycle Bin emptied.');
            safeApply();
        });
    };
    
    $scope.toggleNoteEditor = function (art) {
        if (!art) { return; }
        $scope.ui.noteDraft = art.note || '';
        $scope.showNoteEditor = !$scope.showNoteEditor;
        if ($scope.showNoteEditor) {
            setTimeout(function () {
                var input = document.querySelector('.js-note-input');
                if (input) { input.focus(); }
            }, 0);
        }
    };
    
    $scope.saveArticleNote = function (art) {
        if (!art) { return; }
        art.saveNote($scope.ui.noteDraft).then(function () {
            $scope.showNoteEditor = false;
            $scope.$emit('showNotification', art.note ? 'Marginal note saved.' : 'Note cleared.');
            safeApply();
        });
    };
    
    $scope.clearArticleNote = function (art) {
        if (!art) { return; }
        $scope.ui.noteDraft = '';
        art.saveNote('').then(function () {
            $scope.showNoteEditor = false;
            $scope.$emit('showNotification', 'Note cleared.');
            safeApply();
        });
    };
    
    $scope.openTagMenu = function (art, evt) {
        if (!art || !evt) { return; }
        evt.stopPropagation();
        $scope.$emit('showPickTagMenu', art, evt.currentTarget || evt.target);
    };
    
    $scope.copyArticleLink = function (art) {
        if (!art || !art.link) { return; }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(art.link).catch(function () {});
        } else {
            var ta = document.createElement('textarea');
            ta.value = art.link;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand('copy'); } catch (e) {}
            document.body.removeChild(ta);
        }
        $scope.$emit('showNotification', 'Link copied to clipboard.');
    };
    
    $scope.openArticleContextMenu = function (art, evt) {
        if (!art || !evt) { return; }
        $scope.contextMenu = null;
        $scope.showTypographyMenu = false;
        $scope.showTimeMenu = false;
        $scope.showTagMenu = false;
        $scope.showPointsMenu = false;
        $scope.showSortMenu = false;
        var winW = $window.innerWidth || 1000;
        var winH = $window.innerHeight || 700;
        var x = Math.min(evt.clientX, winW - 210);
        var y = Math.min(evt.clientY, winH - 250);
        $scope.articleContextMenu = {
            article: art,
            hoverPoints: 0,
            x: Math.max(8, x),
            y: Math.max(8, y)
        };
    };
    
    $scope.closeArticleContextMenu = function () {
        $scope.articleContextMenu = null;
    };
    
    $scope.setArticleContextHoverPoints = function (n) {
        if ($scope.articleContextMenu) {
            $scope.articleContextMenu.hoverPoints = n || 0;
        }
    };
    
    $scope.isContextMenuPointActive = function (n) {
        if (!$scope.articleContextMenu || !$scope.articleContextMenu.article) {
            return false;
        }
        var hover = $scope.articleContextMenu.hoverPoints || 0;
        if (hover > 0) {
            return n <= hover;
        }
        return n <= ($scope.articleContextMenu.article.points || 0);
    };
    
    $scope.articleMenuSetPoints = function (art, value, evt) {
        if (evt) {
            evt.stopPropagation();
        }
        $scope.articleContextMenu = null;
        if (!art || typeof art.setPoints !== 'function') { return; }
        var next = Math.max(0, Math.min(5, parseInt(value, 10) || 0));
        art.setPoints(next).then(function () {
            if (next === 0) {
                $scope.$emit('showNotification', 'Points cleared.');
            } else {
                $scope.$emit('showNotification', 'Assigned ' + next + (next === 1 ? ' point.' : ' points.'));
            }
            safeApply();
        });
    };
    
    $scope.articleMenuCopyLink = function (art) {
        $scope.articleContextMenu = null;
        $scope.copyArticleLink(art);
    };
    
    $scope.articleMenuToggleSave = function (art) {
        $scope.articleContextMenu = null;
        $scope.toggleSave(art);
    };
    
    $scope.onSearchChange = function () {
        if (searchDebounceTimer) {
            clearTimeout(searchDebounceTimer);
        }
        searchDebounceTimer = setTimeout(function () {
            pageIndex = 0;
            if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
                showArticles();
            }
        }, 160);
    };
    
    $scope.clearSearch = function () {
        $scope.searchQuery = '';
        pageIndex = 0;
        if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
            showArticles();
        }
    };
    
    $scope.toggleCategoryCollapse = function (cat, evt) {
        if (evt) {
            evt.stopPropagation();
        }
        var map = angular.copy(config.collapsedCategories || {});
        map[cat.title] = !map[cat.title];
        config.collapsedCategories = map;
        $scope.collapsedCategories = map;
    };
    
    $scope.setCategoryCollapsed = function (cat, collapsed) {
        $scope.contextMenu = null;
        if (!cat || cat.type !== 'category') {
            return;
        }
        var map = angular.copy(config.collapsedCategories || {});
        map[cat.title] = Boolean(collapsed);
        config.collapsedCategories = map;
        $scope.collapsedCategories = map;
    };
    
    //-----------------------------------------------------
    // Folder & Feed Context Menu (Right-click on Folder or Feed)
    //-----------------------------------------------------
    
    function getContextTargetFeeds(target) {
        if (!target) { return []; }
        if (target.type === 'feed') {
            return [target];
        }
        if (target.type === 'category' && Array.isArray(target.feeds)) {
            return target.feeds;
        }
        return [];
    }
    
    $scope.openContextMenu = function (target, evt) {
        if (!target || (target.type !== 'category' && target.type !== 'feed')) {
            return;
        }
        $scope.showTypographyMenu = false;
        $scope.showTimeMenu = false;
        $scope.showTagMenu = false;
        $scope.showPointsMenu = false;
        $scope.showSortMenu = false;
        $scope.articleContextMenu = null;
        var winW = $window.innerWidth || 1000;
        var winH = $window.innerHeight || 700;
        var x = Math.min(evt.clientX, winW - 230);
        var y = Math.min(evt.clientY, winH - 310);
        $scope.contextMenu = {
            target: target,
            x: Math.max(8, x),
            y: Math.max(8, y)
        };
    };
    
    $scope.closeContextMenu = function () {
        $scope.contextMenu = null;
    };
    
    $scope.updateTargetNow = function (target) {
        $scope.contextMenu = null;
        var feeds = getContextTargetFeeds(target);
        if (feeds.length === 0) { return; }
        var urls = feeds.map(function (f) { return f.url; });
        var hasLive = feeds.some(function (f) {
            return !f.paused && f.url && f.url.indexOf('sample://') !== 0;
        });
        if (!hasLive) {
            $scope.$emit('showNotification', 'Updated "' + target.title + '".', { position: 'bottom' });
            showArticles();
            return;
        }
        $scope.$emit('showNotification', 'Updating "' + target.title + '"...', { position: 'bottom' });
        downloadService.downloadFeedsSubset(urls).then(function () {
            $scope.$emit('showNotification', 'Updated "' + target.title + '".', { position: 'bottom' });
            showArticles();
        }, function () {
            $scope.$emit('showNotification', 'Could not update some feeds in "' + target.title + '".', { position: 'bottom' });
            showArticles();
        });
    };
    
    $scope.cleanTargetArticles = function (target, olderThanMs) {
        $scope.contextMenu = null;
        var feeds = getContextTargetFeeds(target);
        if (feeds.length === 0) { return; }
        var urls = feeds.map(function (f) { return f.url; });
        var cutoffTime = typeof olderThanMs === 'number' ? (Date.now() - olderThanMs) : undefined;
        articlesService.cleanArticlesInFeeds(urls, cutoffTime).then(function (res) {
            var label = 'all articles';
            if (olderThanMs === 48 * 3600 * 1000) { label = 'articles older than 48h'; }
            else if (olderThanMs === 7 * 24 * 3600 * 1000) { label = 'articles older than 7d'; }
            else if (olderThanMs === 30 * 24 * 3600 * 1000) { label = 'articles older than 30d'; }
            if (res && res.cleanedCount === 0) {
                if (res.preservedCount > 0) {
                    $scope.$emit('showNotification', 'No cleanable articles in "' + target.title + '" (' + res.preservedCount + ' preserved).');
                } else {
                    $scope.$emit('showNotification', 'No matching articles to clean in "' + target.title + '".');
                }
            } else {
                var extra = (res && res.preservedCount > 0) ? (' (' + res.preservedCount + ' preserved)') : '';
                $scope.$emit('showNotification', 'Moved ' + label + ' from "' + target.title + '" to Recycle Bin' + extra + '.');
            }
            showArticles();
        });
    };
    
    //-----------------------------------------------------
    // Feed Properties Popup (from right-click -> Properties)
    //-----------------------------------------------------
    
    $scope.feedPropsMaxEntriesOptions = [
        { label: '5', value: '5' },
        { label: '10', value: '10' },
        { label: '25', value: '25' },
        { label: '35', value: '35' },
        { label: '50', value: '50' },
        { label: '75', value: '75' },
        { label: '100', value: '100' },
        { label: '300', value: '300' },
        { label: 'custom', value: 'custom' }
    ];
    
    $scope.feedPropsEntryContentOptions = [
        { label: 'Use content from feed', value: 'feed' },
        { label: 'Get full article body', value: 'full-body' },
        { label: 'Get full article body with article main image', value: 'full-body-image' }
    ];
    
    $scope.feedPropsScheduleOptions = [
        { label: '60 min', value: '60' },
        { label: '180 min', value: '180' },
        { label: '360 min (default)', value: '360' },
        { label: '24 hours', value: '1440' },
        { label: '72 hours', value: '4320' },
        { label: '1 week', value: '10080' },
        { label: '1 month', value: '43200' },
        { label: 'custom', value: 'custom' }
    ];
    
    function buildFeedPropsCategories() {
        var cats = [
            { name: '(none)', value: '' },
            { name: '(new folder)', value: '#addNewCategory#' }
        ];
        feedsService.categoriesNames.forEach(function (category) {
            cats.push({ name: category, value: category });
        });
        return cats;
    }
    
    function clearPropsUrlTimeout() {
        if (propsCheckUrlTimeout) {
            clearTimeout(propsCheckUrlTimeout);
            propsCheckUrlTimeout = null;
        }
    }
    
    function runPropsScout(urlAtStart) {
        var props = $scope.feedProps;
        if (!props) { return; }
        var trimmed = (urlAtStart || '').trim();
        if (!trimmed) {
            props.urlValidity = 'idle';
            props.determinedFeedUrl = undefined;
            props.duplicateUrl = false;
            safeApply();
            return;
        }
        if (trimmed === props.originalUrl && trimmed.indexOf('sample://') === 0) {
            props.urlValidity = 'yes';
            props.determinedFeedUrl = props.originalUrl;
            props.duplicateUrl = false;
            safeApply();
            return;
        }
        
        props.urlValidity = 'checking';
        props.duplicateUrl = false;
        safeApply();
        
        var scoutPromise = (typeof scout.scoutDetails === 'function')
            ? scout.scoutDetails(trimmed)
            : scout.scout(trimmed, net, feedParser).then(function (feedUrl) {
                return { feedUrl: feedUrl, title: '', siteUrl: '' };
            });
        
        scoutPromise.then(function (res) {
            if (!$scope.feedProps || urlAtStart !== $scope.feedProps.url) {
                return;
            }
            var cur = $scope.feedProps;
            var feedUrl = (typeof res === 'string') ? res : (res && res.feedUrl);
            var feedTitle = (res && res.title) ? String(res.title).trim() : '';
            var siteUrl = (res && res.siteUrl) ? String(res.siteUrl).trim() : '';
            var existingOther = feedUrl ? feedsService.getFeedByUrl(feedUrl) : null;
            
            if (existingOther && existingOther !== cur.feed) {
                cur.duplicateUrl = true;
                cur.urlValidity = 'duplicate';
                cur.determinedFeedUrl = undefined;
            } else {
                cur.duplicateUrl = false;
                cur.urlValidity = 'yes';
                cur.determinedFeedUrl = feedUrl;
                cur.determinedSiteUrl = siteUrl;
                cur.discoveredTitle = feedTitle;
                if (!cur.titleEditedByUser || !cur.feedTitle) {
                    cur.feedTitle = feedTitle;
                }
            }
            safeApply();
        }, function (err) {
            if (!$scope.feedProps || urlAtStart !== $scope.feedProps.url) {
                return;
            }
            var cur = $scope.feedProps;
            var code = err && err.code;
            switch (code) {
                case '404':
                    cur.urlValidity = '404';
                    break;
                case 'ETIMEDOUT':
                case 'ECONNREFUSED':
                case 'ENOTFOUND':
                    cur.urlValidity = 'connectionProblem';
                    break;
                default:
                    cur.urlValidity = 'no';
            }
            cur.determinedFeedUrl = undefined;
            safeApply();
        });
    }
    
    $scope.openFeedProperties = function (target) {
        $scope.contextMenu = null;
        $scope.articleContextMenu = null;
        $scope.showTypographyMenu = false;
        $scope.showTimeMenu = false;
        $scope.showTagMenu = false;
        $scope.showPointsMenu = false;
        $scope.showSortMenu = false;
        if (!target || target.type !== 'feed') {
            return;
        }
        clearPropsUrlTimeout();
        
        var currentMax = (typeof target.maxEntries === 'number' && target.maxEntries >= 1) ? target.maxEntries : 50;
        var presetMaxValues = ['5', '10', '25', '35', '50', '75', '100', '300'];
        var isPresetMax = presetMaxValues.indexOf(String(currentMax)) !== -1;
        
        var currentInterval = (typeof target.updateIntervalMinutes === 'number') ? target.updateIntervalMinutes : 360;
        var presetScheduleValues = ['60', '180', '360', '1440', '4320', '10080', '43200'];
        var isPresetInterval = presetScheduleValues.indexOf(String(currentInterval)) !== -1;
        
        var cats = buildFeedPropsCategories();
        var catVal = target.category || '';
        var matchedCat = cats[0];
        for (var i = 0; i < cats.length; i += 1) {
            if (cats[i].value === catVal) {
                matchedCat = cats[i];
                break;
            }
        }
        
        var initFavMode = target.faviconMode || 'auto';
        var initFavPreview = target.favicon || '';
        if (initFavMode === 'generic') {
            initFavPreview = faviconsService.GENERIC_GLOBE_URL;
        } else if (initFavMode === 'nik') {
            initFavPreview = faviconsService.NIK_ICON_URL;
        } else if (initFavMode === 'none') {
            initFavPreview = '';
        } else if (initFavMode === 'custom') {
            initFavPreview = target.customFavicon || target.favicon || '';
        }
        
        $scope.feedProps = {
            feed: target,
            originalUrl: target.url,
            url: target.url,
            urlValidity: 'yes',
            determinedFeedUrl: target.url,
            determinedSiteUrl: target.siteUrl || '',
            discoveredTitle: (target.title && target.title !== '...') ? target.title : '',
            titleEditedByUser: Boolean(target.customTitle),
            feedTitle: (target.title && target.title !== '...') ? target.title : '',
            maxEntriesChoice: isPresetMax ? String(currentMax) : 'custom',
            customMaxEntries: currentMax,
            entryContentChoice: target.entryContentMode || 'feed',
            scheduleChoice: isPresetInterval ? String(currentInterval) : 'custom',
            customIntervalMinutes: currentInterval,
            categories: cats,
            chosenCategory: matchedCat,
            newCategory: '',
            faviconMode: initFavMode,
            faviconUnderlay: target.faviconUnderlay || '',
            faviconPreviewUrl: initFavPreview,
            customFaviconSaved: target.customFavicon || (initFavMode === 'custom' ? initFavPreview : ''),
            customFaviconUrlInput: '',
            faviconBusy: false,
            faviconNotice: '',
            faviconError: '',
            checkingPropsHealth: false,
            duplicateUrl: false,
            saving: false
        };
    };
    
    $scope.checkPropsFeedHealth = function () {
        var props = $scope.feedProps;
        if (!props || !props.feed || props.checkingPropsHealth) { return; }
        props.checkingPropsHealth = true;
        feedsService.checkFeedHealth(props.feed).finally(function () {
            if ($scope.feedProps === props) {
                props.checkingPropsHealth = false;
                safeApply();
            }
        });
    };
    
    $scope.setPropsFaviconMode = function (action) {
        var props = $scope.feedProps;
        if (!props || props.faviconBusy) { return; }
        props.faviconError = '';
        props.faviconNotice = '';
        
        if (action === 'generic') {
            props.faviconMode = 'generic';
            props.faviconPreviewUrl = faviconsService.GENERIC_GLOBE_URL;
            return;
        }
        if (action === 'nik') {
            props.faviconMode = 'nik';
            props.faviconPreviewUrl = faviconsService.NIK_ICON_URL;
            return;
        }
        if (action === 'none') {
            props.faviconMode = 'none';
            props.faviconPreviewUrl = '';
            return;
        }
        if (action === 'custom') {
            props.faviconMode = 'custom';
            if (props.customFaviconSaved) {
                props.faviconPreviewUrl = props.customFaviconSaved;
            }
            return;
        }
        if (action === 'refetch') {
            props.faviconMode = 'auto';
            props.faviconBusy = true;
            var siteUrl = props.determinedSiteUrl || props.feed.siteUrl || props.url;
            var feedUrl = props.determinedFeedUrl || props.url;
            faviconsService.refetchPreview(siteUrl, feedUrl).then(function (res) {
                if ($scope.feedProps !== props) { return; }
                props.faviconBusy = false;
                props.faviconPreviewUrl = res.faviconUrl;
                props.faviconNotice = res.found
                    ? 'Fetched favicon from feed site.'
                    : 'No site favicon found — using globe icon.';
                safeApply();
            });
        }
    };
    
    $scope.togglePropsFaviconUnderlay = function (color) {
        var props = $scope.feedProps;
        if (!props || props.faviconBusy) { return; }
        if (color !== 'black' && color !== 'white') {
            props.faviconUnderlay = '';
            return;
        }
        props.faviconUnderlay = (props.faviconUnderlay === color) ? '' : color;
    };
    
    $scope.applyPropsCustomFaviconUrl = function () {
        var props = $scope.feedProps;
        if (!props || props.faviconBusy) { return; }
        var rawUrl = String(props.customFaviconUrlInput || '').trim();
        props.faviconError = '';
        props.faviconNotice = '';
        if (!rawUrl) {
            props.faviconError = 'Please enter an icon image URL.';
            return;
        }
        props.faviconBusy = true;
        faviconsService.saveCustomFavicon({
            feedUrl: props.determinedFeedUrl || props.url,
            imageUrl: rawUrl
        }).then(function (savedUrl) {
            if ($scope.feedProps !== props) { return; }
            props.faviconBusy = false;
            props.faviconMode = 'custom';
            props.customFaviconSaved = savedUrl;
            props.faviconPreviewUrl = savedUrl;
            props.faviconNotice = 'Custom icon loaded.';
            safeApply();
        }, function (err) {
            if ($scope.feedProps !== props) { return; }
            props.faviconBusy = false;
            props.faviconError = (err && err.message) || 'Could not load custom icon URL.';
            safeApply();
        });
    };
    
    $scope.onPropsFaviconFileSelected = function (files) {
        var props = $scope.feedProps;
        if (!props || !files || !files.length) { return; }
        var file = files[0];
        props.faviconError = '';
        props.faviconNotice = '';
        if (file.size > 1024 * 1024) {
            props.faviconError = 'Icon file must be smaller than 1 MB.';
            safeApply();
            return;
        }
        props.faviconBusy = true;
        var reader = new FileReader();
        reader.onload = function (evt) {
            var dataUrl = evt && evt.target ? evt.target.result : '';
            faviconsService.saveCustomFavicon({
                feedUrl: props.determinedFeedUrl || props.url,
                dataUrl: dataUrl
            }).then(function (savedUrl) {
                if ($scope.feedProps !== props) { return; }
                props.faviconBusy = false;
                props.faviconMode = 'custom';
                props.customFaviconSaved = savedUrl;
                props.faviconPreviewUrl = savedUrl;
                props.faviconNotice = 'Uploaded "' + file.name + '".';
                safeApply();
            }, function (err) {
                if ($scope.feedProps !== props) { return; }
                props.faviconBusy = false;
                props.faviconError = (err && err.message) || 'Could not upload custom icon.';
                safeApply();
            });
        };
        reader.onerror = function () {
            if ($scope.feedProps !== props) { return; }
            props.faviconBusy = false;
            props.faviconError = 'Could not read selected file.';
            safeApply();
        };
        reader.readAsDataURL(file);
    };
    
    $scope.closeFeedProperties = function () {
        clearPropsUrlTimeout();
        $scope.feedProps = null;
    };
    
    $scope.onPropsUrlChange = function () {
        var props = $scope.feedProps;
        if (!props) { return; }
        clearPropsUrlTimeout();
        var url = props.url;
        var trimmed = (url || '').trim();
        if (!trimmed) {
            props.urlValidity = 'idle';
            props.determinedFeedUrl = undefined;
            props.duplicateUrl = false;
            return;
        }
        if (trimmed === props.originalUrl) {
            props.urlValidity = 'yes';
            props.determinedFeedUrl = props.originalUrl;
            props.duplicateUrl = false;
            return;
        }
        var existingOther = feedsService.getFeedByUrl(trimmed);
        if (existingOther && existingOther !== props.feed) {
            props.duplicateUrl = true;
            props.urlValidity = 'duplicate';
            props.determinedFeedUrl = undefined;
            return;
        }
        props.duplicateUrl = false;
        propsCheckUrlTimeout = setTimeout(function () {
            propsCheckUrlTimeout = null;
            runPropsScout(url);
        }, 500);
    };
    
    $scope.loadPropsFeed = function () {
        if (!$scope.feedProps) { return; }
        clearPropsUrlTimeout();
        $scope.feedProps.titleEditedByUser = false;
        runPropsScout($scope.feedProps.url);
    };
    
    $scope.onPropsUrlKeyDown = function (evt) {
        if (evt && evt.keyCode === 13) {
            evt.preventDefault();
            $scope.loadPropsFeed();
        }
    };
    
    $scope.onPropsTitleChange = function () {
        if ($scope.feedProps) {
            $scope.feedProps.titleEditedByUser = true;
        }
    };
    
    $scope.normalizePropsCustomMaxEntries = function () {
        if (!$scope.feedProps) { return 50; }
        var val = parseInt($scope.feedProps.customMaxEntries, 10);
        if (isNaN(val) || val < 1) {
            val = 1;
        } else if (val > 1000) {
            val = 1000;
        }
        $scope.feedProps.customMaxEntries = val;
        return val;
    };
    
    $scope.normalizePropsCustomInterval = function () {
        if (!$scope.feedProps) { return 360; }
        var val = parseInt($scope.feedProps.customIntervalMinutes, 10);
        if (isNaN(val)) {
            val = 360;
        } else if (val <= 0) {
            val = 0;
        } else if (val < 5) {
            val = 5;
        }
        $scope.feedProps.customIntervalMinutes = val;
        return val;
    };
    
    function getResolvedPropsMaxEntries(props) {
        if (props.maxEntriesChoice === 'custom') {
            return $scope.normalizePropsCustomMaxEntries();
        }
        return parseInt(props.maxEntriesChoice, 10) || 50;
    }
    
    function getResolvedPropsIntervalMinutes(props) {
        if (props.scheduleChoice === 'custom') {
            return $scope.normalizePropsCustomInterval();
        }
        var parsed = parseInt(props.scheduleChoice, 10);
        return isNaN(parsed) ? 360 : parsed;
    }
    
    $scope.saveFeedProperties = function () {
        var props = $scope.feedProps;
        if (!props || props.saving || props.urlValidity !== 'yes' || props.duplicateUrl) {
            return;
        }
        var feed = props.feed;
        if (!feed) { return; }
        
        var targetUrl = (props.determinedFeedUrl || props.originalUrl || '').trim();
        if (!targetUrl) { return; }
        
        if (targetUrl !== props.originalUrl) {
            var updated = feedsService.updateFeedUrl(feed, targetUrl);
            if (!updated) {
                props.duplicateUrl = true;
                props.urlValidity = 'duplicate';
                return;
            }
        }
        
        var cleanTitle = (props.feedTitle || '').trim();
        if (cleanTitle) {
            feed.title = cleanTitle;
            if (props.titleEditedByUser || cleanTitle !== props.discoveredTitle) {
                feed.customTitle = true;
            } else {
                feed.customTitle = false;
            }
        }
        if (props.determinedSiteUrl && props.determinedSiteUrl !== feed.siteUrl) {
            feed.siteUrl = props.determinedSiteUrl;
        }
        
        var resolvedMax = getResolvedPropsMaxEntries(props);
        var resolvedInterval = getResolvedPropsIntervalMinutes(props);
        feed.maxEntries = resolvedMax;
        feed.entryContentMode = props.entryContentChoice || 'feed';
        feed.updateIntervalMinutes = resolvedInterval;
        
        var nextFavMode = props.faviconMode || 'auto';
        if (nextFavMode === 'custom' && !props.customFaviconSaved) {
            nextFavMode = feed.faviconMode || 'auto';
        }
        feed.faviconMode = nextFavMode;
        feed.faviconUnderlay = (nextFavMode === 'none') ? '' : (props.faviconUnderlay || '');
        if (nextFavMode === 'none') {
            feed.favicon = undefined;
        } else if (nextFavMode === 'generic') {
            feed.favicon = faviconsService.GENERIC_GLOBE_URL;
        } else if (nextFavMode === 'nik') {
            feed.favicon = faviconsService.NIK_ICON_URL;
        } else if (nextFavMode === 'custom') {
            feed.customFavicon = props.customFaviconSaved;
            feed.favicon = props.customFaviconSaved;
        } else {
            if (props.faviconPreviewUrl) {
                feed.favicon = props.faviconPreviewUrl;
            }
        }
        
        var nextCategory;
        if (props.chosenCategory && props.chosenCategory.value === '#addNewCategory#') {
            var newFolder = (props.newCategory || '').trim();
            nextCategory = newFolder || undefined;
        } else if (props.chosenCategory && props.chosenCategory.value !== '') {
            nextCategory = props.chosenCategory.value;
        } else {
            nextCategory = undefined;
        }
        if ((feed.category || undefined) !== nextCategory) {
            feed.category = nextCategory;
        }
        
        $scope.feedsTree = feedsService.tree;
        props.saving = true;
        
        var postSavePromise;
        if (targetUrl !== props.originalUrl) {
            postSavePromise = articlesService.updateFeedUrl(props.originalUrl, targetUrl).then(function () {
                return articlesService.pruneFeed(targetUrl, resolvedMax);
            });
        } else {
            postSavePromise = articlesService.pruneFeed(targetUrl, resolvedMax);
        }
        
        postSavePromise.then(function () {
            $scope.feedProps = null;
            $scope.$emit('showNotification', 'Updated properties for "' + feed.title + '".');
            if ($scope.state !== 'noFeeds' && $scope.state !== 'refreshing') {
                showArticles();
            } else {
                safeApply();
            }
        }, function () {
            if ($scope.feedProps) {
                $scope.feedProps.saving = false;
            }
            $scope.feedProps = null;
            $scope.$emit('showNotification', 'Updated properties for "' + feed.title + '".');
            safeApply();
        });
    };
    
    if (config.readingSurface === 'custom' || config.readingSurface === 'blend') {
        config.readingSurface = 'orange-phosphor';
    }
    
    $scope.toggleTypographyMenu = function (evt) {
        if (evt) {
            evt.stopPropagation();
        }
        $scope.contextMenu = null;
        $scope.articleContextMenu = null;
        $scope.showTimeMenu = false;
        $scope.showTagMenu = false;
        $scope.showPointsMenu = false;
        $scope.showSortMenu = false;
        $scope.showTypographyMenu = !$scope.showTypographyMenu;
    };
    
    $scope.loadSampleLibrary = function () {
        $scope.state = 'refreshing';
        articlesService.loadSampleLibrary()
        .then(function () {
            $scope.feedsTree = feedsService.tree;
            $scope.selectedCategory = $scope.all;
            $scope.smartView = 'all';
            $scope.detailOpenInListMode = false;
            pageIndex = 0;
            showArticles();
            $scope.$emit('showNotification', 'Sample library loaded.');
        });
    };
    
    $scope.onTagSelected = function () {
        pageIndex = 0;
        showArticles();
    };
    
    $scope.prevPage = function () {
        if ($scope.isPrevPage) {
            pageIndex -= 1;
            showArticles();
        }
    };
    
    $scope.nextPage = function () {
        if ($scope.isNextPage) {
            pageIndex += 1;
            showArticles();
        }
    };
    
    $scope.$on('articleReadStateChanged', function () {
        safeApply();
    });
    
    $scope.$on('articleSaveStateChanged', function () {
        safeApply();
    });
    
    $scope.$on('articleDeleteStateChanged', function () {
        safeApply();
    });
    
    $scope.$on('articleNoteChanged', function () {
        safeApply();
    });
    
    $scope.$on('articleTagsChanged', function (evt, art) {
        if ($scope.smartView === 'tagged' && art && (!art.tags || art.tags.length === 0)) {
            removeArticleFromList(art);
        }
        safeApply();
    });
    
    $scope.$on('articlePointsChanged', function (evt, art) {
        if (art) {
            var removeFromView = false;
            if ($scope.smartView === 'points' && !art.points) {
                removeFromView = true;
            } else if ($scope.pointsFilter === 'any' && !art.points) {
                removeFromView = true;
            } else if (typeof $scope.pointsFilter === 'number' && art.points !== $scope.pointsFilter) {
                removeFromView = true;
            }
            if (removeFromView) {
                removeArticleFromList(art);
            } else if ($scope.articleSortBy === 'points' && $scope.state === 'articles') {
                showArticles();
                return;
            } else if (config.streamViewMode === 'pinboard') {
                rebuildMagazineColumns(presentedArticles);
            }
        }
        safeApply();
    });
    
    $scope.$on('statsUpdated', function () {
        safeApply();
    });
    
    $scope.$on('feedHealthUpdated', function () {
        safeApply();
    });
    
    $scope.$on('unreadArticlesRecounted', function () {
        safeApply();
    });
    
    function closePopoversOnOutsideClick(evt) {
        var changed = false;
        var target = evt.target;
        var insideTypography = false;
        var insideFolderMenu = false;
        var insideArticleMenu = false;
        var insideTimeMenu = false;
        var insideTagMenu = false;
        var insidePointsMenu = false;
        var insideSortMenu = false;
        while (target) {
            if (target.classList) {
                if (target.classList.contains('reading-prefs-popover') || target.classList.contains('js-typography-btn')) {
                    insideTypography = true;
                }
                if (target.classList.contains('article-context-menu')) {
                    insideArticleMenu = true;
                } else if (target.classList.contains('folder-context-menu')) {
                    insideFolderMenu = true;
                }
                if (target.classList.contains('js-time-menu-wrap')) {
                    insideTimeMenu = true;
                }
                if (target.classList.contains('js-tag-menu-wrap')) {
                    insideTagMenu = true;
                }
                if (target.classList.contains('js-points-menu-wrap')) {
                    insidePointsMenu = true;
                }
                if (target.classList.contains('js-sort-menu-wrap')) {
                    insideSortMenu = true;
                }
            }
            target = target.parentElement;
        }
        if ($scope.showTypographyMenu && !insideTypography) {
            $scope.showTypographyMenu = false;
            changed = true;
        }
        if ($scope.showTimeMenu && !insideTimeMenu) {
            $scope.showTimeMenu = false;
            changed = true;
        }
        if ($scope.showTagMenu && !insideTagMenu) {
            $scope.showTagMenu = false;
            changed = true;
        }
        if ($scope.showPointsMenu && !insidePointsMenu) {
            $scope.showPointsMenu = false;
            changed = true;
        }
        if ($scope.showSortMenu && !insideSortMenu) {
            $scope.showSortMenu = false;
            changed = true;
        }
        if ($scope.contextMenu && !insideFolderMenu) {
            $scope.contextMenu = null;
            changed = true;
        }
        if ($scope.articleContextMenu && !insideArticleMenu) {
            $scope.articleContextMenu = null;
            changed = true;
        }
        if (changed) {
            safeApply();
        }
    }
    document.addEventListener('click', closePopoversOnOutsideClick, false);
    
    //-----------------------------------------------------
    // Initial actions
    //-----------------------------------------------------
    
    if (feedsService.feeds.length === 0) {
        $scope.state = 'noFeeds';
    } else if (($scope.$parent.lastSignificantEvent === 'appJustStarted' && config.autoUpdateOnStartup) ||
               $scope.$parent.lastSignificantEvent === 'feedAdded' ||
               $scope.$parent.lastSignificantEvent === 'feedsImported') {
        downloadFeeds();
        $scope.$parent.lastSignificantEvent = null;
    } else {
        $scope.$parent.lastSignificantEvent = null;
        showArticles();
    }
    
    //-----------------------------------------------------
    // Tags menu
    //-----------------------------------------------------
    
    $scope.showPickTagMenuData = null;
    
    $scope.$on('showPickTagMenu', function (evt, article, clickedElement) {
        $scope.showPickTagMenuData = {
            article: article,
            clickedElement: clickedElement
        };
        safeApply();
    });
    
    $scope.$on('hidePickTagMenu', function () {
        $scope.showPickTagMenuData = null;
        safeApply();
    });
    
    //-----------------------------------------------------
    // Key bindings
    //-----------------------------------------------------
    
    function isTypingInField() {
        var tag = document.activeElement && document.activeElement.tagName
            ? document.activeElement.tagName.toLowerCase()
            : '';
        return tag === 'input' || tag === 'textarea' || tag === 'select';
    }
    
    function isElementVisible(el) {
        return Boolean(el && el.offsetParent !== null && el.clientHeight > 0);
    }

    function getActiveScrollContainer() {
        var readerEl = document.querySelector('.js-reader-scroll');
        var listEl = document.querySelector('.js-list-scroll');
        if (isElementVisible(readerEl)) {
            if (config.streamViewMode !== 'split' || (readerEl.scrollHeight > readerEl.clientHeight + 2)) {
                return readerEl;
            }
            if (isElementVisible(listEl) && listEl.scrollHeight > listEl.clientHeight + 2) {
                return listEl;
            }
            return readerEl;
        }
        if (isElementVisible(listEl)) {
            return listEl;
        }
        return null;
    }

    function getScrollLineHeightPx(el) {
        if (!el) { return 21; }
        var sample = null;
        if (el.classList.contains('js-reader-scroll')) {
            sample = el.querySelector('.article__content p') || el.querySelector('.article__content') || el;
        } else {
            sample = el.querySelector('.split-card__excerpt') || el.querySelector('.headline-row') || el.querySelector('.magazine-card__excerpt') || el;
        }
        var cs = $window.getComputedStyle(sample);
        var lh = parseFloat(cs && cs.lineHeight);
        if (!isFinite(lh) || lh <= 0) {
            var fs = parseFloat(cs && cs.fontSize);
            lh = (isFinite(fs) && fs > 0) ? (fs * 1.55) : 21;
        }
        return lh;
    }

    function scrollReaderBy(delta) {
        var el = getActiveScrollContainer();
        if (el) {
            el.scrollTop += delta;
        }
    }

    $scope.pageScroll = function (direction) {
        var el = getActiveScrollContainer();
        if (!el) { return; }
        var lines = parseInt(config.scrollLinesPerJump, 10);
        if (!isFinite(lines) || lines < 1) {
            lines = 12;
        }
        var stepPx = Math.round(lines * getScrollLineHeightPx(el)) * (direction < 0 ? -1 : 1);
        if (typeof el.scrollBy === 'function') {
            el.scrollBy({ top: stepPx, behavior: 'smooth' });
        } else {
            el.scrollTop += stepPx;
        }
    };
    
    function findFirstVisibleArticle() {
        if (!presentedArticles || presentedArticles.length === 0) {
            return null;
        }
        if (config.streamViewMode !== 'split' && $scope.detailOpenInListMode && $scope.selectedArticle) {
            return $scope.selectedArticle;
        }
        var listEl = document.querySelector('.js-list-scroll');
        if (listEl) {
            var listRect = listEl.getBoundingClientRect();
            var bestArt = null;
            var bestTop = Infinity;
            for (var i = 0; i < presentedArticles.length; i += 1) {
                var candidate = presentedArticles[i];
                var el = document.getElementById('list-' + candidate.id);
                if (!el) { continue; }
                var rect = el.getBoundingClientRect();
                if (rect.bottom > listRect.top + 8 && rect.top < listRect.bottom - 8) {
                    if (rect.top < bestTop) {
                        bestTop = rect.top;
                        bestArt = candidate;
                    }
                }
            }
            if (bestArt) {
                return bestArt;
            }
        }
        return $scope.selectedArticle || presentedArticles[0];
    }
    
    function markFirstVisibleAsReadAndAdvance() {
        var art = findFirstVisibleArticle();
        if (!art || $scope.smartView === 'trash') {
            return;
        }
        var idx = presentedArticles.indexOf(art);
        var nextUnread = null;
        for (var i = idx + 1; i < presentedArticles.length; i += 1) {
            if (!presentedArticles[i].isRead) {
                nextUnread = presentedArticles[i];
                break;
            }
        }
        if (!nextUnread) {
            for (var j = 0; j < idx; j += 1) {
                if (!presentedArticles[j].isRead) {
                    nextUnread = presentedArticles[j];
                    break;
                }
            }
        }
        var finishAdvance = function () {
            if ($scope.onlyUnreadFilter || $scope.smartView === 'unread') {
                removeArticleFromList(art);
            } else if (nextUnread) {
                var openDetail = (config.streamViewMode !== 'split' && $scope.detailOpenInListMode);
                $scope.selectArticle(nextUnread, openDetail);
                scrollSelectedCardIntoView(nextUnread, true);
            }
            safeApply();
        };
        if (!art.isRead) {
            art.setIsRead(true).then(finishAdvance);
        } else {
            finishAdvance();
        }
    }
    
    function keyDownBindings(event) {
        if ($scope.feedProps) {
            if (event.keyCode === 27) { // Esc closes Properties modal
                $scope.closeFeedProperties();
                safeApply();
            }
            return;
        }
        if (event.keyCode === 13 && isTypingInField()) {
            enterStartedInField = true;
        }
        if (event.keyCode === 191 && !isTypingInField()) { // '/'
            event.preventDefault();
            var searchEl = document.querySelector('.js-search-input');
            if (searchEl) { searchEl.focus(); }
            return;
        }
        if (event.keyCode === 27) { // Esc
            if (isTypingInField() && document.activeElement.classList.contains('js-search-input')) {
                document.activeElement.blur();
            } else if ($scope.contextMenu || $scope.articleContextMenu || $scope.showTypographyMenu || $scope.showTimeMenu || $scope.showTagMenu || $scope.showPointsMenu || $scope.showSortMenu || $scope.detailOpenInListMode) {
                $scope.contextMenu = null;
                $scope.articleContextMenu = null;
                $scope.showTypographyMenu = false;
                $scope.showTimeMenu = false;
                $scope.showTagMenu = false;
                $scope.showPointsMenu = false;
                $scope.showSortMenu = false;
                if ($scope.detailOpenInListMode && config.streamViewMode !== 'split') {
                    $scope.detailOpenInListMode = false;
                    clearAutoMarkReadTimer();
                }
                safeApply();
            }
            return;
        }
        if ($scope.state !== 'articles' || isTypingInField()) {
            return;
        }
        if (event.keyCode === 13 && event.altKey) {
            altEnterHandled = true;
            event.preventDefault();
            undoMarkAllAsRead();
            return;
        }
        switch (event.keyCode) {
            case 33: // page up
                $scope.pageScroll(-1);
                event.preventDefault();
                break;
            case 34: // page down
                $scope.pageScroll(1);
                event.preventDefault();
                break;
            case 38: // up
                scrollReaderBy(-140);
                event.preventDefault();
                break;
            case 40: // down
                scrollReaderBy(140);
                event.preventDefault();
                break;
            case 32: // space
                event.preventDefault();
                break;
        }
    }
    
    function keyUpBindings(event) {
        if ($scope.feedProps) {
            return;
        }
        if ($scope.state !== 'articles' || isTypingInField()) {
            if (event.keyCode === 13) {
                enterStartedInField = false;
                altEnterHandled = false;
            }
            return;
        }
        switch (event.keyCode) {
            case 37: // left
                if (event.ctrlKey) {
                    $scope.prevPage();
                } else {
                    $scope.stepArticle(-1);
                }
                safeApply();
                event.preventDefault();
                break;
            case 39: // right
                if (event.ctrlKey) {
                    $scope.nextPage();
                } else {
                    $scope.stepArticle(1);
                }
                safeApply();
                event.preventDefault();
                break;
            case 32: // space
                markFirstVisibleAsReadAndAdvance();
                event.preventDefault();
                break;
            case 13: // enter
                if (altEnterHandled || event.altKey) {
                    altEnterHandled = false;
                    event.preventDefault();
                    return;
                }
                if (enterStartedInField) {
                    enterStartedInField = false;
                    return;
                }
                markAllAsRead();
                event.preventDefault();
                break;
            case 83: // 's'
                if ($scope.smartView !== 'trash' && $scope.selectedArticle &&
                    (config.streamViewMode === 'split' || $scope.detailOpenInListMode)) {
                    $scope.toggleSave($scope.selectedArticle);
                }
                break;
            case 78: // 'n'
                if ($scope.selectedArticle) {
                    $scope.toggleNoteEditor($scope.selectedArticle);
                    safeApply();
                }
                break;
        }
    }
    
    function handleWindowResize() {
        var newColCount = getMagazineColumnCount();
        if (newColCount !== lastMagColCount && config.streamViewMode === 'pinboard') {
            rebuildMagazineColumns(presentedArticles);
            safeApply();
        }
    }
    
    document.addEventListener('keydown', keyDownBindings, false);
    document.addEventListener('keyup', keyUpBindings, false);
    $window.addEventListener('resize', handleWindowResize, false);
    
    $scope.$on('$destroy', function () {
        clearAutoMarkReadTimer();
        clearPropsUrlTimeout();
        document.removeEventListener('keydown', keyDownBindings, false);
        document.removeEventListener('keyup', keyUpBindings, false);
        document.removeEventListener('click', closePopoversOnOutsideClick, false);
        $window.removeEventListener('resize', handleWindowResize, false);
    });
}