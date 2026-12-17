'use strict';

function AddFeedCtrl($scope, $location, feedsService, net, feedParser) {
    
    var gui = require('nw.gui');
    var scout = require('./helpers/feedScout');
    var determinedFeedUrl;
    var determinedSiteUrl = '';
    var discoveredTitle = '';
    var titleEditedByUser = false;
    var clipboard = gui.Clipboard.get();
    
    function constructCategoriesOptions() {
        var cats = [
            {
                name: '(none)',
                value: ''
            },
            {
                name: '(new folder)',
                value: '#addNewCategory#'
            }
        ];
        feedsService.categoriesNames.forEach(function (category) {
            cats.push({
                name: category,
                value: category
            });
        });
        return cats;
    }
    
    $scope.maxEntriesOptions = [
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
    
    $scope.entryContentOptions = [
        { label: 'Use content from feed', value: 'feed' },
        { label: 'Get full article body', value: 'full-body' },
        { label: 'Get full article body with article main image', value: 'full-body-image' }
    ];
    
    $scope.scheduleOptions = [
        { label: '60 min', value: '60' },
        { label: '180 min', value: '180' },
        { label: '360 min (default)', value: '360' },
        { label: '24 hours', value: '1440' },
        { label: '72 hours', value: '4320' },
        { label: '1 week', value: '10080' },
        { label: '1 month', value: '43200' },
        { label: 'custom', value: 'custom' }
    ];
    
    $scope.state = 'form';
    $scope.url = '';
    $scope.feedTitle = '';
    $scope.urlValidity = 'idle';
    $scope.maxEntriesChoice = '50';
    $scope.customMaxEntries = 50;
    $scope.entryContentChoice = 'feed';
    $scope.scheduleChoice = '360';
    $scope.customIntervalMinutes = 360;
    $scope.categories = constructCategoriesOptions();
    $scope.chosenCategory = $scope.categories[0];
    $scope.newCategory = '';
    
    var checkUrlTimeout = 0;
    
    function safeApply() {
        if (!$scope.$$phase && !$scope.$root.$$phase) {
            $scope.$apply();
        }
    }
    
    function runScout(urlAtStart) {
        var trimmed = (urlAtStart || '').trim();
        if (!trimmed) {
            $scope.urlValidity = 'idle';
            determinedFeedUrl = undefined;
            determinedSiteUrl = '';
            discoveredTitle = '';
            safeApply();
            return;
        }
        
        $scope.urlValidity = 'checking';
        safeApply();
        
        var scoutPromise = (typeof scout.scoutDetails === 'function')
            ? scout.scoutDetails(trimmed)
            : scout.scout(trimmed, net, feedParser).then(function (feedUrl) {
                return { feedUrl: feedUrl, title: '', siteUrl: '' };
            });
        
        scoutPromise.then(function (res) {
            if (urlAtStart !== $scope.url) {
                return;
            }
            var feedUrl = (typeof res === 'string') ? res : (res && res.feedUrl);
            var feedTitle = (res && res.title) ? String(res.title).trim() : '';
            var siteUrl = (res && res.siteUrl) ? String(res.siteUrl).trim() : '';
            
            $scope.urlValidity = 'yes';
            determinedFeedUrl = feedUrl;
            determinedSiteUrl = siteUrl;
            discoveredTitle = feedTitle;
            if (!titleEditedByUser || !$scope.feedTitle) {
                $scope.feedTitle = feedTitle;
            }
            safeApply();
        }, function (err) {
            if (urlAtStart !== $scope.url) {
                return;
            }
            var code = err && err.code;
            switch (code) {
                case '404':
                    $scope.urlValidity = '404';
                    break;
                case 'ETIMEDOUT':
                case 'ECONNREFUSED':
                case 'ENOTFOUND':
                    $scope.urlValidity = 'connectionProblem';
                    break;
                default:
                    $scope.urlValidity = 'no';
            }
            determinedFeedUrl = undefined;
            determinedSiteUrl = '';
            discoveredTitle = '';
            safeApply();
        });
    }
    
    $scope.onTitleChange = function () {
        titleEditedByUser = true;
    };
    
    $scope.urlChange = function () {
        var url = $scope.url;
        titleEditedByUser = false;
        if (checkUrlTimeout) {
            clearTimeout(checkUrlTimeout);
            checkUrlTimeout = 0;
        }
        if (!url || !url.trim()) {
            $scope.urlValidity = 'idle';
            determinedFeedUrl = undefined;
            determinedSiteUrl = '';
            discoveredTitle = '';
            return;
        }
        checkUrlTimeout = setTimeout(function () {
            checkUrlTimeout = 0;
            runScout(url);
        }, 500);
    };
    
    $scope.loadFeed = function () {
        if (checkUrlTimeout) {
            clearTimeout(checkUrlTimeout);
            checkUrlTimeout = 0;
        }
        titleEditedByUser = false;
        runScout($scope.url);
    };
    
    $scope.onUrlKeyDown = function (evt) {
        if (evt && evt.keyCode === 13) {
            evt.preventDefault();
            $scope.loadFeed();
        }
    };
    
    $scope.normalizeCustomMaxEntries = function () {
        var val = parseInt($scope.customMaxEntries, 10);
        if (isNaN(val) || val < 1) {
            val = 1;
        } else if (val > 1000) {
            val = 1000;
        }
        $scope.customMaxEntries = val;
        return val;
    };
    
    $scope.normalizeCustomInterval = function () {
        var val = parseInt($scope.customIntervalMinutes, 10);
        if (isNaN(val)) {
            val = 360;
        } else if (val <= 0) {
            val = 0;
        } else if (val < 5) {
            val = 5;
        }
        $scope.customIntervalMinutes = val;
        return val;
    };
    
    function getResolvedMaxEntries() {
        if ($scope.maxEntriesChoice === 'custom') {
            return $scope.normalizeCustomMaxEntries();
        }
        return parseInt($scope.maxEntriesChoice, 10) || 50;
    }
    
    function getResolvedIntervalMinutes() {
        if ($scope.scheduleChoice === 'custom') {
            return $scope.normalizeCustomInterval();
        }
        var parsed = parseInt($scope.scheduleChoice, 10);
        return isNaN(parsed) ? 360 : parsed;
    }
    
    $scope.add = function () {
        if ($scope.state !== 'form' || $scope.urlValidity !== 'yes' || !determinedFeedUrl) {
            return;
        }
        
        var cleanTitle = ($scope.feedTitle || '').trim();
        var feedBaseModel = {
            url: determinedFeedUrl,
            maxEntries: getResolvedMaxEntries(),
            entryContentMode: $scope.entryContentChoice || 'feed',
            updateIntervalMinutes: getResolvedIntervalMinutes()
        };
        
        if (determinedSiteUrl) {
            feedBaseModel.siteUrl = determinedSiteUrl;
        }
        if (cleanTitle) {
            feedBaseModel.title = cleanTitle;
            if (cleanTitle !== discoveredTitle) {
                feedBaseModel.customTitle = true;
            }
        }
        
        if ($scope.chosenCategory.value === '#addNewCategory#') {
            var newFolder = ($scope.newCategory || '').trim();
            if (newFolder) {
                feedBaseModel.category = newFolder;
            }
        } else if ($scope.chosenCategory.value !== '') {
            feedBaseModel.category = $scope.chosenCategory.value;
        }
        
        $scope.state = 'loadingFeed';
        
        feedsService.addFeed(feedBaseModel);
        $location.path('/');
    };
    
    // context menu for pasting text
    function initContextMenu() {
        var menu = new gui.Menu();
        menu.append(new gui.MenuItem({
            label: 'Paste',
            click: function () {
                angular.element('#url-input').val(clipboard.get());
            }
        }));
        
        angular.element('#url-input').on('contextmenu', function (ev) {
            ev.preventDefault();
            menu.popup(ev.pageX, ev.pageY);
            return false;
        });
    }
    
    initContextMenu();
}