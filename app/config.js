'use strict';

function initSputnikConfig() {
    
    var fs = require('fs');
    var gui = require('nw.gui');
    
    function generateGuid() {
        var crypto = require('crypto');
        var rand = crypto.randomBytes(8).toString('hex');
        var now = Date.now().toString();
        return crypto.createHash('md5').update(rand + now).digest('hex');
    }
    
    var appConf = JSON.parse(fs.readFileSync('./appConfig.json'));
    
    var dataHomeFolder = appConf.dataHomeFolder;
    if (appConf.targetPlatform === 'macos') {
        dataHomeFolder = gui.App.dataPath;
    } else {
        dataHomeFolder = '../data';
    }
    
    if (!fs.existsSync(dataHomeFolder)) {
        fs.mkdirSync(dataHomeFolder);
    }
    
    var userConf = {};
    var userConfPath = dataHomeFolder + '/config.json';
    if (fs.existsSync(userConfPath)) {
        userConf = JSON.parse(fs.readFileSync(userConfPath));
    }
    
    function setUserConfProperty(key, value) {
        userConf[key] = value;
        fs.writeFile(userConfPath, JSON.stringify(userConf, null, 4), { encoding: 'utf8' });
    }
    
    // default values
    
    if (!userConf.guid && localStorage.guid) {
        // legacy from v0.9.0
        // guid was stored in localStorage
        setUserConfProperty('guid', localStorage.guid);
    }
    if (!userConf.guid) {
        setUserConfProperty('guid', generateGuid());
    }
    
    if (userConf.articlesPerPage === undefined) {
        setUserConfProperty('articlesPerPage', 30);
    }
    
    if (userConf.deleteOldArticles === undefined || !userConf._deleteOldDefaultOff) {
        setUserConfProperty('deleteOldArticles', false);
        setUserConfProperty('_deleteOldDefaultOff', true);
    }
    
    if (userConf.keepArticlesForMonths === undefined) {
        setUserConfProperty('keepArticlesForMonths', 12);
    }
    
    if (userConf.keepTaggedArticlesForever === undefined) {
        setUserConfProperty('keepTaggedArticlesForever', true);
    }
    
    if (userConf.keepSavedArticlesForever === undefined) {
        setUserConfProperty('keepSavedArticlesForever', true);
    }
    
    if (userConf.autoUpdateOnStartup === undefined) {
        setUserConfProperty('autoUpdateOnStartup', false);
    }
    if (userConf.readingSurface === undefined) {
        setUserConfProperty('readingSurface', 'paper');
    }
    if (userConf.readingTypeface === undefined) {
        setUserConfProperty('readingTypeface', 'serif');
    }
    if (userConf.readingFontSize === undefined) {
        setUserConfProperty('readingFontSize', 'm');
    }
    if (userConf.readingWidth === undefined) {
        setUserConfProperty('readingWidth', 'm');
    }
    if (userConf.openingDropCaps === undefined) {
        setUserConfProperty('openingDropCaps', false);
    }
    if (userConf.streamViewMode === undefined) {
        setUserConfProperty('streamViewMode', 'split');
    }
    if (userConf.streamExcerpts === undefined) {
        setUserConfProperty('streamExcerpts', true);
    }
    if (userConf.streamThumbnails === undefined) {
        setUserConfProperty('streamThumbnails', true);
    }
    if (userConf.collapsedCategories === undefined) {
        setUserConfProperty('collapsedCategories', {});
    }
    if (userConf.autoMarkReadOnOpen === undefined) {
        setUserConfProperty('autoMarkReadOnOpen', false);
    }
    if (userConf.uiDarkMode === undefined) {
        setUserConfProperty('uiDarkMode', false);
    }
    if (userConf.saveArticleOnPoints === undefined) {
        setUserConfProperty('saveArticleOnPoints', true);
    }
    if (userConf.saveArticleOnTag === undefined || !userConf._defaultsV4Applied) {
        setUserConfProperty('saveArticleOnTag', true);
    }
    if (userConf.excludePinnedFromFeedCap === undefined || !userConf._defaultsV3Applied) {
        setUserConfProperty('excludePinnedFromFeedCap', true);
    }
    if (userConf.crtScanlines === undefined) {
        setUserConfProperty('crtScanlines', false);
    }
    if (userConf.glowingTitles === undefined) {
        setUserConfProperty('glowingTitles', false);
    }
    if (userConf.readingSurface === 'custom' || userConf.readingSurface === 'blend') {
        setUserConfProperty('readingSurface', 'orange-phosphor');
    }
    if (userConf.backgroundMode === undefined) {
        setUserConfProperty('backgroundMode', 'default');
    }
    if (userConf.backgroundCustomUrl === undefined) {
        setUserConfProperty('backgroundCustomUrl', '');
    }
    if (userConf.backgroundCustomSource === undefined) {
        setUserConfProperty('backgroundCustomSource', 'url');
    }
    if (userConf.backgroundCustomTile === undefined) {
        setUserConfProperty('backgroundCustomTile', false);
    }
    if (userConf.backgroundPresetId === undefined) {
        setUserConfProperty('backgroundPresetId', 'paper-teal');
    }
    if (userConf.backgroundPeapixCountry === undefined) {
        setUserConfProperty('backgroundPeapixCountry', 'us');
    }
    if (userConf.backgroundPeapix === undefined) {
        setUserConfProperty('backgroundPeapix', null);
    }
    if (userConf.backgroundMatchTheme === undefined) {
        setUserConfProperty('backgroundMatchTheme', false);
    }
    if (userConf.backgroundOverlayEnabled === undefined) {
        setUserConfProperty('backgroundOverlayEnabled', false);
    }
    if (userConf.backgroundOverlayType === undefined) {
        setUserConfProperty('backgroundOverlayType', 'scanlines');
    }
    if (userConf.limitDeletedArticles === undefined) {
        setUserConfProperty('limitDeletedArticles', false);
    }
    if (userConf.maxDeletedArticles === undefined) {
        setUserConfProperty('maxDeletedArticles', 100);
    }
    if (userConf.articleSortBy === undefined) {
        setUserConfProperty('articleSortBy', 'published');
    }
    if (userConf.articleSortDir === undefined) {
        setUserConfProperty('articleSortDir', 'desc');
    }
    if (userConf.pointsIcon === undefined) {
        setUserConfProperty('pointsIcon', 'star');
    }
    if (userConf.scrollLinesPerJump === undefined || (!userConf._defaultsV3Applied && Number(userConf.scrollLinesPerJump) === 12)) {
        setUserConfProperty('scrollLinesPerJump', 15);
    }
    if (!userConf._defaultsV3Applied) {
        setUserConfProperty('_defaultsV3Applied', true);
    }
    if (!userConf._defaultsV4Applied) {
        setUserConfProperty('_defaultsV4Applied', true);
    }
    
    return  {
        get version() {
            return gui.App.manifest.version;
        },
        get dataHomeFolder() {
            return dataHomeFolder;
        },
        
        get targetPlatform() {
            return appConf.targetPlatform;
        },
        get websiteUrl() {
            return appConf.websiteUrl;
        },
        get websiteUrlUpdate() {
            return appConf.websiteUrlUpdate;
        },
        get websiteUrlDonate() {
            return appConf.websiteUrlDonate;
        },
        get analyticsUrl() {
            return appConf.analyticsUrl;
        },
        get checkUpdatesUrl() {
            return appConf.checkUpdatesUrl;
        },
        
        get guid() {
            return userConf.guid;
        },
        get articlesPerPage() {
            return userConf.articlesPerPage;
        },
        set articlesPerPage(value) {
            setUserConfProperty('articlesPerPage', value);
        },
        get lastFeedsDownload() {
            return userConf.lastFeedsDownload;
        },
        set lastFeedsDownload(value) {
            setUserConfProperty('lastFeedsDownload', value);
        },
        get deleteOldArticles() {
            return Boolean(userConf.deleteOldArticles);
        },
        set deleteOldArticles(value) {
            setUserConfProperty('deleteOldArticles', Boolean(value));
        },
        get keepArticlesForMonths() {
            return userConf.keepArticlesForMonths;
        },
        set keepArticlesForMonths(value) {
            setUserConfProperty('keepArticlesForMonths', value);
        },
        get keepTaggedArticlesForever() {
            return userConf.keepTaggedArticlesForever;
        },
        set keepTaggedArticlesForever(value) {
            setUserConfProperty('keepTaggedArticlesForever', value);
        },
        get keepSavedArticlesForever() {
            return userConf.keepSavedArticlesForever;
        },
        set keepSavedArticlesForever(value) {
            setUserConfProperty('keepSavedArticlesForever', value);
        },
        get autoUpdateOnStartup() {
            return Boolean(userConf.autoUpdateOnStartup);
        },
        set autoUpdateOnStartup(value) {
            setUserConfProperty('autoUpdateOnStartup', Boolean(value));
        },
        get readingSurface() {
            return userConf.readingSurface;
        },
        set readingSurface(value) {
            setUserConfProperty('readingSurface', value);
        },
        get readingTypeface() {
            return userConf.readingTypeface;
        },
        set readingTypeface(value) {
            setUserConfProperty('readingTypeface', value);
        },
        get readingFontSize() {
            return userConf.readingFontSize;
        },
        set readingFontSize(value) {
            setUserConfProperty('readingFontSize', value);
        },
        get readingWidth() {
            return userConf.readingWidth;
        },
        set readingWidth(value) {
            setUserConfProperty('readingWidth', value);
        },
        get openingDropCaps() {
            return userConf.openingDropCaps;
        },
        set openingDropCaps(value) {
            setUserConfProperty('openingDropCaps', value);
        },
        get streamViewMode() {
            var m = userConf.streamViewMode;
            if (m === 'split' || m === 'magazine' || m === 'pinboard' || m === 'headlines') {
                return m;
            }
            return m === 'compact' ? 'headlines' : 'split';
        },
        set streamViewMode(value) {
            setUserConfProperty('streamViewMode', value);
        },
        get streamExcerpts() {
            return userConf.streamExcerpts;
        },
        set streamExcerpts(value) {
            setUserConfProperty('streamExcerpts', value);
        },
        get streamThumbnails() {
            return userConf.streamThumbnails;
        },
        set streamThumbnails(value) {
            setUserConfProperty('streamThumbnails', value);
        },
        get collapsedCategories() {
            return userConf.collapsedCategories || {};
        },
        set collapsedCategories(value) {
            setUserConfProperty('collapsedCategories', value || {});
        },
        get autoMarkReadOnOpen() {
            return Boolean(userConf.autoMarkReadOnOpen);
        },
        set autoMarkReadOnOpen(value) {
            setUserConfProperty('autoMarkReadOnOpen', Boolean(value));
        },
        get uiDarkMode() {
            return Boolean(userConf.uiDarkMode);
        },
        set uiDarkMode(value) {
            setUserConfProperty('uiDarkMode', Boolean(value));
        },
        get saveArticleOnPoints() {
            return Boolean(userConf.saveArticleOnPoints);
        },
        set saveArticleOnPoints(value) {
            setUserConfProperty('saveArticleOnPoints', Boolean(value));
        },
        get saveArticleOnTag() {
            return Boolean(userConf.saveArticleOnTag);
        },
        set saveArticleOnTag(value) {
            setUserConfProperty('saveArticleOnTag', Boolean(value));
        },
        get excludePinnedFromFeedCap() {
            return Boolean(userConf.excludePinnedFromFeedCap);
        },
        set excludePinnedFromFeedCap(value) {
            setUserConfProperty('excludePinnedFromFeedCap', Boolean(value));
        },
        get crtScanlines() {
            return Boolean(userConf.crtScanlines);
        },
        set crtScanlines(value) {
            setUserConfProperty('crtScanlines', Boolean(value));
        },
        get glowingTitles() {
            return Boolean(userConf.glowingTitles);
        },
        set glowingTitles(value) {
            setUserConfProperty('glowingTitles', Boolean(value));
        },
        get backgroundMode() {
            var m = userConf.backgroundMode;
            if (m === 'default' || m === 'custom' || m === 'peapix' || m === 'preset') {
                return m;
            }
            return 'default';
        },
        set backgroundMode(value) {
            setUserConfProperty('backgroundMode', value);
        },
        get backgroundCustomUrl() {
            return typeof userConf.backgroundCustomUrl === 'string' ? userConf.backgroundCustomUrl : '';
        },
        set backgroundCustomUrl(value) {
            setUserConfProperty('backgroundCustomUrl', typeof value === 'string' ? value : '');
        },
        get backgroundCustomSource() {
            return userConf.backgroundCustomSource === 'upload' ? 'upload' : 'url';
        },
        set backgroundCustomSource(value) {
            setUserConfProperty('backgroundCustomSource', value === 'upload' ? 'upload' : 'url');
        },
        get backgroundCustomTile() {
            return Boolean(userConf.backgroundCustomTile);
        },
        set backgroundCustomTile(value) {
            setUserConfProperty('backgroundCustomTile', Boolean(value));
        },
        get backgroundPresetId() {
            return typeof userConf.backgroundPresetId === 'string' ? userConf.backgroundPresetId : 'paper-teal';
        },
        set backgroundPresetId(value) {
            setUserConfProperty('backgroundPresetId', value);
        },
        get backgroundPeapixCountry() {
            return userConf.backgroundPeapixCountry === 'jp' ? 'jp' : 'us';
        },
        set backgroundPeapixCountry(value) {
            setUserConfProperty('backgroundPeapixCountry', value === 'jp' ? 'jp' : 'us');
        },
        get backgroundPeapix() {
            return userConf.backgroundPeapix || null;
        },
        set backgroundPeapix(value) {
            setUserConfProperty('backgroundPeapix', value || null);
        },
        get backgroundMatchTheme() {
            return Boolean(userConf.backgroundMatchTheme);
        },
        set backgroundMatchTheme(value) {
            setUserConfProperty('backgroundMatchTheme', Boolean(value));
        },
        get backgroundOverlayEnabled() {
            return Boolean(userConf.backgroundOverlayEnabled);
        },
        set backgroundOverlayEnabled(value) {
            setUserConfProperty('backgroundOverlayEnabled', Boolean(value));
        },
        get backgroundOverlayType() {
            var t = userConf.backgroundOverlayType;
            if (t === 'scanlines' || t === 'diagonal-scanlines' || t === 'blur' || t === 'pixel-matrix' || t === 'droplets') {
                return t;
            }
            return 'scanlines';
        },
        set backgroundOverlayType(value) {
            var valid = (value === 'scanlines' || value === 'diagonal-scanlines' || value === 'blur' || value === 'pixel-matrix' || value === 'droplets') ? value : 'scanlines';
            setUserConfProperty('backgroundOverlayType', valid);
        },
        get limitDeletedArticles() {
            return Boolean(userConf.limitDeletedArticles);
        },
        set limitDeletedArticles(value) {
            setUserConfProperty('limitDeletedArticles', Boolean(value));
        },
        get maxDeletedArticles() {
            var n = parseInt(userConf.maxDeletedArticles, 10);
            if (!Number.isFinite(n) || n < 1) {
                return 100;
            }
            return Math.min(10000, n);
        },
        set maxDeletedArticles(value) {
            var n = parseInt(value, 10);
            if (!Number.isFinite(n) || n < 1) {
                return;
            }
            setUserConfProperty('maxDeletedArticles', Math.min(10000, n));
        },
        get articleSortBy() {
            var v = userConf.articleSortBy;
            if (v === 'published' || v === 'added' || v === 'author' || v === 'subject' || v === 'points') {
                return v;
            }
            return 'published';
        },
        set articleSortBy(value) {
            var valid = (value === 'published' || value === 'added' || value === 'author' || value === 'subject' || value === 'points') ? value : 'published';
            setUserConfProperty('articleSortBy', valid);
        },
        get articleSortDir() {
            return userConf.articleSortDir === 'asc' ? 'asc' : 'desc';
        },
        set articleSortDir(value) {
            setUserConfProperty('articleSortDir', value === 'asc' ? 'asc' : 'desc');
        },
        get pointsIcon() {
            return userConf.pointsIcon === 'heart' ? 'heart' : 'star';
        },
        set pointsIcon(value) {
            setUserConfProperty('pointsIcon', value === 'heart' ? 'heart' : 'star');
        },
        get scrollLinesPerJump() {
            var n = parseInt(userConf.scrollLinesPerJump, 10);
            if (!Number.isFinite(n) || n < 1) {
                return 15;
            }
            return Math.min(200, n);
        },
        set scrollLinesPerJump(value) {
            var n = parseInt(value, 10);
            if (!Number.isFinite(n) || n < 1) {
                return;
            }
            setUserConfProperty('scrollLinesPerJump', Math.min(200, n));
        }
    };
}