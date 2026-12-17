'use strict';

var sputnik = angular.module('sputnik', ['ngRoute', 'ngSanitize', 'ngAnimate']);

sputnik.config(function ($provide, $routeProvider) {
    
    var config = initSputnikConfig();
    
    $provide.value('config', config);
    
    var feedsStorage = require('./models/feedsStorage');
    var dataPath = config.dataHomeFolder + '/feeds.json';
    $provide.value('feedsStorage', feedsStorage.make(dataPath));
    
    var articlesStorage = require('./models/articlesStorage');
    var dbPath = config.dataHomeFolder + '/articles.nedb';
    $provide.value('articlesStorage', articlesStorage.make(dbPath));
    
    $provide.value('feedsWaitingRoom', require('./helpers/feedsWaitingRoom').init(config.dataHomeFolder + '/feeds-waiting-room'));
    
    $provide.value('opml', require('./helpers/opml'));
    $provide.value('net', require('./helpers/net'));
    $provide.value('feedParser', require('./helpers/feedParser'));
    
    $routeProvider.when('/', {
        controller: 'ReadCtrl',
        templateUrl: 'views/read.html'
    }).when('/importExport', {
        controller: 'ImportExportCtrl',
        templateUrl: 'views/importExport.html'
    }).when('/add', {
        controller: 'AddFeedCtrl',
        templateUrl: 'views/addFeed.html'
    }).when('/manage', {
        controller: 'OrganizeCtrl',
        templateUrl: 'views/organize.html'
    }).when('/manage/:tab', {
        controller: 'OrganizeCtrl',
        templateUrl: 'views/organize.html'
    }).when('/organize', {
        controller: 'OrganizeCtrl',
        templateUrl: 'views/organize.html'
    }).when('/tags', {
        controller: 'TagsCtrl',
        templateUrl: 'views/tags.html'
    }).when('/settings', {
        controller: 'SettingsCtrl',
        templateUrl: 'views/settings.html'
    }).when('/stats', {
        controller: 'StatsCtrl',
        templateUrl: 'views/stats.html'
    }).when('/about/:subview', {
        controller: 'AboutCtrl',
        templateUrl: 'views/about/main.html'
    });
});

sputnik.directive('sputnikFileChange', function ($parse) {
    return {
        restrict: 'A',
        link: function (scope, element, attrs) {
            var handler = $parse(attrs.sputnikFileChange);
            element.on('change', function (event) {
                var files = event.target && event.target.files;
                scope.$apply(function () {
                    handler(scope, { $files: files, $event: event });
                });
                event.target.value = '';
            });
        }
    };
});