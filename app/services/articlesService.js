'use strict';

sputnik.factory('articlesService', function ($rootScope, articlesStorage, feedsService, config) {
    
    var Q = require('q');
    
    var tags;
    var rules = [];
    
    //-----------------------------------------------------
    // Helper functions
    //-----------------------------------------------------
    
    function getTag(tagId) {
        for (var i = 0; i < tags.length; i += 1) {
            if (tags[i]._id === tagId) {
                return tags[i];
            }
        }
        return null;
    }
    
    function mapTagIdsToTags(tagsIds) {
        if (!tagsIds || tagsIds.length === 0) {
            return [];
        }
        var mappedTags = tagsIds.map(getTag).filter(Boolean);
        mappedTags.sort(function (a, b) {
            return a.name.localeCompare(b.name);
        });
        return mappedTags;
    }
    
    function hasTag(art, tagId) {
        for (var i = 0; i < art.tags.length; i += 1) {
            if (art.tags[i].id === tagId) {
                return true;
            }
        }
        return false;
    }
    
    var TAG_PALETTE = [
        { bg: '#eaf5f6', border: '#c2dfe3', text: '#16606a' },
        { bg: '#f5ecf2', border: '#dec3d5', text: '#572d49' },
        { bg: '#fdf2e4', border: '#efd1aa', text: '#8f5209' },
        { bg: '#ebf6ec', border: '#c2e1c6', text: '#22622e' },
        { bg: '#ecf1fb', border: '#c5d4f1', text: '#2a4987' },
        { bg: '#fcedf1', border: '#f0c2cf', text: '#941e44' },
        { bg: '#f3edfa', border: '#d5c2ec', text: '#523080' },
        { bg: '#fef5e6', border: '#f1d6a7', text: '#805612' },
        { bg: '#e9f6f2', border: '#bae1d6', text: '#16614f' },
        { bg: '#f8efeb', border: '#e6cac0', text: '#7f3c24' }
    ];
    
    function decorateTag(tag, index) {
        tag.id = tag._id;
        var colorIdx = (typeof tag.colorIndex === 'number' && tag.colorIndex >= 0)
            ? (tag.colorIndex % TAG_PALETTE.length)
            : (typeof index === 'number' ? index % TAG_PALETTE.length : 0);
        var palette = TAG_PALETTE[colorIdx];
        tag.color = palette;
        tag.colorStyle = {
            backgroundColor: palette.bg,
            borderColor: palette.border,
            color: palette.text
        };
        tag.setName = function (newName) {
            return articlesStorage.changeTagName(tag.id, newName)
            .then(function (result) {
                return reloadTags();
            });
        }
        tag.remove = function () {
            return articlesStorage.removeTag(tag.id)
            .then(function () {
                return reloadTags();
            })
            .then(function () {
                return refreshStats();
            });
        }
    }
    
    function recountUnread(feedUrl) {
        var deferred = Q.defer();
        
        articlesStorage.countUnread(feedUrl)
        .then(function (count) {
            $rootScope.$broadcast('unreadArticlesCountChanged', feedUrl, count);
            deferred.resolve(count);
        });
        
        return deferred.promise;
    }
    
    function reloadTags() {
        var deferred = Q.defer();
        
        articlesStorage.getTags()
        .then(function (refreshedTags) {
            refreshedTags.forEach(function (t, idx) {
                decorateTag(t, idx);
            });
            tags = refreshedTags;
            $rootScope.$broadcast('tagsListChanged');
            deferred.resolve();
        });
        
        return deferred.promise;
    }

    function reloadRules() {
        return articlesStorage.getRules()
        .then(function (refreshedRules) {
            rules = Array.isArray(refreshedRules) ? refreshedRules : [];
            $rootScope.$broadcast('rulesListChanged', rules);
            return rules;
        });
    }
    
    var stats = {
        byFeed: {},
        totalArticles: 0,
        totalUnread: 0,
        totalSaved: 0,
        totalTagged: 0,
        totalPoints: 0,
        totalDeleted: 0,
        todayCount: 0
    };
    
    function refreshStats() {
        return articlesStorage.getStats()
        .then(function (result) {
            if (result) {
                stats.byFeed = result.byFeed || {};
                stats.totalArticles = result.totalArticles || 0;
                stats.totalUnread = result.totalUnread || 0;
                stats.totalSaved = result.totalSaved || 0;
                stats.totalTagged = result.totalTagged || 0;
                stats.totalPoints = result.totalPoints || 0;
                stats.totalDeleted = result.totalDeleted || 0;
                stats.todayCount = result.todayCount || 0;
                feedsService.feeds.forEach(function (feed) {
                    var info = stats.byFeed[feed.url];
                    feed.totalArticlesCount = info ? info.total : 0;
                    if (info && typeof info.unread === 'number') {
                        feed.unreadArticlesCount = info.unread;
                    }
                });
                $rootScope.$broadcast('statsUpdated', stats);
            }
            return stats;
        });
    }
    
    function stripHtml(html) {
        return String(html || '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }
    
    function extractExcerpt(html) {
        var plain = stripHtml(html);
        if (plain.length <= 155) {
            return plain;
        }
        return plain.slice(0, 152).replace(/\s+\S*$/, '') + '...';
    }
    
    function computeReadingTime(html) {
        var plain = stripHtml(html);
        if (!plain) {
            return 1;
        }
        var words = plain.split(/\s+/).length;
        return Math.max(1, Math.round(words / 210));
    }
    
    function extractThumbnail(html) {
        var match = String(html || '').match(/<img[^>]+src=["']([^"']+)["']/i);
        return match ? match[1] : null;
    }
    
    function formatRelativeTime(ts) {
        if (!ts) { return ''; }
        var diff = Math.max(0, Date.now() - ts);
        var min = Math.floor(diff / 60000);
        if (min < 1) { return 'just now'; }
        if (min < 60) { return min + 'm ago'; }
        var hrs = Math.floor(min / 60);
        if (hrs < 24) { return hrs + 'h ago'; }
        var days = Math.floor(hrs / 24);
        if (days < 7) { return days + 'd ago'; }
        return new Date(ts).toLocaleDateString();
    }
    
    function daysLeftInTrash(deletedAt) {
        if (!deletedAt) { return 7; }
        var msLeft = (7 * 24 * 60 * 60 * 1000) - (Date.now() - deletedAt);
        return Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
    }
    
    function getSiteHost(url) {
        try {
            return new URL(url).hostname.replace(/^www\./, '');
        } catch (e) {
            return '';
        }
    }
    
    function decorateArticle(art) {
        art.id = 'article-' + art._id;
        art.content = art.content || '';
        art.pubDate = new Date(art.pubTime);
        art.relativeTime = formatRelativeTime(art.pubTime);
        art.formattedDate = art.pubDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        art.siteHost = getSiteHost(art.link || art.feedUrl);
        art.author = art.author ? String(art.author).trim() : '';
        art.shortAuthor = art.author.length > 16 ? (art.author.slice(0, 15).trim() + '\u2026') : art.author;
        art.isSaved = Boolean(art.isSaved);
        art.isDeleted = Boolean(art.isDeleted);
        art.trashDaysLeft = art.isDeleted ? daysLeftInTrash(art.deletedAt) : null;
        art.note = art.note || '';
        art.points = (typeof art.points === 'number' && Number.isFinite(art.points))
            ? Math.max(0, Math.min(5, Math.round(art.points)))
            : 0;
        art.readingTime = computeReadingTime(art.content);
        art.excerpt = extractExcerpt(art.content);
        art.thumbnail = extractThumbnail(art.content);
        
        art.tags = mapTagIdsToTags(art.tags);
        
        art.setIsRead = function (newIsRead) {
            var deferred = Q.defer();
            
            this.isRead = newIsRead;
            var that = this;
            articlesStorage.setArticleReadState(this.guid, newIsRead)
            .then(function () {
                return recountUnread(that.feed ? that.feed.url : that.feedUrl);
            })
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                $rootScope.$broadcast('articleReadStateChanged', art);
                deferred.resolve();
            });
            
            return deferred.promise;
        };
        
        art.setIsSaved = function (newIsSaved) {
            var deferred = Q.defer();
            this.isSaved = Boolean(newIsSaved);
            articlesStorage.setArticleSaveState(this.guid, this.isSaved)
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                $rootScope.$broadcast('articleSaveStateChanged', art);
                deferred.resolve();
            });
            return deferred.promise;
        };
        
        art.setIsDeleted = function (newIsDeleted) {
            var deferred = Q.defer();
            var flag = newIsDeleted !== false;
            this.isDeleted = flag;
            this.deletedAt = flag ? Date.now() : null;
            this.trashDaysLeft = flag ? 7 : null;
            var that = this;
            var maxTrash = (flag && config.limitDeletedArticles) ? config.maxDeletedArticles : null;
            articlesStorage.setArticleDeleteState(this.guid, flag, maxTrash)
            .then(function () {
                return recountUnread(that.feed ? that.feed.url : that.feedUrl);
            })
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                $rootScope.$broadcast('articleDeleteStateChanged', art);
                deferred.resolve();
            });
            return deferred.promise;
        };
        
        art.deleteForever = function () {
            var deferred = Q.defer();
            articlesStorage.deleteArticleForever(this.guid)
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                $rootScope.$broadcast('articleDeletedForever', art);
                deferred.resolve();
            });
            return deferred.promise;
        };
        
        art.saveNote = function (noteText) {
            var deferred = Q.defer();
            this.note = noteText ? String(noteText).trim() : '';
            articlesStorage.setArticleNote(this.guid, this.note)
            .then(function () {
                $rootScope.$broadcast('articleNoteChanged', art);
                deferred.resolve();
            });
            return deferred.promise;
        };
        
        art.setPoints = function (pointsValue) {
            var deferred = Q.defer();
            var parsed = parseInt(pointsValue, 10);
            var nextPoints = (Number.isFinite(parsed) && parsed >= 1) ? Math.min(5, parsed) : 0;
            this.points = nextPoints;
            articlesStorage.setArticlePoints(this.guid, nextPoints)
            .then(function () {
                if (nextPoints >= 1 && config.saveArticleOnPoints && !art.isSaved) {
                    return art.setIsSaved(true);
                }
            })
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                $rootScope.$broadcast('articlePointsChanged', art);
                deferred.resolve();
            });
            return deferred.promise;
        };
        
        art.toggleTag = function (tagId) {
            var deferred = Q.defer();
            var addingTag = !hasTag(art, tagId);
            
            var promise;
            if (!addingTag) {
                promise = articlesStorage.untagArticle(art.guid, tagId);
            } else {
                promise = articlesStorage.tagArticle(art.guid, tagId);
            }
            promise.then(function (article) {
                art.tags = mapTagIdsToTags(article.tags);
                if (addingTag && config.saveArticleOnTag && !art.isSaved) {
                    return art.setIsSaved(true);
                }
            }).then(function () {
                return refreshStats();
            }).then(function () {
                $rootScope.$broadcast('articleTagsChanged', art);
                deferred.resolve();
            });
            
            return deferred.promise;
        };
        
        art.addNewTag = function (tagName) {
            var deferred = Q.defer();
            
            addTag(tagName)
            .then(function (addedTag) {
                return articlesStorage.tagArticle(art.guid, addedTag._id);
            })
            .then(function (article) {
                art.tags = mapTagIdsToTags(article.tags);
                if (config.saveArticleOnTag && !art.isSaved) {
                    return art.setIsSaved(true);
                }
            })
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                $rootScope.$broadcast('articleTagsChanged', art);
                deferred.resolve();
            });
            
            return deferred.promise;
        }
        
        art.feed = feedsService.getFeedByUrl(art.feedUrl);
    }
    
    //-----------------------------------------------------
    // Init
    //-----------------------------------------------------
    
    reloadTags();
    reloadRules();
    refreshStats();
    
    feedsService.feeds.map(function (feed) {
        recountUnread(feed.url);
    });
    
    //-----------------------------------------------------
    // API methods
    //-----------------------------------------------------
    
    function digest(feedUrl, harvestedArticles, options) {
        return articlesStorage.digest(feedUrl, harvestedArticles, options)
        .then(function (digestRes) {
            if (digestRes && digestRes.rulesMatchedCount > 0) {
                reloadRules();
            }
            if (digestRes && digestRes.ruleEffects) {
                triggerRuleEffects(digestRes.ruleEffects);
            }
            return recountUnread(feedUrl)
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                return digestRes;
            });
        });
    }
    
    function getArticles(feedUrls, from, to, options) {
        var deferred = Q.defer();
        
        articlesStorage.getArticles(feedUrls, from, to, options)
        .then(function (result) {
            result.articles.forEach(decorateArticle);
            deferred.resolve(result);
        })
        .catch(function (err) {
            console.log(err)
        });
        
        return deferred.promise;
    }
    
    function markAllAsReadInFeeds(feedUrls, olderThanTime) {
        return articlesStorage.markAllAsRead(feedUrls, olderThanTime)
        .then(function (res) {
            return Q.all(feedUrls.map(function (feedUrl) {
                return recountUnread(feedUrl);
            }))
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                return res;
            });
        });
    }
    
    function restoreUnreadByGuids(guids, feedUrlsHint) {
        return articlesStorage.markGuidsUnread(guids)
        .then(function (res) {
            var urls = (res && Array.isArray(res.feedUrls) && res.feedUrls.length > 0)
                ? res.feedUrls
                : (feedUrlsHint || []);
            return Q.all(urls.map(function (feedUrl) {
                return recountUnread(feedUrl);
            }))
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                return res;
            });
        });
    }
    
    function cleanArticlesInFeeds(feedUrls, olderThanTime) {
        var maxTrash = config.limitDeletedArticles ? config.maxDeletedArticles : null;
        var cleanOptions = {
            keepTagged: Boolean(config.keepTaggedArticlesForever),
            keepSaved: Boolean(config.keepSavedArticlesForever)
        };
        return articlesStorage.cleanArticles(feedUrls, olderThanTime, maxTrash, cleanOptions)
        .then(function (res) {
            return Q.all(feedUrls.map(function (feedUrl) {
                return recountUnread(feedUrl);
            }))
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                return res;
            });
        });
    }
    
    function emptyTrash() {
        return articlesStorage.emptyTrash()
        .then(function (res) {
            return refreshStats().then(function () { return res; });
        });
    }
    
    function enforceTrashLimit() {
        if (!config.limitDeletedArticles) {
            var d = Q.defer();
            d.resolve({ ok: true, numRemoved: 0 });
            return d.promise;
        }
        return articlesStorage.enforceTrashLimit(config.maxDeletedArticles)
        .then(function (res) {
            return refreshStats().then(function () { return res; });
        });
    }
    
    function addTag(name) {
        var deferred = Q.defer();
        
        articlesStorage.addTag(name)
        .then(function (tag) {
            reloadTags()
            .then(function () {
                deferred.resolve(getTag(tag._id));
            });
        });
        
        return deferred.promise;
    }

    function createRule(rulePayload) {
        return articlesStorage.createRule(rulePayload)
        .then(function (created) {
            return reloadRules().then(function () { return created; });
        });
    }

    function updateRule(ruleId, rulePayload) {
        return articlesStorage.updateRule(ruleId, rulePayload)
        .then(function (updated) {
            return reloadRules().then(function () { return updated; });
        });
    }

    function deleteRule(ruleId) {
        return articlesStorage.deleteRule(ruleId)
        .then(function () {
            return reloadRules();
        });
    }

    function buildFeedCategoriesMap() {
        var map = {};
        feedsService.feeds.forEach(function (f) {
            if (f && f.url) {
                map[f.url] = f.category || '';
            }
        });
        return map;
    }

    var sharedAudioCtx = null;
    var lastSoundPlayedAt = 0;

    function playRuleSound(forceTest) {
        var now = Date.now();
        if (!forceTest && (now - lastSoundPlayedAt) < 1200) {
            return false;
        }
        lastSoundPlayedAt = now;
        try {
            var AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) {
                return false;
            }
            if (!sharedAudioCtx) {
                sharedAudioCtx = new AudioCtx();
            }
            if (sharedAudioCtx.state === 'suspended' && typeof sharedAudioCtx.resume === 'function') {
                sharedAudioCtx.resume().catch(function () {});
            }
            var t0 = sharedAudioCtx.currentTime;
            var notes = [659.25, 880];
            notes.forEach(function (freq, idx) {
                var osc = sharedAudioCtx.createOscillator();
                var gain = sharedAudioCtx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(freq, t0 + idx * 0.09);
                gain.gain.setValueAtTime(0.0001, t0 + idx * 0.09);
                gain.gain.exponentialRampToValueAtTime(0.14, t0 + idx * 0.09 + 0.015);
                gain.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.09 + 0.22);
                osc.connect(gain);
                gain.connect(sharedAudioCtx.destination);
                osc.start(t0 + idx * 0.09);
                osc.stop(t0 + idx * 0.09 + 0.24);
            });
            return true;
        } catch (e) {
            return false;
        }
    }

    function requestNotificationPermission() {
        var deferred = Q.defer();
        if (typeof window.Notification === 'undefined') {
            deferred.resolve('unsupported');
            return deferred.promise;
        }
        if (window.Notification.permission === 'granted' || window.Notification.permission === 'denied') {
            deferred.resolve(window.Notification.permission);
            return deferred.promise;
        }
        try {
            var res = window.Notification.requestPermission(function (perm) {
                deferred.resolve(perm);
            });
            if (res && typeof res.then === 'function') {
                res.then(deferred.resolve, function () {
                    deferred.resolve(window.Notification.permission || 'default');
                });
            }
        } catch (e) {
            deferred.resolve(window.Notification.permission || 'default');
        }
        return deferred.promise;
    }

    function triggerRuleDesktopNotification(effects, suppressFallbackToast) {
        var list = (effects && Array.isArray(effects.matchedArticles)) ? effects.matchedArticles : [];
        if (list.length === 0) {
            return false;
        }
        var first = list[0];
        var ruleLabel = (first.ruleNames && first.ruleNames.length > 0) ? first.ruleNames[0] : 'Sputnik Rule';
        var title = list.length === 1
            ? ('Rule matched: ' + ruleLabel)
            : (list.length + ' articles matched rules');
        var body = list.length === 1
            ? (first.title || 'New matching article')
            : list.slice(0, 3).map(function (a) { return a.title; }).join(' • ');

        if (typeof window.Notification !== 'undefined' && window.Notification.permission === 'granted') {
            try {
                var notif = new window.Notification(title, {
                    body: body,
                    tag: 'sputnik-rule-' + Date.now()
                });
                setTimeout(function () {
                    try { notif.close(); } catch (e) {}
                }, 7000);
                return true;
            } catch (e) {}
        }
        if (!suppressFallbackToast) {
            $rootScope.$broadcast('showNotification', title + ' — ' + body);
        }
        return false;
    }

    function triggerRuleEffects(effects, options) {
        if (!effects) {
            return;
        }
        if (effects.playSound) {
            playRuleSound(false);
        }
        if (effects.desktopNotification) {
            triggerRuleDesktopNotification(effects, Boolean(options && options.suppressFallbackToast));
        }
    }

    function runRules(ruleId) {
        return articlesStorage.runRules({
            ruleId: ruleId || null,
            feedCategories: buildFeedCategoriesMap(),
            maxDeletedArticles: config.limitDeletedArticles ? config.maxDeletedArticles : null
        }).then(function (res) {
            if (res && res.ruleEffects) {
                triggerRuleEffects(res.ruleEffects, { suppressFallbackToast: true });
            }
            var urls = (res && Array.isArray(res.affectedFeedUrls)) ? res.affectedFeedUrls : [];
            return Q.all(urls.map(function (url) {
                return recountUnread(url);
            }))
            .then(function () {
                return refreshStats();
            })
            .then(function () {
                return reloadRules();
            })
            .then(function () {
                $rootScope.$broadcast('articlesRulesApplied', res);
                return res;
            });
        });
    }
    
    function exportSavedMarkdown() {
        return articlesStorage.exportAll().then(function (data) {
            var tagMap = {};
            (data.tags || []).forEach(function (t) { tagMap[t._id] = t.name; });
            var saved = (data.articles || []).filter(function (a) { return a.isSaved; });
            saved.sort(function (a, b) { return (b.savedAt || b.pubTime) - (a.savedAt || a.pubTime); });
            
            var lines = [];
            lines.push('# Sputnik Saved Reading Digest');
            lines.push('');
            lines.push('_Exported ' + new Date().toLocaleString() + ' (' + saved.length + ' saved stories)_');
            lines.push('');
            
            saved.forEach(function (art) {
                var feed = feedsService.getFeedByUrl(art.feedUrl);
                var feedTitle = feed ? feed.title : art.feedUrl;
                var dateStr = art.pubTime ? new Date(art.pubTime).toLocaleDateString() : '';
                lines.push('## ' + (art.title || 'Untitled'));
                lines.push('');
                lines.push('- **Source:** ' + feedTitle + (dateStr ? ' (' + dateStr + ')' : ''));
                if (art.link) {
                    lines.push('- **Link:** ' + art.link);
                }
                if (Array.isArray(art.tags) && art.tags.length > 0) {
                    var tagNames = art.tags.map(function (id) { return tagMap[id]; }).filter(Boolean);
                    if (tagNames.length > 0) {
                        lines.push('- **Tags:** ' + tagNames.join(', '));
                    }
                }
                if (typeof art.points === 'number' && art.points > 0) {
                    lines.push('- **Points:** ' + art.points + '/5');
                }
                if (art.note) {
                    lines.push('');
                    lines.push('> **Marginal Note:** ' + art.note);
                }
                var excerpt = stripHtml(art.content);
                if (excerpt) {
                    lines.push('');
                    lines.push(excerpt.slice(0, 600) + (excerpt.length > 600 ? '...' : ''));
                }
                lines.push('');
                lines.push('---');
                lines.push('');
            });
            
            return lines.join('\n');
        });
    }
    
    function csvCell(val) {
        var s = (val === null || val === undefined) ? '' : String(val);
        if (/[",\r\n]/.test(s)) {
            return '"' + s.replace(/"/g, '""') + '"';
        }
        return s;
    }
    
    function escapeHtml(val) {
        return String(val === null || val === undefined ? '' : val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }
    
    function exportSavedCsv() {
        return articlesStorage.exportAll().then(function (data) {
            var tagMap = {};
            (data.tags || []).forEach(function (t) { tagMap[t._id] = t.name; });
            var saved = (data.articles || []).filter(function (a) { return a.isSaved; });
            saved.sort(function (a, b) { return (b.savedAt || b.pubTime || 0) - (a.savedAt || a.pubTime || 0); });
            
            var rows = [];
            rows.push(['Title', 'URL', 'Source', 'Published Date', 'Saved Date', 'Tags', 'Note', 'Excerpt'].map(csvCell).join(','));
            
            saved.forEach(function (art) {
                var feed = feedsService.getFeedByUrl(art.feedUrl);
                var feedTitle = feed ? feed.title : (art.feedUrl || '');
                var pubStr = art.pubTime ? new Date(art.pubTime).toISOString() : '';
                var savedStr = art.savedAt ? new Date(art.savedAt).toISOString() : '';
                var tagNames = Array.isArray(art.tags)
                    ? art.tags.map(function (id) { return tagMap[id]; }).filter(Boolean)
                    : [];
                var excerpt = stripHtml(art.content);
                if (excerpt.length > 400) {
                    excerpt = excerpt.slice(0, 400) + '...';
                }
                rows.push([
                    art.title || 'Untitled',
                    art.link || '',
                    feedTitle,
                    pubStr,
                    savedStr,
                    tagNames.join(', '),
                    art.note || '',
                    excerpt
                ].map(csvCell).join(','));
            });
            
            return '\uFEFF' + rows.join('\r\n');
        });
    }
    
    function exportSavedHtmlBookmarks() {
        return articlesStorage.exportAll().then(function (data) {
            var tagMap = {};
            (data.tags || []).forEach(function (t) { tagMap[t._id] = t.name; });
            var saved = (data.articles || []).filter(function (a) { return a.isSaved; });
            saved.sort(function (a, b) { return (b.savedAt || b.pubTime || 0) - (a.savedAt || a.pubTime || 0); });
            
            var nowSec = Math.floor(Date.now() / 1000);
            var lines = [];
            lines.push('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
            lines.push('<!-- This is an automatically generated file.');
            lines.push('     It will be read and overwritten.');
            lines.push('     DO NOT EDIT! -->');
            lines.push('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">');
            lines.push('<Title>Bookmarks</Title>');
            lines.push('<H1>Bookmarks Menu</H1>');
            lines.push('<DL><p>');
            lines.push('    <DT><H3 ADD_DATE="' + nowSec + '" LAST_MODIFIED="' + nowSec + '">Saturnik Saved Articles</H3>');
            lines.push('    <DL><p>');
            
            saved.forEach(function (art) {
                var href = art.link || art.feedUrl || '';
                if (!href) { return; }
                var addSec = Math.floor(((art.savedAt || art.pubTime || Date.now())) / 1000);
                var tagNames = Array.isArray(art.tags)
                    ? art.tags.map(function (id) { return tagMap[id]; }).filter(Boolean)
                    : [];
                var tagsAttr = tagNames.length > 0 ? ' TAGS="' + escapeHtml(tagNames.join(',')) + '"' : '';
                var title = escapeHtml(art.title || 'Untitled');
                lines.push('        <DT><A HREF="' + escapeHtml(href) + '" ADD_DATE="' + addSec + '"' + tagsAttr + '>' + title + '</A>');
                
                var feed = feedsService.getFeedByUrl(art.feedUrl);
                var feedTitle = feed ? feed.title : (art.feedUrl || '');
                var descParts = [];
                if (feedTitle) { descParts.push(feedTitle); }
                if (art.note) { descParts.push('Note: ' + art.note); }
                if (descParts.length > 0) {
                    lines.push('        <DD>' + escapeHtml(descParts.join(' — ')));
                }
            });
            
            lines.push('    </DL><p>');
            lines.push('</DL><p>');
            
            return lines.join('\n');
        });
    }
    
    function exportWorkspaceSnapshot(config) {
        return articlesStorage.exportAll().then(function (data) {
            var rawFeeds = feedsService.exportRaw();
            return {
                app: 'Sputnik',
                version: config.version,
                exportedAt: new Date().toISOString(),
                categories: rawFeeds.categories,
                feeds: rawFeeds.feeds,
                articles: data.articles || [],
                tags: data.tags || [],
                rules: data.rules || [],
                preferences: {
                    articlesPerPage: config.articlesPerPage,
                    deleteOldArticles: config.deleteOldArticles,
                    keepArticlesForMonths: config.keepArticlesForMonths,
                    keepTaggedArticlesForever: config.keepTaggedArticlesForever,
                    keepSavedArticlesForever: config.keepSavedArticlesForever,
                    readingSurface: config.readingSurface,
                    readingTypeface: config.readingTypeface,
                    readingFontSize: config.readingFontSize,
                    readingWidth: config.readingWidth,
                    openingDropCaps: config.openingDropCaps,
                    streamViewMode: config.streamViewMode,
                    streamExcerpts: config.streamExcerpts,
                    streamThumbnails: config.streamThumbnails,
                    autoMarkReadOnOpen: config.autoMarkReadOnOpen,
                    saveArticleOnPoints: config.saveArticleOnPoints,
                    saveArticleOnTag: config.saveArticleOnTag,
                    excludePinnedFromFeedCap: config.excludePinnedFromFeedCap,
                    limitDeletedArticles: config.limitDeletedArticles,
                    maxDeletedArticles: config.maxDeletedArticles,
                    articleSortBy: config.articleSortBy,
                    articleSortDir: config.articleSortDir,
                    pointsIcon: config.pointsIcon,
                    scrollLinesPerJump: config.scrollLinesPerJump,
                    crtScanlines: config.crtScanlines,
                    glowingTitles: config.glowingTitles
                }
            };
        });
    }

    function exportRulesSnapshot(configObj) {
        return articlesStorage.getRules().then(function (rulesList) {
            var list = Array.isArray(rulesList) ? rulesList : [];
            var tagNamesById = {};
            (tags || []).forEach(function (t) {
                if (t && t._id && t.name) {
                    tagNamesById[t._id] = t.name;
                }
            });
            return {
                app: 'Sputnik',
                type: 'rules',
                version: configObj && configObj.version ? configObj.version : '',
                exportedAt: new Date().toISOString(),
                rules: list,
                tagNamesById: tagNamesById
            };
        });
    }

    function importRulesSnapshot(payload, options) {
        var isArr = Array.isArray(payload);
        var rulesArr = isArr ? payload : (payload && Array.isArray(payload.rules) ? payload.rules : null);
        if (!rulesArr) {
            var d = Q.defer();
            d.reject(new Error('Invalid rules JSON'));
            return d.promise;
        }
        var tagNamesById = {};
        if (payload && payload.tagNamesById && typeof payload.tagNamesById === 'object') {
            Object.keys(payload.tagNamesById).forEach(function (id) {
                tagNamesById[id] = payload.tagNamesById[id];
            });
        }
        if (payload && Array.isArray(payload.tags)) {
            payload.tags.forEach(function (t) {
                if (t && t._id && t.name && !tagNamesById[t._id]) {
                    tagNamesById[t._id] = t.name;
                }
            });
        }
        return articlesStorage.importRules({
            rules: rulesArr,
            tagNamesById: tagNamesById,
            mode: (options && options.mode === 'replace') ? 'replace' : 'merge'
        }).then(function (res) {
            return reloadTags().then(function () {
                return reloadRules();
            }).then(function () {
                return res;
            });
        });
    }
    
    function restoreWorkspaceSnapshot(snapshot, config) {
        if (!snapshot || !Array.isArray(snapshot.feeds) || !Array.isArray(snapshot.articles)) {
            var d = Q.defer();
            d.reject(new Error('Invalid snapshot'));
            return d.promise;
        }
        return articlesStorage.restoreWorkspace(snapshot.articles, snapshot.tags || [], snapshot.rules || [])
        .then(function () {
            feedsService.replaceWorkspace(snapshot.categories || [], snapshot.feeds || []);
            if (snapshot.preferences) {
                var prefs = snapshot.preferences;
                ['articlesPerPage', 'deleteOldArticles', 'keepArticlesForMonths', 'keepTaggedArticlesForever',
                 'keepSavedArticlesForever', 'readingSurface', 'readingTypeface',
                 'readingFontSize', 'readingWidth', 'openingDropCaps',
                 'streamViewMode', 'streamExcerpts', 'streamThumbnails',
                 'autoMarkReadOnOpen', 'saveArticleOnPoints', 'saveArticleOnTag', 'excludePinnedFromFeedCap',
                 'limitDeletedArticles', 'maxDeletedArticles', 'articleSortBy', 'articleSortDir',
                 'pointsIcon', 'scrollLinesPerJump', 'crtScanlines', 'glowingTitles'].forEach(function (key) {
                    if (prefs[key] !== undefined) {
                        config[key] = prefs[key];
                    }
                });
            }
            return reloadTags();
        })
        .then(function () {
            return reloadRules();
        })
        .then(function () {
            return refreshStats();
        });
    }
    
    function loadSampleLibrary() {
        return articlesStorage.seedSampleWorkspace()
        .then(function (res) {
            feedsService.replaceWorkspace(res.categories || [], res.feeds || []);
            return reloadTags();
        })
        .then(function () {
            return reloadRules();
        })
        .then(function () {
            return refreshStats();
        });
    }
    
    return  {
        get dbSize() {
            return articlesStorage.getDbSize();
        },
        get stats() {
            return stats;
        },
        
        digest: digest,
        refreshStats: refreshStats,
        getDetailedStats: function () {
            return articlesStorage.getDetailedStats();
        },
        
        getArticles: getArticles,
        markAllAsReadInFeeds: markAllAsReadInFeeds,
        restoreUnreadByGuids: restoreUnreadByGuids,
        cleanArticlesInFeeds: cleanArticlesInFeeds,
        emptyTrash: emptyTrash,
        enforceTrashLimit: enforceTrashLimit,
        pruneFeed: function (feedUrl, maxEntries, excludePinnedFromCap) {
            var excludePinned = (typeof excludePinnedFromCap === 'boolean')
                ? excludePinnedFromCap
                : Boolean(config.excludePinnedFromFeedCap);
            return articlesStorage.pruneFeed(feedUrl, maxEntries, excludePinned)
            .then(function () {
                return recountUnread(feedUrl);
            })
            .then(function () {
                return refreshStats();
            });
        },
        updateFeedUrl: function (oldUrl, newUrl) {
            return articlesStorage.updateFeedUrl(oldUrl, newUrl)
            .then(function () {
                return recountUnread(newUrl);
            })
            .then(function () {
                return refreshStats();
            });
        },
        removeAllForFeed: articlesStorage.removeAllForFeed,
        removeOlderThan: articlesStorage.removeOlderThan,
        
        exportSavedMarkdown: exportSavedMarkdown,
        exportSavedCsv: exportSavedCsv,
        exportSavedHtmlBookmarks: exportSavedHtmlBookmarks,
        exportWorkspaceSnapshot: exportWorkspaceSnapshot,
        restoreWorkspaceSnapshot: restoreWorkspaceSnapshot,
        exportRulesSnapshot: exportRulesSnapshot,
        importRulesSnapshot: importRulesSnapshot,
        loadSampleLibrary: loadSampleLibrary,
        
        get allTags() {
            return tags || [];
        },
        addTag: addTag,
        get allRules() {
            return rules || [];
        },
        reloadRules: reloadRules,
        createRule: createRule,
        updateRule: updateRule,
        deleteRule: deleteRule,
        runRules: runRules,
        playRuleSound: playRuleSound,
        requestNotificationPermission: requestNotificationPermission
    };
});