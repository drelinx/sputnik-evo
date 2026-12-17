'use strict';

sputnik.factory('feedsService', function ($rootScope, feedsStorage, opml) {
    
    var Q = require('q');
    
    var feeds = [];
    var tree;
    var treeObsolete = true;
    var totalUnreadCount = 0;
    
    //-----------------------------------------------------
    // Helper functions
    //-----------------------------------------------------
    
    function localeSort(a, b) {
        return a.localeCompare(b);
    }
    
    function treeSort(a, b) {
        if (a.type === 'category' && b.type === 'feed') {
            return -1;
        }
        if (a.type === 'feed' && b.type === 'category') {
            return 1;
        }
        if ((a.type === 'category' && b.type === 'category') ||
            (a.type === 'feed' && b.type === 'feed')) {
            return a.title.localeCompare(b.title);
        }
        return 0;
    }
    
    function rebuildTree() {
        tree = [];
        feedsStorage.categories.forEach(function (categoryName) {
            tree.push(constructCategory(categoryName));
        });
        feeds.forEach(function (feed) {
            if (!feed.category) {
                tree.push(feed);
            }
        });
        tree.sort(treeSort);
        recountUnreadArticlesInternal();
        treeObsolete = false;
    }
    
    function getFeedsForCategory(categoryName) {
        var catFeeds = [];
        feeds.forEach(function (feed) {
            if (feed.category === categoryName) {
                catFeeds.push(feed);
            }
        });
        return catFeeds;
    }
    
    function constructFeed(feedModel) {
        return {
            type: 'feed',
            unreadArticlesCount: 0,
            totalArticlesCount: 0,
            get url() {
                return feedModel.url;
            },
            get siteHost() {
                try {
                    return new URL(feedModel.siteUrl || feedModel.url).hostname.replace(/^www\./, '');
                } catch (e) {
                    return feedModel.url;
                }
            },
            get initials() {
                var t = (feedModel.title || 'FD').trim();
                var words = t.split(/\s+/);
                if (words.length >= 2) {
                    return (words[0][0] + words[1][0]).toUpperCase();
                }
                return t.slice(0, 2).toUpperCase();
            },
            
            get title() {
                return feedModel.title || '...';
            },
            set title(value) {
                if (feedModel.title !== value) {
                    feedsStorage.setFeedValue(feedModel.url, 'title', value);
                }
            },
            get siteUrl() {
                return feedModel.siteUrl;
            },
            set siteUrl(value) {
                if (feedModel.siteUrl !== value) {
                    feedsStorage.setFeedValue(feedModel.url, 'siteUrl', value);
                    $rootScope.$broadcast('feedSiteUrlSpecified', this);
                }
            },
            get favicon() {
                return feedModel.favicon;
            },
            set favicon(value) {
                if (feedModel.favicon !== value) {
                    feedsStorage.setFeedValue(feedModel.url, 'favicon', value);
                }
            },
            get faviconMode() {
                var m = feedModel.faviconMode;
                if (m === 'custom' || m === 'generic' || m === 'nik' || m === 'none' || m === 'auto') {
                    return m;
                }
                return 'auto';
            },
            set faviconMode(value) {
                var valid = (value === 'custom' || value === 'generic' || value === 'nik' || value === 'none' || value === 'auto') ? value : 'auto';
                feedsStorage.setFeedValue(feedModel.url, 'faviconMode', valid);
            },
            get customFavicon() {
                return feedModel.customFavicon || '';
            },
            set customFavicon(value) {
                feedsStorage.setFeedValue(feedModel.url, 'customFavicon', value || '');
            },
            get faviconUnderlay() {
                var u = feedModel.faviconUnderlay;
                return (u === 'black' || u === 'white') ? u : '';
            },
            set faviconUnderlay(value) {
                var valid = (value === 'black' || value === 'white') ? value : '';
                feedsStorage.setFeedValue(feedModel.url, 'faviconUnderlay', valid);
            },
            
            get category() {
                return feedModel.category;
            },
            set category(value) {
                feedsStorage.setFeedValue(feedModel.url, 'category', value);
                treeObsolete = true;
            },
            
            get averageActivity() {
                return feedModel.averageActivity;
            },
            set averageActivity(value) {
                if (feedModel.averageActivity !== value) {
                    feedsStorage.setFeedValue(feedModel.url, 'averageActivity', value);
                }
            },
            
            get paused() {
                return Boolean(feedModel.paused);
            },
            set paused(value) {
                feedsStorage.setFeedValue(feedModel.url, 'paused', Boolean(value));
            },
            
            get lastChecked() {
                return feedModel.lastChecked;
            },
            set lastChecked(value) {
                feedsStorage.setFeedValue(feedModel.url, 'lastChecked', value);
            },

            get customTitle() {
                return Boolean(feedModel.customTitle);
            },
            set customTitle(value) {
                feedsStorage.setFeedValue(feedModel.url, 'customTitle', Boolean(value));
            },

            get maxEntries() {
                return typeof feedModel.maxEntries === 'number' ? feedModel.maxEntries : null;
            },
            set maxEntries(value) {
                var num = (typeof value === 'number' && Number.isFinite(value)) ? value : null;
                feedsStorage.setFeedValue(feedModel.url, 'maxEntries', num);
            },

            get entryContentMode() {
                return feedModel.entryContentMode || 'feed';
            },
            set entryContentMode(value) {
                feedsStorage.setFeedValue(feedModel.url, 'entryContentMode', value || 'feed');
            },

            get updateIntervalMinutes() {
                return typeof feedModel.updateIntervalMinutes === 'number' ? feedModel.updateIntervalMinutes : 360;
            },
            set updateIntervalMinutes(value) {
                var num = (typeof value === 'number' && Number.isFinite(value)) ? value : 360;
                feedsStorage.setFeedValue(feedModel.url, 'updateIntervalMinutes', num);
            },
            
            get healthStatus() {
                return feedModel.healthStatus || (feedModel.url && feedModel.url.indexOf('sample://') === 0 ? 'offline' : 'unknown');
            },
            set healthStatus(value) {
                feedsStorage.setFeedValue(feedModel.url, 'healthStatus', value);
            },
            get healthLabel() {
                return feedModel.healthLabel || (feedModel.url && feedModel.url.indexOf('sample://') === 0 ? 'Offline edition' : 'Not checked');
            },
            set healthLabel(value) {
                feedsStorage.setFeedValue(feedModel.url, 'healthLabel', value);
            },
            get healthDetail() {
                return feedModel.healthDetail || '';
            },
            set healthDetail(value) {
                feedsStorage.setFeedValue(feedModel.url, 'healthDetail', value);
            },
            get healthCheckedAt() {
                return feedModel.healthCheckedAt || null;
            },
            set healthCheckedAt(value) {
                feedsStorage.setFeedValue(feedModel.url, 'healthCheckedAt', value);
            },
            
            remove: function () {
                feedsStorage.removeFeed(feedModel.url);
                constructFeedsList();
                
                $rootScope.$broadcast('feedRemoved', this);
            }
        };
    }
    
    function constructCategory(categoryName) {
        var categoryFeeds = getFeedsForCategory(categoryName);
        categoryFeeds.sort(treeSort);
        return {
            type: 'category',
            title: categoryName,
            feeds: categoryFeeds,
            unreadArticlesCount: 0,
            setTitle : function (newName) {
                feedsStorage.changeCategoryName(categoryName, newName);
                treeObsolete = true;
            },
            remove: function () {
                this.feeds.forEach(function (feed) {
                    feed.remove();
                });
                feedsStorage.removeCategory(categoryName);
                constructFeedsList();
            },
        };
    }
    
    function constructFeedsList() {
        var newFeedsList = [];
        feedsStorage.feeds.forEach(function (feedModel) {
            var feed = getFeedByUrl(feedModel.url);
            if (!feed) {
                feed = constructFeed(feedModel);
            }
            newFeedsList.push(feed);
        });
        feeds = newFeedsList;
        treeObsolete = true;
    }
    
    function recountUnreadArticlesInternal() {
        totalUnreadCount = 0;
        tree.forEach(function (treeItem) {
            if (treeItem.type === 'category') {
                var catCount = 0;
                treeItem.feeds.forEach(function (feed) {
                    catCount += feed.unreadArticlesCount;
                });
                treeItem.unreadArticlesCount = catCount;
                totalUnreadCount += catCount;
            } else {
                totalUnreadCount += treeItem.unreadArticlesCount;
            }
        });
    }
    
    function recountUnreadArticles() {
        recountUnreadArticlesInternal();
        $rootScope.$broadcast('unreadArticlesRecounted');
    }
    
    //-----------------------------------------------------
    // Init
    //-----------------------------------------------------
    
    constructFeedsList();
    rebuildTree();
    
    $rootScope.$on('unreadArticlesCountChanged', function (evt, feedUrl, count) {
        var feed = getFeedByUrl(feedUrl);
        
        if (!feed) {
            return;
        }
        
        feed.unreadArticlesCount = count;
        recountUnreadArticles();
    });
    
    function getCategoryByName(name) {
        for (var i = 0; i < tree.length; i += 1) {
            if (tree[i].type === 'category' && tree[i].title === name) {
                return tree[i];
            }
        }
        return null;
    }
    
    //-----------------------------------------------------
    // API methods
    //-----------------------------------------------------
    
    function importOpml(fileContent) {
        opml.import(fileContent, feedsStorage);
        constructFeedsList();
        $rootScope.$broadcast('feedsImported');
    }
    
    function exportOpml() {
        return opml.export(feedsStorage);
    }
    
    function getFeedByUrl(url) {
        for (var i = 0; i < feeds.length; i += 1) {
            if (feeds[i].url === url) {
                return feeds[i];
            }
        }
        return null;
    }
    
    function addFeed(feedModel) {
        feedsStorage.addFeed(feedModel);
        constructFeedsList();
        
        var feed = getFeedByUrl(feedModel.url);
        
        $rootScope.$broadcast('feedAdded', feed);
        
        return feed;
    }
    
    function addCategory(categoryName) {
        feedsStorage.addCategory(categoryName);
        treeObsolete = true;
    }
    
    function digestFeedMeta(feedUrl, meta) {
        var feed = getFeedByUrl(feedUrl);
        if (feed && meta) {
            if ((!feed.customTitle || !feed.title || feed.title === '...') && meta.title) {
                feed.title = meta.title;
            }
            if (meta.link) {
                feed.siteUrl = meta.link;
            }
        }
    }
    
    function replaceWorkspace(categories, feedModels) {
        feedsStorage.replaceAll(categories, feedModels);
        feeds = [];
        constructFeedsList();
        rebuildTree();
        $rootScope.$broadcast('workspaceReplaced');
    }
    
    function exportRaw() {
        return {
            categories: feedsStorage.categories.concat(),
            feeds: feedsStorage.feeds.map(function (f) { return angular.copy(f); })
        };
    }
    
    function checkFeedHealth(feed) {
        if (!feed || !feed.url) {
            var d = Q.defer();
            d.reject();
            return d.promise;
        }
        var net = require('./helpers/net');
        return net.checkHealth(feed.url).then(function (res) {
            if (res) {
                feed.healthStatus = res.status || 'unknown';
                feed.healthLabel = res.label || 'Unknown';
                feed.healthDetail = res.detail || '';
                feed.healthCheckedAt = res.checkedAt || Date.now();
                feed.lastChecked = res.checkedAt || Date.now();
            }
            $rootScope.$broadcast('feedHealthUpdated', feed);
            return res;
        });
    }
    
    function checkAllFeedsHealth() {
        var list = feeds.slice();
        return Q.all(list.map(function (feed) {
            return checkFeedHealth(feed).catch(function () { return null; });
        }));
    }
    
    function updateFeedUrl(feed, newUrl) {
        if (!feed || !newUrl) {
            return false;
        }
        if (feed.url === newUrl) {
            return true;
        }
        var ok = feedsStorage.changeFeedUrl(feed.url, newUrl);
        if (ok) {
            treeObsolete = true;
        }
        return ok;
    }
    
    return  {
        isValidOpml: opml.isOpml,
        importOpml: importOpml,
        exportOpml: exportOpml,
        
        addFeed: addFeed,
        getFeedByUrl: getFeedByUrl,
        updateFeedUrl: updateFeedUrl,
        addCategory: addCategory,
        replaceWorkspace: replaceWorkspace,
        exportRaw: exportRaw,
        
        digestFeedMeta: digestFeedMeta,
        checkFeedHealth: checkFeedHealth,
        checkAllFeedsHealth: checkAllFeedsHealth,
        
        get tree() {
            if (treeObsolete) {
                rebuildTree();
            }
            return tree;
        },
        
        get categoriesNames() {
            var cats = feedsStorage.categories.concat();
            cats.sort(localeSort);
            return cats;
        },
        
        get feeds() {
            return feeds;
        },
        get title() {
            return 'All';
        },
        get unreadArticlesCount() {
            return totalUnreadCount;
        }
    };
});