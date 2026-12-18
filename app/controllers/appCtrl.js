'use strict';

function AppCtrl($scope, $rootScope, $location, config, feedsService, articlesService, faviconsService, updateService, downloadService) {
    
    var os = require('os');
    var analytics = require('./helpers/analytics');
    var gui = require('nw.gui');
    var win = gui.Window.get();
    
    $scope.config = config;
    $scope.allTags = [];
    
    $scope.toggleUiDarkMode = function () {
        config.uiDarkMode = !config.uiDarkMode;
    };
    
    //-----------------------------------------------------
    // App Backdrop & Peapix Image of the Day
    //-----------------------------------------------------
    
    var BACKGROUND_PRESETS = [
        {
            id: 'paper-teal',
            label: 'Paper & Teal',
            themeHint: 'Paper',
            url: '/src/assets/images/bg_paper_teal_1796913595053.jpg'
        },
        {
            id: 'grayscale-mono',
            label: 'Monochrome Ridge',
            themeHint: 'Grayscale',
            url: '/src/assets/images/bg_grayscale_mono_1796913595464.jpg'
        },
        {
            id: 'sepia-parchment',
            label: 'Autumn Valley',
            themeHint: 'Sepia & Cappuccino',
            url: '/src/assets/images/bg_sepia_nature_1797276369419.jpg'
        },
        {
            id: 'mint-botanical',
            label: 'Misty Emerald',
            themeHint: 'Mint Fresh & Phosphor',
            url: '/src/assets/images/bg_mint_botanical_1796913596636.jpg'
        },
        {
            id: 'cherry-twilight',
            label: 'Cherry Dusk',
            themeHint: 'Cherry Bloom & Redshift',
            url: '/src/assets/images/bg_cherry_twilight_1796913596893.jpg'
        },
        {
            id: 'blue-ocean',
            label: 'Ocean Horizon',
            themeHint: 'Blue Cooler, Midnight & Terminal',
            url: '/src/assets/images/bg_ocean_horizon_blue_1797530003279.jpg'
        },
        {
            id: 'golden-dunes',
            label: 'Amber Dunes',
            themeHint: 'Orange Display',
            url: '/src/assets/images/bg_golden_dunes_1797285080352.jpg'
        },
        {
            id: 'aurora-pine',
            label: 'Aurora Pines',
            themeHint: 'Midnight & Green Phosphor',
            url: '/src/assets/images/bg_calm_aurora_1797352068492.jpg'
        },
        {
            id: 'indigo-fjord',
            label: 'Indigo Fjord',
            themeHint: 'Blue Terminal & Midnight',
            url: '/src/assets/images/bg_indigo_fjord_1797285082660.jpg'
        },
        {
            id: 'terracotta-lake',
            label: 'Twilight Lake',
            themeHint: 'Redshift & Cappuccino',
            url: '/src/assets/images/bg_terracotta_lake_1797285083105.jpg'
        }
    ];
    
    $rootScope.backgroundPresets = BACKGROUND_PRESETS;
    $scope.backgroundPresets = BACKGROUND_PRESETS;
    
    function getLocalTodayStr() {
        var now = new Date();
        var y = now.getFullYear();
        var m = String(now.getMonth() + 1);
        var d = String(now.getDate());
        if (m.length < 2) m = '0' + m;
        if (d.length < 2) d = '0' + d;
        return y + '-' + m + '-' + d;
    }
    
    function isSafeBackdropUrl(rawUrl) {
        if (!rawUrl || typeof rawUrl !== 'string') {
            return false;
        }
        var trimmed = rawUrl.trim();
        if (!trimmed || /[\r\n"'()<>]/.test(trimmed)) {
            return false;
        }
        if (trimmed.indexOf('visual/images/') === 0 ||
            trimmed.indexOf('/src/assets/images/') === 0 ||
            trimmed.indexOf('/backgrounds/') === 0) {
            return true;
        }
        try {
            var parsed = new URL(trimmed);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch (e) {
            return false;
        }
    }
    $rootScope.isSafeBackdropUrl = isSafeBackdropUrl;
    
    var peapixInFlight = null;
    $rootScope.refreshPeapixBackground = function (force) {
        var country = config.backgroundPeapixCountry || 'us';
        var today = getLocalTodayStr();
        var stored = config.backgroundPeapix;
        if (!force && stored && stored.id && stored.fullUrl && stored.country === country && (stored.fetchedDate === today || stored.date === today)) {
            updateAppBackdrop();
            return Promise.resolve(stored);
        }
        if (peapixInFlight && !force) {
            return peapixInFlight;
        }
        var query = '/api/background/peapix?country=' + encodeURIComponent(country) +
            '&date=' + encodeURIComponent(today) +
            (force ? '&force=1' : '');
        peapixInFlight = fetch(query)
        .then(function (resp) {
            return resp.json().then(function (data) {
                if (!resp.ok || (data && data.error)) {
                    throw new Error((data && data.error) || 'Failed to load Peapix Image of the Day');
                }
                return data;
            });
        })
        .then(function (data) {
            var entry = {
                id: String(data.id || ''),
                date: String(data.date || today),
                fetchedDate: today,
                country: String(data.country || country),
                title: String(data.title || ''),
                copyright: String(data.copyright || ''),
                fullUrl: String(data.fullUrl || ''),
                thumbUrl: String(data.thumbUrl || data.fullUrl || ''),
                pageUrl: String(data.pageUrl || '')
            };
            config.backgroundPeapix = entry;
            updateAppBackdrop();
            safeApply();
            peapixInFlight = null;
            return entry;
        })
        .catch(function (err) {
            peapixInFlight = null;
            throw err;
        });
        return peapixInFlight;
    };
    
    function resolveActiveBackdropUrl() {
        var mode = config.backgroundMode || 'default';
        if (mode === 'preset') {
            var presetId = config.backgroundPresetId || 'paper-teal';
            for (var i = 0; i < BACKGROUND_PRESETS.length; i += 1) {
                if (BACKGROUND_PRESETS[i].id === presetId) {
                    return BACKGROUND_PRESETS[i].url;
                }
            }
            return BACKGROUND_PRESETS[0].url;
        }
        if (mode === 'custom') {
            if (isSafeBackdropUrl(config.backgroundCustomUrl)) {
                return config.backgroundCustomUrl.trim();
            }
            return 'visual/images/bg.jpg';
        }
        if (mode === 'peapix') {
            var stored = config.backgroundPeapix;
            var today = getLocalTodayStr();
            var country = config.backgroundPeapixCountry || 'us';
            if (!stored || !stored.id || !stored.fullUrl || stored.country !== country || (stored.fetchedDate !== today && stored.date !== today)) {
                $rootScope.refreshPeapixBackground(false).catch(function () {});
            }
            if (stored && isSafeBackdropUrl(stored.fullUrl)) {
                return stored.fullUrl;
            }
            return 'visual/images/bg.jpg';
        }
        return 'visual/images/bg.jpg';
    }
    
    function updateAppBackdrop() {
        var resolvedUrl = resolveActiveBackdropUrl();
        var cssUrl = resolvedUrl;
        if (resolvedUrl.indexOf('visual/images/') === 0) {
            cssUrl = './' + resolvedUrl;
        }
        var styleObj = {
            'background-image': 'url("' + cssUrl.replace(/"/g, '%22') + '")'
        };
        if (config.backgroundMode === 'custom' && config.backgroundCustomTile) {
            styleObj['background-repeat'] = 'repeat';
            styleObj['background-size'] = 'auto';
            styleObj['background-position'] = 'top left';
        }
        $scope.appBackdropImageStyle = styleObj;
    }
    
    updateAppBackdrop();
    $scope.$watch(function () {
        var px = config.backgroundPeapix;
        return [
            config.backgroundMode,
            config.backgroundCustomUrl,
            config.backgroundCustomTile,
            config.backgroundPresetId,
            config.backgroundPeapixCountry,
            px ? px.id : '',
            px ? px.date : '',
            px ? px.fullUrl : '',
            config.backgroundMatchTheme
        ].join('|');
    }, updateAppBackdrop);
    
    $scope.lastSignificantEvent = 'appJustStarted';
    
    analytics.init(config.analyticsUrl, config.guid, config.version);
    
    //-----------------------------------------------------
    // Notification bar
    //-----------------------------------------------------
    
    var notificationTimeout;
    $scope.notificationBarVisible = false;
    $scope.notificationMessage = null;
    $scope.notificationPosition = 'top';
    
    function safeApply() {
        if (!$scope.$$phase && !$scope.$root.$$phase) {
            $scope.$apply();
        }
    }
    
    $scope.$on('showNotification', function (evt, message, options) {
        var pos = (options && options.position === 'bottom') ? 'bottom' : 'top';
        $scope.notificationPosition = pos;
        $scope.notificationMessage = message;
        $scope.notificationBarVisible = true;
        safeApply();
        
        // calculate position for notification bar
        setTimeout(function () {
            var notifBar = $('.notification-bar');
            if (pos === 'bottom') {
                notifBar.css('left', '');
            } else {
                var xAxis = $('.column-one').width() + $('.column-two').width() / 2;
                var left = xAxis - (notifBar.outerWidth() || notifBar.width() || 0) / 2 - 32;
                notifBar.css('left', Math.max(12, left));
            }
        }, 0);
        
        var duration = Math.max(4000, String(message || '').length * 120);
        clearTimeout(notificationTimeout);
        notificationTimeout = setTimeout(function () {
            $scope.notificationBarVisible = false;
            safeApply();
        }, duration);
    });
    
    //-----------------------------------------------------
    // Model events
    //-----------------------------------------------------
    
    $scope.$on('feedAdded', function (evt, feed) {
        $scope.lastSignificantEvent = 'feedAdded';
        faviconsService.updateOne(feed);
    });
    
    $scope.$on('feedSiteUrlSpecified', function (evt, feed) {
        // is siteUrl first time specified try to get its favicon
        faviconsService.updateOne(feed);
    });
    
    $scope.$on('feedRemoved', function (evt, feed) {
        faviconsService.deleteFaviconIfHas(feed);
        // Articles for now are not deleted (seems more user friendly approach)
    });
    
    $scope.$on('feedsImported', function (evt) {
        faviconsService.updateMany(feedsService.feeds);
        $scope.lastSignificantEvent = 'feedsImported';
    });
    
    $scope.$on('tagsListChanged', function (evt) {
        $scope.allTags = articlesService.allTags;
    });
    
    $scope.$on('faviconUpdated', function (evt) {
        safeApply();
    });
    
    //-----------------------------------------------------
    // Preserving window size
    //-----------------------------------------------------
    
    var winState;
    var currWinMode;
    var resizeTimeout;
    var isMaximizationEvent = false;
    
    function initWindowState() {
        winState = JSON.parse(localStorage.windowState || 'null');
        
        if (winState) {
            currWinMode = winState.mode;
            if (currWinMode === 'maximized') {
                win.maximize();
            } else {
                // reset to safe defaults when something unusable was saved
                if (winState.x < -10 || winState.x > window.screen.width) {
                    winState.x = 0;
                }
                if (winState.y < -10 || winState.y > window.screen.height) {
                    winState.y = 0;
                }
                
                restoreWindowState();
            }
        } else {
            currWinMode = 'normal';
            
            // if nothing saved yet find best default size
            if (window.screen.width > 1024) {
                win.width = 1180;
                win.x = (window.screen.width - win.width) / 2;
            }
            if (window.screen.height > 768) {
                win.height = window.screen.height - 100;
                win.y = (window.screen.height - win.height) / 2;
            }
            
            dumpWindowState();
        }
        
        setTimeout(function () {
            win.show();
        }, 300);
    }
    
    function dumpWindowState() {
        if (!winState) {
            winState = {};
        }
        
        // we don't want to save minimized state, only maximized or normal
        if (currWinMode === 'maximized') {
            winState.mode = 'maximized';
        } else {
            winState.mode = 'normal';
        }
        
        // when window is maximized you want to preserve normal
        // window dimensions to restore them later (even between sessions)
        if (currWinMode === 'normal') {
            winState.x = win.x;
            winState.y = win.y;
            winState.width = win.width;
            winState.height = win.height;
        }
    }
    
    function restoreWindowState() {
        win.resizeTo(winState.width, winState.height);
        win.moveTo(winState.x, winState.y);
    }
    
    function saveWindowState() {
        dumpWindowState();
        localStorage.windowState = JSON.stringify(winState);
    }
    
    initWindowState();
    
    win.on('maximize', function () {
        isMaximizationEvent = true;
        currWinMode = 'maximized';
    });
    
    win.on('unmaximize', function () {
        currWinMode = 'normal';
        restoreWindowState();
    });
    
    win.on('minimize', function () {
        currWinMode = 'minimized';
    });
    
    win.on('restore', function () {
        currWinMode = 'normal';
    });
    
    win.window.addEventListener('resize', function () {
        // resize event is fired many times on one resize action,
        // this hack with setTiemout forces it to fire only once
        clearTimeout(resizeTimeout);
        resizeTimeout = setTimeout(function () {
            
            // on MacOS you can resize maximized window, so it's no longer maximized
            if (isMaximizationEvent) {
                // first resize after maximization event should be ignored
                isMaximizationEvent = false;
            } else {
                if (currWinMode === 'maximized') {
                    currWinMode = 'normal';
                }
            }
            
            dumpWindowState();
            
        }, 500);
    }, false);
    
    //-----------------------------------------------------
    // App about to close
    //-----------------------------------------------------
    
    win.on('close', function () {
        this.hide(); // pretend to be closed already
        saveWindowState();
        this.close(true);
    });
    
    //-----------------------------------------------------
    // Open link in system default browser,
    // if has class 'js-external-link' somewhere in DOM chain.
    //-----------------------------------------------------
    
    function supportExternalLinks(event) {
        
        var anchorEl = null;
        var isExternal = false;
        
        function crawlDom(element) {
            if (!element) {
                return;
            }
            if (element.nodeName.toLowerCase() === 'a') {
                anchorEl = element;
            }
            if (element.classList && element.classList.contains('js-external-link')) {
                isExternal = true;
            }
            
            if (anchorEl && isExternal) {
                var href = anchorEl.getAttribute('href');
                if (href && /^https?:\/\//i.test(href)) {
                    anchorEl.setAttribute('target', '_blank');
                    anchorEl.setAttribute('rel', 'noopener noreferrer');
                }
            } else if (element.parentElement) {
                crawlDom(element.parentElement);
            }
        }
        
        crawlDom(event.target);
    }
    
    document.body.addEventListener('click', supportExternalLinks, false);
    
    //-----------------------------------------------------
    // Checking for new version
    //-----------------------------------------------------
    
    function checkForUpdates() {
        updateService.checkUpdates()
        .then(function (newVersion) {
            localStorage.newAppVersion = JSON.stringify({
                version: newVersion
            });
            displayNewVersionAvailable();
            safeApply();
        });
    }
    
    function displayNewVersionAvailable() {
        var newAppVersion = JSON.parse(localStorage.newAppVersion || 'null');
        if (newAppVersion) {
            if (!updateService.isNewerVersion(newAppVersion.version)) {
                // app was updated to latest version, so we can erase this info
                localStorage.removeItem('newAppVersion');
            } else {
                $scope.newVersionAvailable = newAppVersion.version;
            }
        }
    }
    
    displayNewVersionAvailable();
    
    //-----------------------------------------------------
    // Schedule
    //-----------------------------------------------------
    
    function daysToMs(numDays) {
        return numDays * 24 * 60 * 60 * 1000;
    }
    
    function walkThroughSchedule() {
        
        var schedule = JSON.parse(localStorage.schedule || '{}');
        
        var today = new Date();
        var nowTime = Date.now();
        
        // once every day send analytics daily hit
        var todayDate = today.getFullYear() + '-' + (today.getMonth() + 1) + '-' + today.getDate();
        if (todayDate !== schedule.lastAnalyticsDailyHit) {
            analytics.dailyHit();
            schedule.lastAnalyticsDailyHit = todayDate;
        }
        
        // once every month send reaport about basic usage informations
        if (!schedule.nextAnalyticsMonthlyReaport) {
            // first reaport in 7 days
            schedule.nextAnalyticsMonthlyReaport = nowTime + daysToMs(7);
        } else if (schedule.nextAnalyticsMonthlyReaport <= nowTime) {
            analytics.monthlyReaport({
                feedsCount: feedsService.feeds.length,
                categoriesCount: feedsService.categoriesNames.length,
                tagsCount: articlesService.allTags.length,
                articlesDbSize: articlesService.dbSize,
                platform: config.targetPlatform + '|' + os.platform() + '|' + os.type() + '|' + os.release(),
                windowSize: win.width + 'x' + win.height
            });
            schedule.nextAnalyticsMonthlyReaport = nowTime + daysToMs(30);
        }
        
        // check for new version every 7 days
        if (!schedule.nextCheckForUpdates || schedule.nextCheckForUpdates <= nowTime) {
            schedule.nextCheckForUpdates = nowTime + daysToMs(7);
            checkForUpdates();
        }
        
        // update all feeds' favicons every 7 days
        if (!schedule.nextFaviconUpdate || schedule.nextFaviconUpdate <= nowTime) {
            faviconsService.updateMany(feedsService.feeds);
            schedule.nextFaviconUpdate = nowTime + daysToMs(7);
        }
        
        // perform database compaction every 7 days
        if (!schedule.nextDatabaseCompaction || schedule.nextDatabaseCompaction <= nowTime) {
            if (config.deleteOldArticles) {
                // assume month is 31 days
                var olderThan = nowTime - (config.keepArticlesForMonths * 31 * 24 * 60 * 60 * 1000);
                articlesService.removeOlderThan(olderThan, config.keepSavedAndTaggedForever, config.keepSavedAndTaggedForever)
                .then(function (numRemoved) {
                    // done
                });
            }
            schedule.nextDatabaseCompaction = nowTime + daysToMs(3);
        }
        
        // save changed schedule after every run
        localStorage.schedule = JSON.stringify(schedule);
    }
    
    // every 30min walk through schedule
    var scheduleInterval = setInterval(walkThroughSchedule, 1800000);
    // first schedule do after 1 minute from startup
    setTimeout(walkThroughSchedule, 30000);
    // check per-feed update schedules every 60 seconds
    var feedScheduleInterval = setInterval(function () {
        if (downloadService && typeof downloadService.downloadDueFeeds === 'function') {
            downloadService.downloadDueFeeds();
        }
    }, 60000);
    // promptly populate missing or broken favicons for live feeds
    setTimeout(function () {
        if (faviconsService && typeof faviconsService.repairMissing === 'function') {
            faviconsService.repairMissing(feedsService.feeds);
            return;
        }
        var missing = feedsService.feeds.filter(function (f) {
            return !f.favicon && f.url && f.url.indexOf('sample://') !== 0;
        });
        if (missing.length > 0) {
            faviconsService.updateMany(missing);
        }
    }, 1500);
}