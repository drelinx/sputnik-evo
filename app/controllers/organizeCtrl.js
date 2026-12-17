'use strict';

function OrganizeCtrl($scope, $routeParams, feedsService, articlesService, config) {
    
    var VALID_TABS = ['feeds', 'folders', 'tags', 'saved', 'portability'];
    $scope.activeTab = VALID_TABS.indexOf($routeParams.tab) !== -1 ? $routeParams.tab : 'feeds';
    
    function downloadTextFile(filename, content, mimeType) {
        var blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () {
            URL.revokeObjectURL(url);
        }, 1000);
    }
    
    function safeApply() {
        if (!$scope.$$phase && !$scope.$root.$$phase) {
            $scope.$apply();
        }
    }
    
    function loadSavedArticles() {
        $scope.savedLoading = true;
        articlesService.getArticles([], 0, 500, { onlySaved: true, allFeeds: true })
        .then(function (result) {
            $scope.savedArticles = (result && result.articles) ? result.articles : [];
            $scope.savedLoading = false;
            safeApply();
        });
    }
    
    $scope.feedSortBy = 'folder';
    $scope.feedSortDir = 'asc';
    
    var HEALTH_ORDER = {
        healthy: 0,
        dormant: 1,
        dead: 2,
        offline: 3,
        paused: 4,
        checking: 5,
        unknown: 6
    };
    
    function getHealthRank(feed) {
        if (!feed) { return HEALTH_ORDER.unknown; }
        var key = feed.paused ? 'paused' : (feed.healthStatus || 'unknown');
        return Object.prototype.hasOwnProperty.call(HEALTH_ORDER, key) ? HEALTH_ORDER[key] : HEALTH_ORDER.unknown;
    }
    
    function sortFeedsList() {
        var dir = ($scope.feedSortDir === 'desc') ? -1 : 1;
        var mode = $scope.feedSortBy || 'folder';
        $scope.feeds = feedsService.feeds.slice().sort(function (a, b) {
            var cmp = 0;
            if (mode === 'title') {
                cmp = (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base', numeric: true });
            } else if (mode === 'health') {
                cmp = getHealthRank(a) - getHealthRank(b);
                if (cmp === 0) {
                    cmp = String(a.healthLabel || '').localeCompare(String(b.healthLabel || ''), undefined, { sensitivity: 'base' });
                }
            } else {
                var catA = a.category || '';
                var catB = b.category || '';
                if (!catA && catB) {
                    cmp = 1;
                } else if (catA && !catB) {
                    cmp = -1;
                } else if (catA !== catB) {
                    cmp = catA.localeCompare(catB, undefined, { sensitivity: 'base', numeric: true });
                }
            }
            if (cmp !== 0) {
                return cmp * dir;
            }
            return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base', numeric: true });
        });
    }
    
    $scope.applyFeedSort = function () {
        sortFeedsList();
    };
    
    $scope.toggleFeedSortDir = function () {
        $scope.feedSortDir = ($scope.feedSortDir === 'asc') ? 'desc' : 'asc';
        sortFeedsList();
    };
    
    $scope.sortFeedsBy = function (mode) {
        if ($scope.feedSortBy === mode) {
            $scope.feedSortDir = ($scope.feedSortDir === 'asc') ? 'desc' : 'asc';
        } else {
            $scope.feedSortBy = mode;
            $scope.feedSortDir = 'asc';
        }
        sortFeedsList();
    };
    
    function refresh() {
        $scope.feedsTree = feedsService.tree;
        $scope.categories = feedsService.tree.filter(function (item) {
            return item.type === 'category';
        });
        sortFeedsList();
        $scope.categoriesNames = feedsService.categoriesNames;
        $scope.feedsCount = feedsService.feeds.length;
        $scope.liveFeedsCount = feedsService.feeds.filter(function (f) {
            return f.url && f.url.indexOf('sample://') !== 0;
        }).length;
        $scope.allTags = articlesService.allTags;
        $scope.stats = articlesService.stats;
    }
    
    $scope.setActiveTab = function (tab) {
        if (VALID_TABS.indexOf(tab) === -1) {
            return;
        }
        $scope.activeTab = tab;
        if (tab === 'saved') {
            loadSavedArticles();
        }
    };
    
    $scope.checkingHealth = false;
    $scope.checkAllFeedsHealth = function () {
        if ($scope.checkingHealth || !$scope.feeds || $scope.feeds.length === 0) {
            return;
        }
        $scope.checkingHealth = true;
        feedsService.checkAllFeedsHealth().then(function () {
            $scope.checkingHealth = false;
            sortFeedsList();
            var deadCount = feedsService.feeds.filter(function (f) { return f.healthStatus === 'dead'; }).length;
            var dormantCount = feedsService.feeds.filter(function (f) { return f.healthStatus === 'dormant'; }).length;
            var msg = 'Health check complete.';
            if (deadCount > 0 || dormantCount > 0) {
                msg = 'Health check: ' + deadCount + ' dead, ' + dormantCount + ' dormant.';
            }
            $scope.$emit('showNotification', msg);
            safeApply();
        }, function () {
            $scope.checkingHealth = false;
            sortFeedsList();
            safeApply();
        });
    };
    
    //---------------------------------------------------------
    // Folders management
    //---------------------------------------------------------
    
    $scope.newCategoryName = '';
    $scope.addNewCategory = function () {
        if (!$scope.newCategoryName || !$scope.newCategoryName.trim()) {
            return;
        }
        feedsService.addCategory($scope.newCategoryName.trim());
        $scope.newCategoryName = '';
        refresh();
    };
    
    //---------------------------------------------------------
    // Tags management
    //---------------------------------------------------------
    
    $scope.newTagName = '';
    $scope.createTag = function () {
        if (!$scope.newTagName || !$scope.newTagName.trim()) {
            return;
        }
        var name = $scope.newTagName.trim();
        articlesService.addTag(name).then(function () {
            $scope.newTagName = '';
            $scope.allTags = articlesService.allTags;
            $scope.$emit('showNotification', 'Tag "' + name + '" created.');
            safeApply();
        });
    };
    
    $scope.renameTag = function (tag, newName) {
        if (!tag || !newName || !newName.trim()) {
            return;
        }
        tag.setName(newName.trim()).then(function () {
            $scope.allTags = articlesService.allTags;
            safeApply();
        });
    };
    
    $scope.removeTag = function (tag) {
        if (!tag) { return; }
        tag.remove().then(function () {
            $scope.allTags = articlesService.allTags;
            $scope.$emit('showNotification', 'Tag deleted.');
            safeApply();
        });
    };
    
    //---------------------------------------------------------
    // Saved bookmarks management
    //---------------------------------------------------------
    
    $scope.savedArticles = [];
    $scope.savedLoading = false;
    $scope.savedSearch = '';
    
    $scope.filteredSavedArticles = function () {
        var q = ($scope.savedSearch || '').trim().toLowerCase();
        if (!q) {
            return $scope.savedArticles;
        }
        return $scope.savedArticles.filter(function (art) {
            var hay = ((art.title || '') + ' ' +
                       (art.feed ? art.feed.title : (art.feedUrl || '')) + ' ' +
                       (art.note || '') + ' ' +
                       (art.excerpt || '')).toLowerCase();
            return hay.indexOf(q) !== -1;
        });
    };
    
    $scope.unsaveArticle = function (art) {
        if (!art) { return; }
        art.setIsSaved(false).then(function () {
            var idx = $scope.savedArticles.indexOf(art);
            if (idx !== -1) {
                $scope.savedArticles.splice(idx, 1);
            }
            $scope.$emit('showNotification', 'Removed from saved.');
            safeApply();
        });
    };
    
    $scope.startEditSavedNote = function (art) {
        if (!art) { return; }
        art._noteDraft = art.note || '';
        art._editingNote = true;
    };
    
    $scope.cancelEditSavedNote = function (art) {
        if (!art) { return; }
        art._editingNote = false;
    };
    
    $scope.saveSavedNote = function (art) {
        if (!art) { return; }
        art.saveNote(art._noteDraft).then(function () {
            art._editingNote = false;
            $scope.$emit('showNotification', art.note ? 'Marginal note saved.' : 'Note cleared.');
            safeApply();
        });
    };
    
    $scope.clearSavedNote = function (art) {
        if (!art) { return; }
        art._noteDraft = '';
        art.saveNote('').then(function () {
            art._editingNote = false;
            $scope.$emit('showNotification', 'Note cleared.');
            safeApply();
        });
    };
    
    //---------------------------------------------------------
    // Portability & Backup
    //---------------------------------------------------------
    
    $scope.openImportOpml = function () {
        angular.element('#organizeOpmlInput').trigger('click');
    };
    
    $scope.exportOpml = function () {
        var opmlData = feedsService.exportOpml();
        downloadTextFile('sputnik-feeds.opml.xml', opmlData, 'application/xml;charset=utf-8');
        $scope.$emit('showNotification', 'OPML exported.');
    };
    
    $scope.exportSavedMarkdown = function () {
        articlesService.exportSavedMarkdown().then(function (md) {
            downloadTextFile('saturnik-saved-digest.md', md, 'text/markdown;charset=utf-8');
            $scope.$emit('showNotification', 'Saved digest exported as Markdown.');
        });
    };
    
    $scope.exportSavedCsv = function () {
        articlesService.exportSavedCsv().then(function (csv) {
            downloadTextFile('saturnik-saved-articles.csv', csv, 'text/csv;charset=utf-8');
            $scope.$emit('showNotification', 'Saved articles exported as CSV.');
        });
    };
    
    $scope.exportSavedHtmlBookmarks = function () {
        articlesService.exportSavedHtmlBookmarks().then(function (html) {
            downloadTextFile('saturnik-saved-bookmarks.html', html, 'text/html;charset=utf-8');
            $scope.$emit('showNotification', 'Saved articles exported as Firefox HTML bookmarks.');
        });
    };
    
    $scope.exportWorkspaceSnapshot = function () {
        articlesService.exportWorkspaceSnapshot(config).then(function (snapshot) {
            downloadTextFile('sputnik-workspace-backup.json', JSON.stringify(snapshot, null, 2), 'application/json;charset=utf-8');
            $scope.$emit('showNotification', 'Workspace JSON backup downloaded.');
        });
    };
    
    $scope.openRestoreSnapshot = function () {
        angular.element('#organizeRestoreInput').trigger('click');
    };
    
    $scope.loadSampleLibrary = function () {
        articlesService.loadSampleLibrary().then(function () {
            refresh();
            loadSavedArticles();
            safeApply();
            $scope.$emit('showNotification', 'Sample editorial library loaded.');
        });
    };
    
    setTimeout(function () {
        angular.element('#organizeOpmlInput').on('change', function () {
            var inputEl = this;
            var file = inputEl.files && inputEl.files[0];
            if (!file) { return; }
            var reader = new FileReader();
            reader.onload = function (evt) {
                var content = evt.target.result;
                inputEl.value = '';
                $scope.$apply(function () {
                    if (feedsService.isValidOpml(content)) {
                        feedsService.importOpml(content);
                        refresh();
                        $scope.$emit('showNotification', 'OPML subscriptions imported.');
                    } else {
                        $scope.$emit('showNotification', 'Invalid OPML file.');
                    }
                });
            };
            reader.readAsText(file, 'utf-8');
        });
        
        angular.element('#organizeRestoreInput').on('change', function () {
            var inputEl = this;
            var file = inputEl.files && inputEl.files[0];
            if (!file) { return; }
            var reader = new FileReader();
            reader.onload = function (evt) {
                var raw = evt.target.result;
                inputEl.value = '';
                try {
                    var parsed = JSON.parse(raw);
                    articlesService.restoreWorkspaceSnapshot(parsed, config).then(function () {
                        refresh();
                        loadSavedArticles();
                        safeApply();
                        $scope.$emit('showNotification', 'Workspace snapshot restored.');
                    }, function () {
                        $scope.$emit('showNotification', 'Invalid workspace snapshot file.');
                    });
                } catch (e) {
                    $scope.$emit('showNotification', 'Could not parse JSON snapshot.');
                }
            };
            reader.readAsText(file, 'utf-8');
        });
    }, 0);
    
    $scope.$on('changed', refresh);
    $scope.$on('tagsListChanged', function () {
        $scope.allTags = articlesService.allTags;
        safeApply();
    });
    $scope.$on('statsUpdated', function () {
        refresh();
        safeApply();
    });
    $scope.$on('workspaceReplaced', function () {
        refresh();
        loadSavedArticles();
        safeApply();
    });
    $scope.$on('feedsImported', function () {
        refresh();
        safeApply();
    });
    
    refresh();
    loadSavedArticles();
    articlesService.refreshStats();
}

//---------------------------------------------------------
// Helper directives
//---------------------------------------------------------

sputnik.directive('organizeCategory', function () {
    return {
        restrict: 'E',
        replace: true,
        templateUrl: './views/directives/organizeCategory.html',
        scope: {
            category: '='
        },
        link: function ($scope) {
            $scope.showRename = false;
            $scope.showDelete = false;
            $scope.newName = $scope.category.title;
            $scope.startRename = function () {
                $scope.newName = $scope.category.title;
                $scope.showRename = true;
            };
            $scope.getFolderFeedsSummary = function (cat) {
                if (!cat || !Array.isArray(cat.feeds) || cat.feeds.length === 0) {
                    return 'No feeds assigned';
                }
                return cat.feeds.map(function (f) { return f.title; }).join(', ');
            };
            $scope.rename = function () {
                if (!$scope.newName || !$scope.newName.trim()) {
                    return;
                }
                $scope.category.setTitle($scope.newName.trim());
                $scope.showRename = false;
                $scope.$emit('changed');
            };
            $scope.remove = function () {
                $scope.category.remove();
                $scope.$emit('changed');
            };
        }
    };
});

sputnik.directive('organizeFeed', function (articlesService, feedsService) {
    return {
        restrict: 'A',
        replace: false,
        templateUrl: './views/directives/organizeFeed.html',
        scope: {
            feed: '=organizeFeed',
            categoriesNames: '=',
        },
        link: function ($scope) {
            $scope.showRename = false;
            $scope.editedTitle = $scope.feed.title;
            $scope.showDelete = false;
            $scope.checkingHealth = false;
            $scope.chosenCategoryName = $scope.feed.category || '';
            
            $scope.$watch('feed.category', function (val) {
                $scope.chosenCategoryName = val || '';
            });
            
            $scope.startRename = function () {
                $scope.editedTitle = $scope.feed.title;
                $scope.showRename = true;
            };
            $scope.saveRename = function () {
                if ($scope.editedTitle && $scope.editedTitle.trim()) {
                    $scope.feed.title = $scope.editedTitle.trim();
                    $scope.feed.customTitle = true;
                }
                $scope.showRename = false;
            };
            $scope.cancelRename = function () {
                $scope.showRename = false;
            };
            $scope.changeCategory = function () {
                $scope.feed.category = $scope.chosenCategoryName || undefined;
                $scope.$emit('changed');
            };
            $scope.togglePause = function () {
                $scope.feed.paused = !$scope.feed.paused;
            };
            $scope.checkHealth = function () {
                if ($scope.checkingHealth) { return; }
                $scope.checkingHealth = true;
                feedsService.checkFeedHealth($scope.feed).then(function (res) {
                    $scope.checkingHealth = false;
                    $scope.$emit('showNotification', $scope.feed.title + ': ' + (res && res.label ? res.label : 'Checked'));
                    if (!$scope.$$phase && !$scope.$root.$$phase) { $scope.$apply(); }
                }, function () {
                    $scope.checkingHealth = false;
                    if (!$scope.$$phase && !$scope.$root.$$phase) { $scope.$apply(); }
                });
            };
            $scope.formatLastChecked = function (ts) {
                if (!ts) {
                    return '—';
                }
                try {
                    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                } catch (e) {
                    return '—';
                }
            };
            $scope.remove = function () {
                var url = $scope.feed.url;
                $scope.feed.remove();
                articlesService.removeAllForFeed(url).then(function () {
                    return articlesService.refreshStats();
                });
                $scope.$emit('changed');
            };
        }
    };
});