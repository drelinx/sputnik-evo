'use strict';

function ImportExportCtrl($scope, $location, feedsService, articlesService, config) {
    
    $scope.state = 'waitingForUser';
    $scope.exportVisible = (feedsService.feeds.length > 0);
    $scope.stats = articlesService.stats;
    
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
    
    $scope.openImportDialog = function () {
        angular.element('#selectedOpmlPath').trigger('click');
    };
    
    $scope.openRestoreSnapshotDialog = function () {
        angular.element('#restoreSnapshotPath').trigger('click');
    };
    
    $scope.openImportRulesDialog = function () {
        angular.element('#importRulesPath').trigger('click');
    };
    
    setTimeout(function () {
        angular.element('#selectedOpmlPath').on('change', function () {
            var inputEl = this;
            var file = inputEl.files && inputEl.files[0];
            if (!file) {
                return;
            }
            var reader = new FileReader();
            reader.onload = function (evt) {
                var opmlFileContent = evt.target.result;
                inputEl.value = '';
                $scope.$apply(function () {
                    if (feedsService.isValidOpml(opmlFileContent)) {
                        feedsService.importOpml(opmlFileContent);
                        $location.path('/');
                    } else {
                        $scope.state = 'importFileInvalid';
                    }
                });
            };
            reader.readAsText(file, 'utf-8');
        });
        
        angular.element('#restoreSnapshotPath').on('change', function () {
            var inputEl = this;
            var file = inputEl.files && inputEl.files[0];
            if (!file) {
                return;
            }
            var reader = new FileReader();
            reader.onload = function (evt) {
                var raw = evt.target.result;
                inputEl.value = '';
                try {
                    var parsed = JSON.parse(raw);
                    articlesService.restoreWorkspaceSnapshot(parsed, config).then(function () {
                        $scope.$apply(function () {
                            $scope.$emit('showNotification', 'Workspace snapshot restored.');
                            $location.path('/');
                        });
                    }, function () {
                        $scope.$apply(function () {
                            $scope.state = 'snapshotFileInvalid';
                        });
                    });
                } catch (e) {
                    $scope.$apply(function () {
                        $scope.state = 'snapshotFileInvalid';
                    });
                }
            };
            reader.readAsText(file, 'utf-8');
        });
        
        angular.element('#importRulesPath').on('change', function () {
            var inputEl = this;
            var file = inputEl.files && inputEl.files[0];
            if (!file) {
                return;
            }
            var reader = new FileReader();
            reader.onload = function (evt) {
                var raw = evt.target.result;
                inputEl.value = '';
                try {
                    var parsed = JSON.parse(raw);
                    articlesService.importRulesSnapshot(parsed).then(function (res) {
                        $scope.$apply(function () {
                            $scope.state = 'rulesImportDone';
                            var added = (res && res.importedCount) || 0;
                            var updated = (res && res.updatedCount) || 0;
                            $scope.$emit('showNotification', 'Rules imported (' + added + ' added, ' + updated + ' updated).');
                        });
                    }, function () {
                        $scope.$apply(function () {
                            $scope.state = 'rulesFileInvalid';
                        });
                    });
                } catch (e) {
                    $scope.$apply(function () {
                        $scope.state = 'rulesFileInvalid';
                    });
                }
            };
            reader.readAsText(file, 'utf-8');
        });
    }, 0);
    
    $scope.openExportDialog = function () {
        var opmlData = feedsService.exportOpml();
        downloadTextFile('sputnik-feeds.opml.xml', opmlData, 'application/xml;charset=utf-8');
        $scope.state = 'exportDone';
    };
    
    $scope.exportSavedMarkdown = function () {
        articlesService.exportSavedMarkdown().then(function (md) {
            downloadTextFile('saturnik-saved-digest.md', md, 'text/markdown;charset=utf-8');
            $scope.state = 'markdownDone';
        });
    };
    
    $scope.exportSavedCsv = function () {
        articlesService.exportSavedCsv().then(function (csv) {
            downloadTextFile('saturnik-saved-articles.csv', csv, 'text/csv;charset=utf-8');
            $scope.state = 'csvDone';
        });
    };
    
    $scope.exportSavedHtmlBookmarks = function () {
        articlesService.exportSavedHtmlBookmarks().then(function (html) {
            downloadTextFile('saturnik-saved-bookmarks.html', html, 'text/html;charset=utf-8');
            $scope.state = 'bookmarksDone';
        });
    };
    
    $scope.exportRulesJson = function () {
        articlesService.exportRulesSnapshot(config).then(function (payload) {
            downloadTextFile('sputnik-rules-backup.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
            $scope.state = 'rulesExportDone';
            $scope.$emit('showNotification', 'Rules JSON backup downloaded.');
        });
    };
    
    $scope.exportWorkspaceSnapshot = function () {
        articlesService.exportWorkspaceSnapshot(config).then(function (snapshot) {
            downloadTextFile('sputnik-workspace-backup.json', JSON.stringify(snapshot, null, 2), 'application/json;charset=utf-8');
            $scope.state = 'snapshotDone';
        });
    };
    
    $scope.loadSampleLibrary = function () {
        articlesService.loadSampleLibrary().then(function () {
            $scope.$emit('showNotification', 'Sample editorial library loaded.');
            $location.path('/');
        });
    };
    
    articlesService.refreshStats();
}